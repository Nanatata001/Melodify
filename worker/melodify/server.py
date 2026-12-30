"""Local web server (P4/P5): API + the built web page, on 127.0.0.1 only.

    worker\\.venv\\Scripts\\python.exe -m melodify.server      (or start-melodify.bat)
"""

from __future__ import annotations

import asyncio
import datetime as dt
import gc
import hashlib
import hmac
import dataclasses
import json
import logging
import math
import mimetypes
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import threading
import time
import uuid
from contextlib import asynccontextmanager, suppress
from collections import OrderedDict, deque
from pathlib import Path

from typing import Callable

import anyio
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException

from .audio import SAFE_INPUT, check_media, run_ffmpeg, sha256_file, to_wav
from . import separate
from .events import PhinLai
from .pipeline import PipelineConfig, transcribe
from .config import load_env_file, resolve_device, settings
from .jobs import Job, JobError, JobQueue
from .projects import ProjectStore
from .project_routes import create_project_router
from .shares import ShareStore
from .share_routes import create_share_router
from .community import CommunityStore
from .community_routes import create_community_router
from .tools import find_ffmpeg
from .web_session import COOKIE, REMEMBER_SECONDS
from .account_deletion import AccountDeletion
from .session_factory import make_session_store
from .d1_sessions import SessionRegistryUnavailable
from .youtube_import import (
    YoutubeBotCheckError,
    YoutubeImportError,
    YoutubeInvalidUrlError,
    YtdlpUnavailableError,
    download_youtube_audio,
    preview_youtube,
)
from .state_sync import NEEDS_STATE, StateSync
from .url_fetch import MAX_FETCH_BYTES, MediaFetchError, fetch_url_to_file, filename_from_url

ROOT = Path(__file__).resolve().parents[2]
WEB_DIST = ROOT / "app" / "dist"  # Expo web export: cd app; npm run export:web
PIPELINE_VERSION = "p2.9"  # bump when pipeline output changes, to invalidate the cache
MAX_CLIENT_ERROR = 8 * 1024
MAX_LOGIN_BODY = 16 * 1024
MAX_JSON_BODY = 2 * 1024 * 1024
MAX_CORRECTIONS_BYTES = 50 * 1024 * 1024
DEV_LOGIN_TOKEN = "dev-login"


def result_for_lai(result: dict, lai: str | None) -> dict:
    public = {k: v for k, v in result.items() if k != "alternate_phin_result"}
    alternate = result.get("alternate_phin_result")
    if alternate and lai == result.get("detected_phin_lai"):
        return {**public, **alternate, "timings_ms": public["timings_ms"]}
    return public


def _is_private_client(host: str) -> bool:
    """Loopback or private-network address (home Wi-Fi). Anything else, or unparsable, is refused."""
    import ipaddress

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private
_ID = re.compile(r"^[0-9a-f]{64}$")
_GOOGLE_TOKEN_CACHE: OrderedDict[str, tuple[float, dict]] = OrderedDict()
_GOOGLE_TOKEN_LOCK = threading.Lock()

log = logging.getLogger("melodify")
# Windows may map these wrong; the on-device engine (onnxruntime-web) needs both.
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/manifest+json", ".webmanifest")


class _RateLimiter:
    """Thread-safe per-user sliding-window rate limiter."""

    def __init__(self, limit: int, window_s: float = 60.0):
        self.limit = limit
        self.window_s = window_s
        self._lock = threading.RLock()
        self._hits: dict[str, deque[float]] = {}

    def check_and_record(self, key: str) -> bool:
        if self.limit <= 0:
            return True
        norm = key.strip().lower()
        now = time.monotonic()
        cutoff = now - self.window_s
        with self._lock:
            bucket = self._hits.setdefault(norm, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.limit:
                return False
            bucket.append(now)
            if len(self._hits) > 1024:
                for stale in [k for k, v in self._hits.items() if not v or v[-1] <= cutoff]:
                    del self._hits[stale]
            return True


class ClientErrorIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=1)
    stack: str | None = None
    route: str = Field(min_length=1, max_length=200)
    appVersion: str = Field(pattern=r"^(unknown|[0-9]+(?:\.[0-9]+){1,3})$", max_length=32)
    platform: str = Field(pattern=r"^(web|android|ios|windows|macos)$")


_CLIENT_ERROR_SECRETS = re.compile(
    r"""\b(?:authorization|(?:set-)?cookie)\s*[:=][^\r\n]+"""
    r"""|\b(?:bearer\s+|(?:[\w-]*token|secret|password|credential|api[-_]?key|session(?:[-_]?id)?)["']?\s*[:=]\s*["']?)[^\s"'&,;]+"""
    r"""|[?&#][^\s)'"]+(?=\s|[)'"]|$)"""
    r"""|\b[A-Z0-9._%+-]+(?:@|%40)[A-Z0-9.-]+\.[A-Z]{2,}\b"""
    r"""|(?<=/s/)(?!\[token\](?=$|[ /]))[^/\s]+|(?<=/api/share/)[^/\s]+"""
    r"""|\b(?:mn_[\w-]+|ya29\.[\w.-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Z0-9_-]{32,})\b"""
    r"""|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[A-Z]:[\\/])?(?:/home/|/Users/|Users\\)[^\\/\s]+""",
    re.IGNORECASE,
)


class Store:
    def __init__(self, data: Path, hmac_secret: str = ""):
        self.data = data
        for sub in ("uploads", "cache", "wav"):
            (data / sub).mkdir(parents=True, exist_ok=True)
        self.db_path = data / "jobs.sqlite"
        self._lock = threading.RLock()
        self._active_uploads: set[tuple[str, str]] = set()
        self._hmac_key = self._load_hmac_key(data, hmac_secret)
        with self._db() as db:
            db.execute(
                """create table if not exists jobs(
                id integer primary key autoincrement, created text, filename text, sha text, ext text,
                start_s real, end_s real, instrument text, lai text, tuning text,
                cache_key text, edited text, owner_email text, consent_audio integer not null default 0,
                consent_store_audio integer not null default 0, consent_version text, consent_at text,
                consent_log text not null default '[]', audio_expires text)"""
            )
            columns = {row[1] for row in db.execute("pragma table_info(jobs)")}
            migrations = {
                "owner_email": "text",
                "consent_audio": "integer not null default 0",
                "consent_store_audio": "integer not null default 0",
                "consent_version": "text",
                "consent_at": "text",
                "consent_log": "text not null default '[]'",
                "audio_expires": "text",
            }
            for name, definition in migrations.items():
                if name not in columns:
                    db.execute(f"alter table jobs add column {name} {definition}")

    @staticmethod
    def _load_hmac_key(data: Path, hmac_secret: str) -> bytes:
        secret = hmac_secret.strip()
        if not secret:
            key_file = data / ".hmac_key"
            if key_file.exists():
                secret = key_file.read_text(encoding="utf-8").strip()
            if not secret:
                secret = secrets.token_hex(32)
                tmp = data / f".hmac_key.{uuid.uuid4().hex}.tmp"
                tmp.write_text(secret + "\n", encoding="utf-8")
                try:
                    os.chmod(tmp, 0o600)
                except OSError:
                    pass
                if not key_file.exists() or not key_file.read_text(encoding="utf-8").strip():
                    tmp.replace(key_file)
                else:
                    tmp.unlink(missing_ok=True)
                    secret = key_file.read_text(encoding="utf-8").strip()
        return secret.encode("utf-8")

    def owner_hmac(self, owner_email: str) -> str:
        return hmac.new(self._hmac_key, owner_email.strip().lower().encode("utf-8"), hashlib.sha256).hexdigest()

    @staticmethod
    def _patch_matches_owner(patch: dict, owner_email: str, owner_digest: str) -> bool:
        recorded = patch.get("owner_hmac")
        if isinstance(recorded, str) and recorded and hmac.compare_digest(recorded, owner_digest):
            return True
        legacy = patch.get("owner_email")
        return isinstance(legacy, str) and legacy.strip().lower() == owner_email.strip().lower()

    def _db(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.db_path)
        con.row_factory = sqlite3.Row
        return con

    def upload_path(self, sha: str, ext: str) -> Path:
        return self.data / "uploads" / f"{sha}{ext}"

    def add_job(self, **kw) -> int:
        now = dt.datetime.now(dt.timezone.utc)
        expires = now + dt.timedelta(days=kw["keep_audio_days"]) if kw["consent_store_audio"] else now
        now_text = now.isoformat(timespec="seconds")
        with self._lock, self._db() as db:
            if kw.get("cancelled") and kw["cancelled"]():
                raise RuntimeError("Account deletion cancelled this job")
            row = db.execute(
                """select id, consent_log, filename from jobs where owner_email=? and cache_key=?
                   and lai is ? and tuning is ? order by id desc limit 1""",
                (kw["owner_email"], kw["cache_key"], kw["lai"], kw["tuning"]),
            ).fetchone()
            filename = kw["filename"] or (row["filename"] if row else "")
            audit = json.loads(row["consent_log"] or "[]") if row else []
            audit.append({"audio": bool(kw["consent_audio"]), "store_audio": bool(kw["consent_store_audio"]),
                          "processing_purpose": "transcribe_selected_audio_segment",
                          "storage_purpose": ("retain_audio_for_reopen_edit_and_research" if kw["consent_store_audio"]
                                              else "audio_not_retained_after_transcription;results_and_edits_remain_until_job_deleted"),
                          "version": kw["consent_version"], "at": kw["consent_at"], "recorded_at": now_text})
            values = (now_text, filename, kw["sha"], kw["ext"], kw["start_s"], kw["end_s"], kw["instrument"],
                      kw["lai"], kw["tuning"], kw["cache_key"], kw["owner_email"], int(kw["consent_audio"]),
                      int(kw["consent_store_audio"]), kw["consent_version"], kw["consent_at"],
                      json.dumps(audit, ensure_ascii=False), expires.isoformat(timespec="seconds") if kw["consent_store_audio"] else now_text)
            if row:
                db.execute(
                    """update jobs set created=?, filename=?, sha=?, ext=?, start_s=?, end_s=?, instrument=?, lai=?, tuning=?,
                    cache_key=?, edited=null, consent_audio=?, consent_store_audio=?, consent_version=?, consent_at=?,
                    consent_log=?, audio_expires=? where id=?""",
                    (*values[:10], *values[11:], row["id"]),
                )
                return int(row["id"])
            cur = db.execute(
                """insert into jobs(created, filename, sha, ext, start_s, end_s, instrument, lai, tuning, cache_key,
                owner_email, consent_audio, consent_store_audio, consent_version, consent_at, consent_log, audio_expires)
                values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", values)
            return int(cur.lastrowid)

    def job(self, job_id: int, owner_email: str) -> dict:
        if not 0 < job_id < 2**63:  # outside SQLite integers
            raise HTTPException(404, "Job not found")
        with self._db() as db:
            row = db.execute("select * from jobs where id=? and owner_email=?", (job_id, owner_email)).fetchone()
        if not row:
            raise HTTPException(404, "Job not found")
        return dict(row)

    def jobs(self, owner_email: str, limit: int = 50) -> list[dict]:
        with self._db() as db:
            return [dict(r) for r in db.execute("select * from jobs where owner_email=? order by id desc limit ?", (owner_email, limit))]

    def cached_result(self, job: dict) -> dict | None:
        path = self.data / "cache" / f"{job['cache_key']}.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def choose_phin_lai(self, job_id: int, owner_email: str, lai: PhinLai) -> dict:
        with self._lock, self._db() as db:
            job = self.job(job_id, owner_email)
            result = self.cached_result(job)
            if (job["instrument"] != "phin" or job["edited"] is not None or result is None
                    or not result.get("alternate_phin_result")):
                raise HTTPException(409, "Suggestion no longer applies")
            db.execute("update jobs set lai=?, tuning=? where id=?", (lai, lai, job_id))
            return result_for_lai(result, lai)

    def has_owned_audio(self, owner_email: str, sha: str) -> bool:
        now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        with self._db() as db:
            row = db.execute("""select 1 from jobs where owner_email=? and sha=? and consent_store_audio=1
                and audio_expires>? limit 1""", (owner_email, sha, now)).fetchone()
        return row is not None

    def job_audio_available(self, job: dict) -> bool:
        if not job.get("consent_store_audio"):
            return False
        expires = job.get("audio_expires")
        if not expires:
            return False
        try:
            valid = dt.datetime.fromisoformat(expires) > dt.datetime.now(dt.timezone.utc)
        except ValueError:
            valid = False
        return valid and self.upload_path(job["sha"], job["ext"]).is_file()

    def mark_upload_active(self, sha: str, ext: str) -> None:
        with self._lock:
            self._active_uploads.add((sha, ext))

    def unmark_upload_active(self, sha: str, ext: str) -> None:
        with self._lock:
            self._active_uploads.discard((sha, ext))

    def append_correction(self, patch: dict) -> None:
        with self._lock:
            with open(self.data / "corrections.jsonl", "a", encoding="utf-8") as f:
                f.write(json.dumps(patch, ensure_ascii=False) + "\n")

    def save_correction(self, job_id: int, owner_email: str, patch: dict, edited: dict) -> None:
        """Append a correction and its snapshot atomically with respect to job deletion."""
        corrections = self.data / "corrections.jsonl"
        with self._lock:
            if corrections.exists() and corrections.stat().st_size > MAX_CORRECTIONS_BYTES:
                raise HTTPException(507, "Correction storage is full")
            with self._db() as db:
                exists = db.execute("select 1 from jobs where id=? and owner_email=?", (job_id, owner_email)).fetchone()
                if exists is None:
                    raise HTTPException(404, "Job not found")
                db.execute("update jobs set edited=? where id=? and owner_email=?",
                           (json.dumps(edited, ensure_ascii=False), job_id, owner_email))
            with open(self.data / "corrections.jsonl", "a", encoding="utf-8") as f:
                f.write(json.dumps(patch, ensure_ascii=False) + "\n")

    def delete_owner_corrections(self, owner_email: str) -> None:
        owner_digest = self.owner_hmac(owner_email)
        with self._lock:
            corrections = self.data / "corrections.jsonl"
            if not corrections.exists():
                return
            kept: list[str] = []
            for line in corrections.read_text(encoding="utf-8").splitlines():
                try:
                    patch = json.loads(line)
                except json.JSONDecodeError:
                    kept.append(line)
                    continue
                if not self._patch_matches_owner(patch, owner_email, owner_digest):
                    kept.append(line)
            temp = corrections.with_name(f"corrections.{uuid.uuid4().hex}.tmp")
            temp.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
            temp.replace(corrections)

    def delete_job(self, job_id: int, owner_email: str) -> dict:
        """Delete one owner's history entry, its correction patches and unreferenced cache."""
        owner_digest = self.owner_hmac(owner_email)
        with self._lock:
            with self._db() as db:
                job = self.job(job_id, owner_email)
                db.execute("delete from jobs where id=? and owner_email=?", (job_id, owner_email))
                cache_used = db.execute("select 1 from jobs where cache_key=? limit 1", (job["cache_key"],)).fetchone()
            corrections = self.data / "corrections.jsonl"
            if corrections.exists():
                kept: list[str] = []
                for line in corrections.read_text(encoding="utf-8").splitlines():
                    try:
                        patch = json.loads(line)
                    except json.JSONDecodeError:
                        kept.append(line)
                        continue
                    if not (self._patch_matches_owner(patch, owner_email, owner_digest) and patch.get("job_id") == job_id):
                        kept.append(line)
                temp = corrections.with_name(f"corrections.{uuid.uuid4().hex}.tmp")
                temp.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
                temp.replace(corrections)
            if not cache_used:
                (self.data / "cache" / f"{job['cache_key']}.json").unlink(missing_ok=True)
        return job

    def sweep_expired_audio(self, queue: JobQueue | None = None, exclude_job_id: str | None = None) -> int:
        """Delete uploads and derived audio unless a live, consented job retains them."""
        shas = {path.stem for path in (self.data / "uploads").iterdir() if path.is_file()}
        shas |= {path.name[:64] for path in (self.data / "wav").iterdir() if path.is_file()}
        removed = 0
        for sha in filter(_ID.fullmatch, shas):
            def remove(sha: str = sha) -> None:
                nonlocal removed
                now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
                with self._db() as db:
                    if db.execute("select 1 from jobs where sha=? and consent_store_audio=1 and audio_expires>? limit 1",
                                  (sha, now)).fetchone():
                        return
                for path in (*(self.data / "uploads").glob(f"{sha}.*"), *(self.data / "wav").glob(f"{sha}*")):
                    if not path.is_file():
                        continue
                    try:
                        path.unlink()
                        removed += 1
                    except OSError:
                        log.warning("could not remove expired audio %s", path)

            # Each file is checked and removed under the locks that uploads take, so one that just arrived is never lost.
            with self._lock:
                if any(sha == active for active, _ext in self._active_uploads):
                    continue
                if queue is None:
                    remove()
                else:
                    queue.unless_active(sha, remove, exclude_job_id)
        return removed

    def sweep_orphan_caches(self) -> int:
        with self._lock:
            with self._db() as db:
                referenced = {row[0] for row in db.execute("select distinct cache_key from jobs")}
            removed = 0
            for cache in (self.data / "cache").glob("*.json"):
                if cache.stem not in referenced:
                    try:
                        cache.unlink()
                        removed += 1
                    except OSError:
                        log.warning("could not remove unreferenced cache %s", cache)
            return removed

    def set_edited(self, job_id: int, edited: dict) -> None:
        with self._lock, self._db() as db:
            db.execute("update jobs set edited=? where id=?", (json.dumps(edited, ensure_ascii=False), job_id))


def _separated_wav_path(store: Store, j: dict) -> Path | None:
    """Cached demucs wav for a finished job, if it was separated and the file is still on disk."""
    result = store.cached_result(j)
    method = (result or {}).get("separation")
    if not method or method == "none":
        return None
    # Same naming as separate.isolate(): seg from the requested window, tag from the method name.
    seg = f"_{j['start_s'] or 0:.2f}_{j['end_s']:.2f}" if j.get("end_s") is not None else ""
    tag = hashlib.sha1(str(method).encode()).hexdigest()[:8]
    path = store.data / "wav" / f"{j['sha']}{seg}_sep{tag}.wav"
    return path if path.is_file() else None


class CorrectionIn(BaseModel):
    raw_events: list[dict]
    edited_events: list[dict]
    edit_ops: list[dict]
    all_edit_ops: list[dict] | None = None
    meta: dict
    seconds_spent: float | None = None


class TruthIn(BaseModel):
    events: list[dict]
    tonic_midi: int
    split: str = "dev"
    name: str | None = None


def _ext(filename: str) -> str:
    ext = Path(filename or "").suffix.lower()
    return ext if re.fullmatch(r"\.[a-z0-9]{1,5}", ext) else ".bin"


def _email_from_google_claims(claims: dict, allowed_domain: str) -> str:
    email = str(claims.get("email", "")).strip().lower()
    hosted_domain = str(claims.get("hd", "")).strip().lower()
    if claims.get("email_verified") is not True:
        raise ValueError("email is not verified")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+", email):
        raise ValueError("missing or invalid email")
    if allowed_domain != "*" and (hosted_domain != allowed_domain.lower() or email.rsplit("@", 1)[-1] != allowed_domain.lower()):
        raise ValueError("account is outside the allowed Workspace domain")
    return email


def verify_google_claims(token: str, client_id: str, allowed_domain: str) -> dict:
    """Validate Google signature, audience, expiry and the configured account policy."""
    if not client_id or not allowed_domain:
        raise RuntimeError("Google authentication is not configured")
    if not re.fullmatch(r"[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){2}", token):
        raise ValueError("malformed ID token")  # before any network call
    now = time.time()
    cache_key = hashlib.sha256(f"{client_id}\0{allowed_domain.lower()}\0{token}".encode("utf-8")).hexdigest()
    with _GOOGLE_TOKEN_LOCK:
        cached = _GOOGLE_TOKEN_CACHE.get(cache_key)
        if cached and cached[0] > now:
            _GOOGLE_TOKEN_CACHE.move_to_end(cache_key)
            return cached[1]
        if cached:
            _GOOGLE_TOKEN_CACHE.pop(cache_key, None)
    from google.auth.transport.requests import Request as GoogleRequest
    from google.oauth2 import id_token

    claims = id_token.verify_oauth2_token(token, GoogleRequest(), audience=client_id)
    _email_from_google_claims(claims, allowed_domain)
    expiry = float(claims.get("exp", now))
    with _GOOGLE_TOKEN_LOCK:
        _GOOGLE_TOKEN_CACHE[cache_key] = (min(expiry, now + 300), claims)
        _GOOGLE_TOKEN_CACHE.move_to_end(cache_key)
        while len(_GOOGLE_TOKEN_CACHE) > 1024:
            _GOOGLE_TOKEN_CACHE.popitem(last=False)
    return claims


def verify_google_id_token(token: str, client_id: str, allowed_domain: str) -> str:
    return _email_from_google_claims(verify_google_claims(token, client_id, allowed_domain), allowed_domain)


class WebLoginIn(BaseModel):
    credential: str
    remember: bool = False


class _BodyLimit:
    """Refuse oversized API requests while they arrive, and handle large JSON one at a time: parsed, it takes many times its size."""

    def __init__(self, app, max_upload: int):
        self.app = app
        self.max_upload = max_upload
        self.large = asyncio.Lock()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS"):
            return await self.app(scope, receive, send)
        path = scope["path"]
        upload = path in ("/api/queue/jobs", "/api/transcribe")
        limit = self.max_upload if upload else MAX_JSON_BODY
        size = 0

        async def limited():
            nonlocal size
            message = await receive()
            size += len(message.get("body", b""))
            if size > limit:
                raise HTTPException(413, "Request too large")
            return message

        if upload or path == "/api/client-errors" or path.startswith("/api/auth/"):  # not JSON, or a smaller limit of its own
            return await self.app(scope, limited, send)
        messages = deque()
        try:
            while not messages or messages[-1].get("more_body"):
                messages.append(await limited())
        except HTTPException as exc:
            return await JSONResponse({"detail": exc.detail}, status_code=exc.status_code)(scope, receive, send)

        async def replay():
            return messages.popleft() if messages else await receive()

        if size <= 256 * 1024:
            return await self.app(scope, replay, send)
        async with self.large:
            await self.app(scope, replay, send)


async def _login_body(request: Request) -> WebLoginIn:
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_LOGIN_BODY:
            raise HTTPException(413, "Login request too large")
        body.extend(chunk)
    try:
        return WebLoginIn.model_validate_json(body)
    except ValidationError:
        raise HTTPException(422, "Invalid login request") from None


YOUTUBE_MAX_PREVIEW_S = 15 * 60
MEDIA_LINK_TTL_S = 60 * 60
MEDIA_JOB_TTL_S = 2 * 60 * 60
MEDIA_MAX_PENDING_PER_USER = 2
MEDIA_MAX_PARALLEL = 3
SEGMENT_SLACK_S = 0.5  # a cut made at the limit can come out a few samples longer
MEDIA_MAX_DISK_BYTES = 1024 * 1024 * 1024


class YoutubePreviewIn(BaseModel):
    url: str


class MediaFetchIn(BaseModel):
    url: str


class YoutubeImportIn(BaseModel):
    url: str
    start_sec: float | None = None
    end_sec: float | None = None
    instrument: str = "phin"
    lai: str | None = None
    tuning: str | None = None
    capo: int = 0
    separation: str = "auto"
    display_filename: str | None = None
    consent_audio: bool = True
    consent_store_audio: bool = False
    consent_version: str = "pilot-v1"
    consent_at: str | None = None


def _consent_values(consent_audio: bool, consent_store_audio: bool, consent_version: str, consent_at: str) -> dict:
    if not consent_audio:
        raise HTTPException(403, "Audio consent required")
    version = consent_version.strip()
    if not version or len(version) > 100:
        raise HTTPException(422, "Invalid consent version")
    try:
        accepted_at = dt.datetime.fromisoformat(consent_at.strip().replace("Z", "+00:00"))
    except (ValueError, AttributeError) as exc:
        raise HTTPException(422, "Expected ISO-8601 consent timestamp") from exc
    if accepted_at.tzinfo is None:
        raise HTTPException(422, "Consent timestamp requires a time zone")
    if accepted_at > dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=5):
        raise HTTPException(422, "Future consent timestamp")
    return {"consent_audio": True, "consent_store_audio": bool(consent_store_audio),
            "consent_version": version, "consent_at": accepted_at.astimezone(dt.timezone.utc).isoformat(timespec="seconds")}


class SpaFiles(StaticFiles):
    """Expo web is a single-page app: a route such as /studio gets index.html so a reload still works."""

    async def get_response(self, path: str, scope):
        # Expo puts a content hash in these file names; the pages themselves must be checked every time.
        hashed = path.replace("\\", "/").startswith(("_expo/static/", "assets/"))
        try:
            response = await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code != 404 or path.startswith("api") or "." in path.rsplit("/", 1)[-1]:
                raise
            hashed = False
            response = await super().get_response("index.html", scope)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable" if hashed else "no-cache"
        return response


def create_app(data_dir: Path | None = None, web_dist: Path | None = None, eval_dir: Path | None = None) -> FastAPI:
    cfg = settings()
    if cfg.hmac_secret and len(cfg.hmac_secret.encode("utf-8")) < 32:
        raise ValueError("MELODIFY_HMAC_SECRET must be at least 32 bytes when set")
    if cfg.state_secret and len(cfg.state_secret) < 32:
        raise ValueError("MELODIFY_STATE_SECRET must be at least 32 characters when set")
    store = Store(data_dir or ROOT / ".data", hmac_secret=cfg.hmac_secret)
    max_upload_bytes = cfg.max_upload_mb * 1024 * 1024
    max_segment_s = cfg.max_segment_s
    rate_limiter = _RateLimiter(cfg.rate_limit_per_min, window_s=60.0)
    client_error_limiter = _RateLimiter(cfg.rate_limit_per_min or 12, window_s=60.0)
    client_error_ip_key = secrets.token_bytes(32)

    def _sep_meta(job: dict) -> dict:
        """Keep the separation choice with the answer key so the eval runs the clip the same way."""
        f = store.data / "cache" / f"{job['cache_key']}.json"
        sep = json.loads(f.read_text(encoding="utf-8")).get("separation", "none") if f.exists() else "none"
        return {} if sep == "none" else {"separation": sep}
    eval_dir = eval_dir or ROOT / "eval"
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        retention_stop = threading.Event()
        if state:
            await run_in_threadpool(state.start)

        def retention_loop() -> None:
            while not retention_stop.is_set():
                try:
                    store.sweep_expired_audio(app.state.queue)
                    store.sweep_orphan_caches()
                except Exception:
                    log.exception("audio retention sweep failed")
                try:
                    _prune_media()
                except OSError:
                    log.exception("media retention sweep failed")
                try:
                    if not state or state.ready:
                        deletion.resume_all()
                except Exception:
                    log.error("account deletion periodic resume failed")
                retention_stop.wait(60)

        retention_thread = threading.Thread(target=retention_loop, name="melodify-retention", daemon=True)
        retention_thread.start()
        # Opt-in: on a small cloud instance loading the model would compete with sign-in for CPU and memory.
        if os.environ.get("MELODIFY_WARM_UP") == "1":
            threading.Thread(target=warm_up, name="melodify-warm-up", daemon=True).start()
        try:
            yield
        finally:
            retention_stop.set()
            if retention_thread.is_alive():
                retention_thread.join(timeout=1)
            if state:
                await run_in_threadpool(state.stop)

    app = FastAPI(title="Melodify", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, lifespan=lifespan)
    app.add_middleware(_BodyLimit, max_upload=max_upload_bytes + 1024 * 1024)  # added first, so it runs after sign-in
    if cfg.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=list(cfg.cors_origins), allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
                           allow_headers=["Content-Type", "Authorization", "X-Melodify-Session"], allow_credentials=True)
    app.state.store = store
    app.state.rate_limiter = rate_limiter
    projects = ProjectStore(store.db_path)
    sessions = make_session_store(store.db_path, f"{cfg.google_client_id}\0{cfg.allowed_domain}", cfg.hmac_secret, os.environ)
    durable_sessions = os.environ.get("MELODIFY_SESSION_BACKEND", "sqlite").strip().lower() == "d1"
    app.include_router(create_project_router(projects, store))
    shares = ShareStore(projects)
    app.include_router(create_share_router(shares, projects, store))
    community = CommunityStore(projects.path)
    app.include_router(create_community_router(community))
    deletion = AccountDeletion(store.db_path, sessions=sessions, store=store, projects=projects, shares=shares,
                               community=community, queue=lambda: app.state.queue)
    app.state.account_deletion = deletion
    state = StateSync(store.db_path, cfg.state_url, cfg.state_secret) if cfg.state_secret else None
    app.state.state_sync = state

    @app.post("/api/client-errors", status_code=204)
    async def report_client_error(request: Request):
        ip = request.client.host if request.client else "unknown"
        if not client_error_limiter.check_and_record(hmac.digest(client_error_ip_key, ip.encode(), "sha256").hex()):
            raise HTTPException(429, "Too many client error reports", headers={"Retry-After": "60"})
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_CLIENT_ERROR:
                raise HTTPException(413, "Client error report exceeds 8 KB")
            body.extend(chunk)
        try:
            report = ClientErrorIn.model_validate_json(body)
        except ValidationError:
            raise HTTPException(422, "Invalid client error report") from None
        safe = {key: _CLIENT_ERROR_SECRETS.sub("[redacted]", value)
                for key, value in report.model_dump(exclude_none=True).items()}
        log.warning("Client error: %s", json.dumps(safe, ensure_ascii=True))
        return Response(status_code=204)

    def auth_error(request: Request, detail: str, status_code: int) -> JSONResponse:
        log.warning("Rejected request: %d %s %r %s", status_code, request.method, request.url.path[:120], detail)
        response = JSONResponse({"detail": detail}, status_code=status_code, headers={"Cache-Control": "no-store"})
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") in cfg.cors_origins:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Credentials"] = "true"
            response.headers["Vary"] = "Origin"
        return response

    @app.exception_handler(SessionRegistryUnavailable)
    async def session_registry_unavailable(request: Request, _exc: SessionRegistryUnavailable):
        return auth_error(request, "Authentication unavailable", 503)

    def allowed_browser_origin(request: Request) -> bool:
        origin = request.headers.get("origin")
        return bool(origin and (origin in cfg.cors_origins or origin == f"{request.url.scheme}://{request.url.netloc}"))

    def google_member(credential: str) -> tuple[str, str, dict[str, str]]:
        claims = verify_google_claims(credential, cfg.google_client_id, cfg.allowed_domain)
        subject = claims.get("sub")
        if not isinstance(subject, str) or not subject:
            raise ValueError("missing Google subject")
        email = _email_from_google_claims(claims, cfg.allowed_domain)
        owner = sessions.owner(subject, email, str(claims.get("hd", "")).lower())
        profile = {}
        name = claims.get("name")
        if isinstance(name, str) and name.strip():
            profile["name"] = name.strip()[:200]
        picture = claims.get("picture")
        if isinstance(picture, str) and re.fullmatch(r"https://lh[0-9]+\.googleusercontent\.com/[^\s]{1,2000}", picture):
            profile["picture"] = picture
        return owner, email, profile

    if cfg.dev_login_email and not durable_sessions:
        log.warning("MELODIFY_DEV_LOGIN_EMAIL is set: 'Bearer dev-login' signs in as %s from private-network "
                    "clients. Development only; unset it before exposing this server.", cfg.dev_login_email)

    @app.middleware("http")
    async def require_google_auth(request: Request, call_next):
        path = request.url.path
        if cfg.edge_secret and path.startswith("/api/") and path != "/api/health" and not hmac.compare_digest(
                request.headers.get("x-melodify-edge", "").encode(), cfg.edge_secret.encode()):
            return auth_error(request, "Use the Melodify website or app", 403)
        if state and not state.ready and path.startswith(NEEDS_STATE):
            return auth_error(request, "Saved data is loading, try again", 503)
        guest_share = request.method in ("GET", "HEAD") and re.fullmatch(
            r"/api/share/[A-Za-z0-9_-]{40,100}(?:/sections/[0-9]+/audio)?", path
        ) is not None
        public_community = request.method in ("GET", "HEAD") and re.fullmatch(
            r"/api/community/projects(?:/[A-Za-z0-9_-]{1,120})?", path
        ) is not None
        optional_community_auth = public_community and (
            request.headers.get("authorization") or request.cookies.get(COOKIE)
        )
        youtube_audio_link = request.method in ("GET", "HEAD") and re.fullmatch(r"/api/youtube/audio/[A-Za-z0-9_-]{32}", path) is not None
        public_post = request.method == "POST" and path in ("/api/auth/native/session", "/api/client-errors")
        if path.startswith("/api/") and path not in ("/api/health", "/api/auth/session") and not public_post and request.method != "OPTIONS" and not guest_share and not youtube_audio_link and (not public_community or optional_community_auth):
            authorization = request.headers.get("authorization", "")
            scheme, _, token = authorization.partition(" ")
            if not durable_sessions and cfg.dev_login_email and scheme.lower() == "bearer" and token.strip() == DEV_LOGIN_TOKEN:
                client = request.client.host if request.client else ""
                if not _is_private_client(client):
                    return auth_error(request, "Local dev login only", 403)
                request.state.user_email = cfg.dev_login_email
                return await call_next(request)
            if not cfg.google_client_id or not cfg.allowed_domain:
                return auth_error(request, "Google OAuth client not configured", 503)
            if not authorization and (session_token := request.cookies.get(COOKIE)) and not session_token.startswith("mn_"):
                try:
                    member = await run_in_threadpool(sessions.lookup, session_token)
                except SessionRegistryUnavailable:
                    return auth_error(request, "Authentication unavailable", 503)
                if member:
                    if await run_in_threadpool(deletion.is_pending, member[0]):
                        return auth_error(request, "Sign in again", 401)
                    session_id = sessions.digest(session_token)
                    if path != "/api/auth/me" and request.headers.get("x-melodify-session") != session_id:
                        return auth_error(request, "Sign in again", 401)
                    if request.method not in ("GET", "HEAD") and not allowed_browser_origin(request):
                        return auth_error(request, "Origin not allowed", 403)
                    request.state.user_email, request.state.contact_email, name, picture = member
                    request.state.profile = {key: value for key, value in (("name", name), ("picture", picture)) if value}
                    request.state.session_id = session_id
                    return await call_next(request)
            if scheme.lower() != "bearer" or not token.strip():
                return auth_error(request, "Google login required", 401)
            if token.startswith("mn_"):
                if request.url.scheme != "https" and request.url.hostname not in ("localhost", "127.0.0.1", "::1"):
                    return auth_error(request, "HTTPS required", 400)
                try:
                    member = await run_in_threadpool(sessions.lookup, token)
                except SessionRegistryUnavailable:
                    return auth_error(request, "Authentication unavailable", 503)
                if not member or await run_in_threadpool(deletion.is_pending, member[0]):
                    return auth_error(request, "Sign in again", 401)
                request.state.user_email, request.state.contact_email, name, picture = member
                request.state.profile = {key: value for key, value in (("name", name), ("picture", picture)) if value}
                request.state.native_session = token
                return await call_next(request)
            if durable_sessions:
                # Only revocable registered sessions may access protected APIs.
                return auth_error(request, "Sign in again", 401)
            try:
                if cfg.allowed_domain == "*":
                    request.state.user_email, request.state.contact_email, _ = await run_in_threadpool(google_member, token.strip())
                else:
                    request.state.user_email = await run_in_threadpool(verify_google_id_token, token.strip(), cfg.google_client_id, cfg.allowed_domain)
            except SessionRegistryUnavailable:
                return auth_error(request, "Authentication unavailable", 503)
            except RuntimeError:
                return auth_error(request, "Google OAuth client not configured", 503)
            except ImportError:
                log.exception("google-auth dependency is missing")
                return auth_error(request, "google-auth not installed", 503)
            except Exception:
                return auth_error(request, "Invalid or unauthorized Google ID token", 401)
            if await run_in_threadpool(deletion.is_pending, request.state.user_email):
                return auth_error(request, "Sign in again", 401)
        return await call_next(request)

    @app.get("/api/health")
    def api_health():
        try:
            device = resolve_device(cfg.device)
        except RuntimeError:
            device = "unavailable"
        return {
            "ok": True,
            "auth_configured": bool(cfg.google_client_id and cfg.allowed_domain),
            "dev_login": bool(cfg.dev_login_email and not durable_sessions),
            "youtube_import_enabled": cfg.youtube_import_enabled,
            "separation": separate.available(),
            "max_segment_s": max_segment_s,
            "saved_data": "off" if not state else "ready" if state.ready else "loading",
            "queue": app.state.queue.stats(),
            "device": device,
        }

    @app.get("/api/auth/me")
    def api_auth_me(request: Request):
        payload = {"email": getattr(request.state, "contact_email", request.state.user_email)}
        if getattr(request.state, "native_session", None):
            payload.update(request.state.profile)
        if session_id := getattr(request.state, "session_id", None):
            payload["session_id"] = session_id
            payload.update(request.state.profile)
        return JSONResponse(payload,
                            headers={"Cache-Control": "no-store"})

    @app.get("/api/auth/storage-identity")
    def api_storage_identity(request: Request):
        """Return the verified storage owner only to an authenticated session."""
        if getattr(request.state, "session_id", None):
            kind = "cookie"
        elif getattr(request.state, "native_session", None):
            kind = "native"
        else:
            # Development tokens and direct Google ID tokens are not storage sessions.
            raise HTTPException(401, "Sign in again")
        return JSONResponse({"owner": request.state.user_email, "kind": kind},
                            headers={"Cache-Control": "no-store"})

    @app.post("/api/auth/session")
    def start_web_session(request: Request, body: WebLoginIn = Depends(_login_body)):
        if not allowed_browser_origin(request):
            raise HTTPException(403, "Origin not allowed")
        if not cfg.google_client_id or not cfg.allowed_domain:
            raise HTTPException(503, "Google OAuth client not configured")
        secure = request.url.scheme == "https"
        if not secure and request.url.hostname not in ("localhost", "127.0.0.1", "::1"):
            raise HTTPException(400, "HTTPS required")
        if not 1 <= len(body.credential) <= 8192:
            raise HTTPException(400, "Invalid credentials")
        try:
            owner, email, profile = google_member(body.credential)
        except ValueError as exc:
            raise HTTPException(401, "Invalid or unauthorized Google ID token") from exc
        except ImportError as exc:
            log.error("google-auth dependency is missing")
            raise HTTPException(503, "google-auth not installed") from exc
        if deletion.is_pending(owner):
            raise HTTPException(409, "Account deletion in progress")
        session_token = sessions.create(owner, email, body.remember, request.cookies.get(COOKIE), **profile)
        response = JSONResponse({"email": email, "session_id": sessions.digest(session_token), **profile},
                                headers={"Cache-Control": "no-store"})
        response.set_cookie(COOKIE, session_token, path="/api", secure=secure, httponly=True, samesite="lax",
                            max_age=REMEMBER_SECONDS if body.remember else None)
        return response

    @app.post("/api/auth/native/session")
    def start_native_session(request: Request, body: WebLoginIn = Depends(_login_body)):
        if not cfg.google_client_id or not cfg.allowed_domain:
            raise HTTPException(503, "Google OAuth client not configured")
        if request.url.scheme != "https" and request.url.hostname not in ("localhost", "127.0.0.1", "::1"):
            raise HTTPException(400, "HTTPS required")
        if not 1 <= len(body.credential) <= 8192:
            raise HTTPException(400, "Invalid credentials")
        try:
            owner, email, profile = google_member(body.credential)
        except ValueError as exc:
            raise HTTPException(401, "Invalid or unauthorized Google ID token") from exc
        except ImportError as exc:
            raise HTTPException(503, "google-auth not installed") from exc
        if deletion.is_pending(owner):
            raise HTTPException(409, "Account deletion in progress")
        token = sessions.create(owner, email, body.remember, None, native=True, **profile)
        return JSONResponse({"email": email, "token": token, **profile}, headers={"Cache-Control": "no-store"})

    @app.delete("/api/auth/native/session", status_code=204)
    def end_native_session(request: Request):
        token = getattr(request.state, "native_session", None)
        if not token:
            raise HTTPException(401, "Sign in again")
        sessions.revoke(token)
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @app.delete("/api/auth/session", status_code=204)
    def end_web_session(request: Request):
        if not allowed_browser_origin(request):
            raise HTTPException(403, "Origin not allowed")
        if session_token := request.cookies.get(COOKIE):
            if sessions.lookup(session_token) and request.headers.get("x-melodify-session") != sessions.digest(session_token):
                raise HTTPException(401, "Browser session changed")
            sessions.revoke(session_token)
        response = Response(status_code=204, headers={"Cache-Control": "no-store"})
        response.delete_cookie(COOKIE, path="/api", secure=request.url.scheme == "https", httponly=True, samesite="lax")
        return response

    def decode_segment(src: Path, start: float | None, end: float | None) -> Path | None:
        """Decode to WAV; None (nothing kept) when a whole-file request is longer than max_segment_s."""
        import soundfile as sf

        path = to_wav(src, store.data / "wav", start, end, max_s=max_segment_s)
        # end=None (whole file) skips the request-time length check.
        if sf.info(path).duration > max_segment_s + SEGMENT_SLACK_S:
            path.unlink(missing_ok=True)
            return None
        return path

    def run_queued(job: Job, set_step) -> dict:
        p = job.params
        cache_file = store.data / "cache" / f"{p['cache_key']}.json"
        if cache_file.exists():
            result = json.loads(cache_file.read_text(encoding="utf-8"))
            cached = True
        else:
            cached = False
            src = store.upload_path(p["sha"], p["ext"])
            set_step("decode")
            check_path = decode_segment(src, p["start"] or None, p["end"])
            if check_path is None:
                raise JobError(f"Segment exceeds {max_segment_s:g} s")
            method = p["separation"]
            requested_sep = method != "auto" and method != "none"
            mix_report = None
            if method == "auto":
                if not separate.available():
                    method = "none"
                else:
                    set_step("check")
                    import soundfile as sf
                    from .mixcheck import check_mix

                    samples, sample_rate = sf.read(check_path, dtype="float32")
                    mix_report = check_mix(samples if samples.ndim == 1 else samples.mean(axis=1), sample_rate, p["instrument"])
                    job.timings["mix_check_ms"] = round(mix_report.ms, 1)
                    method = separate.DEFAULT_SEPARATOR if mix_report.verdict == "mixed" else "none"
            if method != "none" and not separate.available():
                raise RuntimeError("Demucs not installed")
            set_step("separate" if method != "none" else "transcribe")
            t0 = time.perf_counter()
            wav = separate.isolate(src, store.data / "wav", method, start_s=p["start"] or None,
                                   end_s=p["end"], device=resolve_device(cfg.device) if method != "none" else "cpu")
            if method != "none":
                info = separate.last_run_info()
                job.timings["separation_device"] = info["device"] if info else "cached"
            job.timings["separation_ms"] = round((time.perf_counter() - t0) * 1000, 1)
            set_step("transcribe")
            t0 = time.perf_counter()
            gate = {"note_gate": True} if method != "none" and (requested_sep or (
                mix_report is not None and mix_report.verdict == "mixed")) and "note_gate" in {
                    f.name for f in dataclasses.fields(PipelineConfig)} else {}
            pipeline = PipelineConfig(check_phin_lai=p.get("check_phin_lai", False), capo=p.get("capo", 0), **gate)
            try:
                result = transcribe(wav, p["instrument"], p["lai"], p["tuning"], pipeline).to_json()
            finally:
                gc.collect()
            job.timings["transcription_ms"] = round((time.perf_counter() - t0) * 1000, 1)
            result["separation"] = method
            if mix_report is not None:
                result["mix_check"] = {"verdict": mix_report.verdict, "confidence": mix_report.confidence,
                                        "reasons": mix_report.reasons}
            if job.cancel_requested:
                raise RuntimeError("Account deletion cancelled this job")
            temp_cache = cache_file.with_name(f"{cache_file.stem}.{uuid.uuid4().hex}.tmp")
            temp_cache.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        with store._lock:
            if not cached:
                temp_cache.replace(cache_file)
            job_id = store.add_job(filename=p["filename"], sha=p["sha"], ext=p["ext"], start_s=p["start"], end_s=p["end"],
                                   instrument=p["instrument"], lai=p["lai"], tuning=p["tuning"], cache_key=p["cache_key"],
                                   owner_email=job.owner, keep_audio_days=cfg.keep_audio_days,
                                   consent_audio=p["consent_audio"], consent_store_audio=p["consent_store_audio"],
                                   consent_version=p["consent_version"], consent_at=p["consent_at"],
                                   cancelled=lambda: job.cancel_requested)
            job.result_committed = True
        store.sweep_expired_audio(app.state.queue, exclude_job_id=job.id)
        response = {"job_id": job_id, "sha": p["sha"], "cached": cached, "result": result_for_lai(result, p["lai"])}
        if result.get("alternate_phin_result"):
            response["suggested_phin_lai"] = result["detected_phin_lai"]
        return response

    app.state.queue = JobQueue(
        run_queued,
        workers=cfg.workers,
        log_path=store.data / "joblog.jsonl",
        timeout_s=cfg.job_timeout_s,
    )
    def queue_status(queue_id: str, owner_email: str) -> dict | None:
        queued_job = app.state.queue.get(queue_id)
        if queued_job is None or queued_job.owner != owner_email:
            return None
        status = app.state.queue.status(queue_id)
        if status is not None:
            # Keep the queue identifier distinct from the persisted numeric history job_id.
            status["queue_id"] = queue_id
        return status

    @app.post("/api/transcribe")
    async def api_transcribe(
        request: Request,
        file: UploadFile | None = File(None),
        sha: str | None = Form(None),
        filename: str = Form(""),
        start: float = Form(0.0),
        end: float | None = Form(None),
        instrument: str = Form("phin"),
        lai: str | None = Form(None),
        tuning: str | None = Form(None),
        separation: str = Form("none"),
        consent_audio: bool = Form(...), consent_store_audio: bool = Form(...),
        consent_version: str = Form(...), consent_at: str = Form(...),
    ):
        if not cfg.enable_sync_api:
            raise HTTPException(410, "Synchronous endpoint disabled. Use /api/queue/jobs")
        owner_email = request.state.user_email
        if not cfg.may_submit(getattr(request.state, "contact_email", owner_email)):
            raise HTTPException(403, "Account outside trial")
        consent = _consent_values(consent_audio, consent_store_audio, consent_version, consent_at)
        if instrument not in ("phin", "guitar"):
            raise HTTPException(422, "Expected phin or guitar")
        if separation not in separate.SEPARATORS:
            raise HTTPException(422, "Invalid separation mode")
        if separation != "none" and not separate.available():
            raise HTTPException(422, "Demucs not installed")
        if not math.isfinite(start) or start < 0 or (end is not None and (not math.isfinite(end) or end <= start or end - start > max_segment_s + SEGMENT_SLACK_S)):
            raise HTTPException(422, f"Segment exceeds {max_segment_s:g} s")
        if file is not None:
            name = file.filename or filename
            ext = _ext(name)
            tmp = store.data / "uploads" / f"incoming-{uuid.uuid4().hex}{ext}"
            size = 0
            h = hashlib.sha256()
            try:
                with open(tmp, "wb") as f:
                    while chunk := await file.read(1 << 20):
                        size += len(chunk)
                        if size > max_upload_bytes:
                            raise HTTPException(413, f"File exceeds {cfg.max_upload_mb} MB")
                        h.update(chunk)
                        f.write(chunk)
                sha = h.hexdigest()
                dst = store.upload_path(sha, ext)
                store.mark_upload_active(sha, ext)  # before the file appears, so a sweep cannot take it
                if dst.exists():
                    tmp.unlink()
                else:
                    tmp.replace(dst)
            finally:
                tmp.unlink(missing_ok=True)
        elif sha and _ID.match(sha):
            if not store.has_owned_audio(owner_email, sha):
                raise HTTPException(404, "Audio unavailable")
            matches = list((store.data / "uploads").glob(f"{sha}.*"))
            if not matches:
                raise HTTPException(404, "Audio unavailable")
            dst, ext, name = matches[0], matches[0].suffix, filename
        else:
            raise HTTPException(422, "Audio required")

        store.mark_upload_active(sha, ext)
        try:
            key_src = json.dumps([sha, round(start, 2), None if end is None else round(end, 2), instrument, lai, tuning, PIPELINE_VERSION]
                                 + ([separation] if separation != "none" else []))
            cache_key = hashlib.sha256(key_src.encode()).hexdigest()[:32]
            cache_file = store.data / "cache" / f"{cache_key}.json"
            cached = cache_file.exists()
            if cached:
                result = json.loads(cache_file.read_text(encoding="utf-8"))
            else:
                def work() -> dict:
                    t0 = time.perf_counter()
                    if decode_segment(dst, start or None, end) is None:
                        raise HTTPException(422, f"Segment exceeds {max_segment_s:g} s")
                    wav = separate.isolate(dst, store.data / "wav", separation, start_s=start or None, end_s=end)
                    sep_ms = round((time.perf_counter() - t0) * 1000, 1)
                    r = transcribe(wav, instrument, lai, tuning, PipelineConfig())
                    out = r.to_json()
                    out.setdefault("timings_ms", {})["separation"] = sep_ms
                    out["separation"] = separation
                    return out

                try:
                    result = await run_in_threadpool(work)
                except subprocess.CalledProcessError as e:
                    raise HTTPException(422, "Unreadable audio") from e
            with store._lock:
                if not cached:
                    cache_file.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
                job_id = store.add_job(filename=name, sha=sha, ext=ext, start_s=start, end_s=end, instrument=instrument,
                                       lai=lai, tuning=tuning, cache_key=cache_key, owner_email=owner_email,
                                       keep_audio_days=cfg.keep_audio_days, **consent)
            return {"job_id": job_id, "sha": sha, "cached": cached, "result": result}
        finally:
            store.unmark_upload_active(sha, ext)
            store.sweep_expired_audio(app.state.queue)

    @app.post("/api/queue/jobs")
    async def api_queue_submit(
        request: Request,
        file: UploadFile | None = File(None), sha: str | None = Form(None), filename: str = Form(""),
        display_filename: str | None = Form(None),
        submission_id: str | None = Form(None),
        start: float = Form(0.0), end: float | None = Form(None), instrument: str = Form("phin"),
        lai: str | None = Form(None), tuning: str | None = Form(None), capo: int = Form(0), separation: str = Form("auto"),
        consent_audio: bool = Form(...), consent_store_audio: bool = Form(...),
        consent_version: str = Form(...), consent_at: str = Form(...),
    ):
        owner_email = request.state.user_email
        if not cfg.may_submit(getattr(request.state, "contact_email", owner_email)):
            raise HTTPException(403, "Account outside trial")
        consent = _consent_values(consent_audio, consent_store_audio, consent_version, consent_at)
        if instrument not in ("phin", "guitar"):
            raise HTTPException(422, "Expected phin or guitar")
        if not 0 <= capo <= 7 or (instrument != "guitar" and capo != 0):
            raise HTTPException(422, "Invalid guitar capo (0-7)")
        if separation not in (*separate.SEPARATORS, "auto"):
            raise HTTPException(422, "Invalid separation mode")
        if not math.isfinite(start) or start < 0 or (end is not None and (not math.isfinite(end) or end <= start or end - start > max_segment_s + SEGMENT_SLACK_S)):
            raise HTTPException(422, f"Segment exceeds {max_segment_s:g} s")
        if (submission_id is None and "submission_id" in await request.form()) or (
            submission_id is not None and not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", submission_id)
        ):
            raise HTTPException(422, "Invalid submission ID")
        existing = submission_id and app.state.queue.find_submission(owner_email, submission_id)
        if existing:
            return queue_status(existing.id, owner_email)
        if cfg.max_active_per_user > 0 and app.state.queue.active_count(owner_email) >= cfg.max_active_per_user:
            raise HTTPException(429, "Queue full")
        if not rate_limiter.check_and_record(owner_email):
            raise HTTPException(429, "Rate limit exceeded")
        tmp = None
        if file is not None:
            upload_name = file.filename or filename
            name = display_filename or filename or upload_name
            ext = _ext(upload_name)
            tmp = store.data / "uploads" / f"incoming-{uuid.uuid4().hex}{ext}"
            size, h = 0, hashlib.sha256()
            try:
                with open(tmp, "wb") as out:
                    while chunk := await file.read(1 << 20):
                        size += len(chunk)
                        if size > max_upload_bytes:
                            raise HTTPException(413, f"File exceeds {cfg.max_upload_mb} MB")
                        h.update(chunk)
                        out.write(chunk)
                sha = h.hexdigest()
                dst = store.upload_path(sha, ext)
            except BaseException:
                tmp.unlink(missing_ok=True)
                raise
        elif sha and _ID.fullmatch(sha):
            if not store.has_owned_audio(owner_email, sha):
                raise HTTPException(404, "Audio unavailable")
            matches = list((store.data / "uploads").glob(f"{sha}.*"))
            if not matches:
                raise HTTPException(404, "Audio unavailable")
            dst, ext, name = matches[0], matches[0].suffix, display_filename or filename
        else:
            raise HTTPException(422, "Audio required")
        check_phin_lai = cfg.phin_lai_suggestions and instrument == "phin" and lai in ("yai", "noi") and tuning in (None, lai)
        key_parts = [sha, round(start, 2), None if end is None else round(end, 2), instrument, lai, tuning,
                     PIPELINE_VERSION, separation]
        if capo:
            key_parts.append(f"capo:{capo}")
        if check_phin_lai:
            key_parts.append("phin-lai-v1")
        key_src = json.dumps(key_parts)
        cache_key = hashlib.sha256(key_src.encode()).hexdigest()[:32]
        def before_create():
            if cfg.max_active_per_user > 0 and app.state.queue.active_count(owner_email) >= cfg.max_active_per_user:
                raise HTTPException(429, "Queue full")
            if tmp is not None and not dst.exists():
                tmp.replace(dst)

        try:
            queued = app.state.queue.submit({"filename": name, "sha": sha, "ext": ext, "start": start, "end": end,
                                         "instrument": instrument, "lai": lai, "tuning": tuning, "capo": capo,
                                         "check_phin_lai": check_phin_lai,
                                         "separation": separation, "cache_key": cache_key, **consent},
                                        priority=cfg.priority_of(getattr(request.state, "contact_email", owner_email)), owner=owner_email,
                                        submission_id=submission_id, before_create=before_create)
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)
        return queue_status(queued.id, owner_email)

    @app.get("/api/queue/jobs/{queue_id}")
    def api_queue_status(queue_id: str, request: Request):
        status = queue_status(queue_id, request.state.user_email)
        if status is None:
            raise HTTPException(404, "Queue job not found")
        return status

    @app.delete("/api/queue/jobs/{queue_id}", status_code=204)
    def api_cancel_queue_job(queue_id: str, request: Request):
        with store._lock:
            cancelled = app.state.queue.cancel(queue_id, request.state.user_email)
        if cancelled is None:
            raise HTTPException(404, "Queue job not found")
        if not cancelled:
            raise HTTPException(409, "Queue job already finished")
        store.sweep_expired_audio(app.state.queue)

    def _youtube_error_response(exc: YoutubeImportError) -> JSONResponse:
        if isinstance(exc, YtdlpUnavailableError):
            return JSONResponse({"error": "YTDLP_UNAVAILABLE", "message": str(exc)}, status_code=501)
        if isinstance(exc, YoutubeBotCheckError):
            return JSONResponse({"error": "YOUTUBE_BOT_CHECK", "message": str(exc)}, status_code=422)
        if isinstance(exc, YoutubeInvalidUrlError):
            return JSONResponse({"error": "INVALID_YOUTUBE_URL", "message": str(exc)}, status_code=422)
        return JSONResponse({"error": "YOUTUBE_IMPORT_FAILED", "message": str(exc)}, status_code=422)

    # Slow fetches run as background jobs: the client polls the job, then plays a short-lived,
    # unguessable link (browsers cannot use YouTube's IP-bound stream URLs, and need no auth for audio).
    media_jobs: dict[str, dict] = {}
    media_links: dict[str, tuple[Path, float]] = {}
    media_dir = store.data / "media-fetch"
    # Slow remote hosts must not use up the threads every other route shares.
    media_threads = anyio.CapacityLimiter(MEDIA_MAX_PARALLEL)

    def _media_error_code(exc: Exception) -> str:
        if isinstance(exc, MediaFetchError):
            return exc.code
        if isinstance(exc, YtdlpUnavailableError):
            return "YTDLP_UNAVAILABLE"
        if isinstance(exc, YoutubeBotCheckError):
            return "YOUTUBE_BOT_CHECK"
        if isinstance(exc, YoutubeInvalidUrlError):
            return "INVALID_YOUTUBE_URL"
        return "YOUTUBE_IMPORT_FAILED"

    def _prune_media() -> None:
        now = time.time()
        live = set()
        for token, (path, expires) in list(media_links.items()):
            if expires < now:
                media_links.pop(token, None)
            else:
                live.add(path.parent)
        for job_id, job in list(media_jobs.items()):
            if job["created"] < now - MEDIA_JOB_TTL_S:
                media_jobs.pop(job_id, None)
        # Downloaded files may retain the source timestamp. Date each preview by its directory.
        for folder in media_dir.glob("*"):
            if folder not in live and folder.is_dir() and folder.stat().st_mtime < now - MEDIA_LINK_TTL_S:
                shutil.rmtree(folder, ignore_errors=True)

    def _start_media_job(owner: str, work: Callable[[Path], tuple[Path, dict]], background: BackgroundTasks) -> str:
        pending = [j["owner"] for j in media_jobs.values() if j["status"] == "pending"]
        if pending.count(owner) >= MEDIA_MAX_PENDING_PER_USER:
            raise HTTPException(429, "Too many downloads in progress")
        used = 0
        for file in media_dir.glob("*/*"):
            with suppress(OSError):  # a running download may rename or remove it
                used += file.stat().st_size
        if used + (len(pending) + 1) * MAX_FETCH_BYTES > MEDIA_MAX_DISK_BYTES:
            raise HTTPException(429, "Downloads are busy, try again later")
        if not rate_limiter.check_and_record(owner):
            raise HTTPException(429, "Rate limit exceeded")
        job_id = uuid.uuid4().hex
        job = {"owner": owner, "status": "pending", "created": time.time()}
        media_jobs[job_id] = job
        folder = media_dir / job_id

        async def run() -> None:
            try:
                path, info = await anyio.to_thread.run_sync(work, folder, limiter=media_threads)
                token = secrets.token_urlsafe(24)
                media_links[token] = (path, time.time() + MEDIA_LINK_TTL_S)
                job.update(status="done", result={**info, "audio_url": f"/api/youtube/audio/{token}"})
            except (YoutubeImportError, MediaFetchError) as exc:
                job.update(status="failed", error=_media_error_code(exc), message=str(exc))
            except Exception:
                log.exception("media job failed")
            finally:
                if job["status"] != "done":  # a job left pending would keep its owner's slot
                    job["status"] = "failed"
                    job.setdefault("error", "MEDIA_FETCH_FAILED")
                    job.setdefault("message", "ดาวน์โหลดไม่สำเร็จ")
                    shutil.rmtree(folder, ignore_errors=True)

        background.add_task(run)
        return job_id

    @app.post("/api/youtube/preview", status_code=202)
    async def api_youtube_preview(body: YoutubePreviewIn, request: Request, background: BackgroundTasks):
        if not cfg.youtube_import_enabled:
            return JSONResponse(
                {"error": "YOUTUBE_IMPORT_DISABLED", "message": "ฟีเจอร์นำเข้าจาก YouTube ยังปิดใช้งานอยู่"},
                status_code=403,
            )
        url = body.url

        def work(folder: Path) -> tuple[Path, dict]:
            info = preview_youtube(url)
            # Some platforms (X, Instagram) omit the duration; the app then measures the file itself.
            duration = info.get("duration_sec")
            if duration is not None and duration > YOUTUBE_MAX_PREVIEW_S:
                raise MediaFetchError(
                    f"วิดีโอต้องยาวไม่เกิน {YOUTUBE_MAX_PREVIEW_S // 60} นาที", code="YOUTUBE_TOO_LONG"
                )
            path = download_youtube_audio(url, folder)
            return path, {**info, "duration_s": duration}

        return {"job_id": _start_media_job(request.state.user_email, work, background), "status": "pending"}

    @app.post("/api/media/fetch", status_code=202)
    async def api_media_fetch(body: MediaFetchIn, request: Request, background: BackgroundTasks):
        owner = request.state.user_email
        url = body.url
        name = filename_from_url(url)

        def work(folder: Path) -> tuple[Path, dict]:
            path = fetch_url_to_file(url, folder / name)
            try:
                check_media(path)
            except subprocess.CalledProcessError as exc:
                raise MediaFetchError("ลิงก์นี้ไม่ใช่ไฟล์เสียงหรือวิดีโอที่รองรับ") from exc
            return path, {"title": name, "duration_s": None}

        return {"job_id": _start_media_job(owner, work, background), "status": "pending"}

    @app.get("/api/media/jobs/{job_id}")
    async def api_media_job(job_id: str, request: Request):
        job = media_jobs.get(job_id)
        if not job or job["owner"] != request.state.user_email:
            raise HTTPException(404, "Job not found")
        return {k: v for k, v in job.items() if k not in ("owner", "created")}

    @app.get("/api/youtube/audio/{token}")
    async def api_youtube_audio(token: str):
        entry = media_links.get(token)
        if not entry or entry[1] < time.time() or not entry[0].exists():
            raise HTTPException(404, "Audio unavailable")
        media_type = mimetypes.guess_type(entry[0].name)[0] or ""
        # The name comes from the link, so it may only pick between audio and video types.
        return FileResponse(entry[0], media_type=media_type if media_type.startswith(("audio/", "video/")) else "audio/webm")

    @app.post("/api/youtube/import")
    async def api_youtube_import(body: YoutubeImportIn, request: Request):
        if not cfg.youtube_import_enabled:
            return JSONResponse(
                {"error": "YOUTUBE_IMPORT_DISABLED", "message": "ฟีเจอร์นำเข้าจาก YouTube ยังปิดใช้งานอยู่"},
                status_code=403,
            )
        owner_email = request.state.user_email
        if not cfg.may_submit(getattr(request.state, "contact_email", owner_email)):
            raise HTTPException(403, "Account outside trial")
        consent_at = body.consent_at or dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        consent = _consent_values(body.consent_audio, body.consent_store_audio, body.consent_version, consent_at)
        if body.instrument not in ("phin", "guitar"):
            raise HTTPException(422, "Expected phin or guitar")
        if not 0 <= body.capo <= 7 or (body.instrument != "guitar" and body.capo != 0):
            raise HTTPException(422, "Invalid guitar capo (0-7)")
        if body.separation not in (*separate.SEPARATORS, "auto"):
            raise HTTPException(422, "Invalid separation mode")
        start_val = 0.0 if body.start_sec is None else body.start_sec
        if (
            not math.isfinite(start_val)
            or start_val < 0
            or (body.end_sec is not None and (not math.isfinite(body.end_sec) or body.end_sec <= start_val or body.end_sec - start_val > max_segment_s + SEGMENT_SLACK_S))
        ):
            raise HTTPException(422, f"Segment exceeds {max_segment_s:g} s")
        if cfg.max_active_per_user > 0 and app.state.queue.active_count(owner_email) >= cfg.max_active_per_user:
            raise HTTPException(429, "Queue full")
        if not rate_limiter.check_and_record(owner_email):
            raise HTTPException(429, "Rate limit exceeded")

        tmp_dir = store.data / "uploads" / f"yt-tmp-{uuid.uuid4().hex}"
        try:
            try:
                audio_path = await anyio.to_thread.run_sync(
                    download_youtube_audio,
                    body.url,
                    tmp_dir,
                    body.start_sec,
                    body.end_sec,
                    limiter=media_threads,
                )
            except YoutubeImportError as exc:
                return _youtube_error_response(exc)

            if audio_path.stat().st_size > max_upload_bytes:
                raise HTTPException(413, f"File exceeds {cfg.max_upload_mb} MB")
            sha = await run_in_threadpool(sha256_file, audio_path)
            ext = _ext(audio_path.name)
            dst = store.upload_path(sha, ext)
            if not dst.exists():
                audio_path.replace(dst)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

        if cfg.max_active_per_user > 0 and app.state.queue.active_count(owner_email) >= cfg.max_active_per_user:
            raise HTTPException(429, "Queue full")
        name = body.display_filename or f"YouTube ({sha[:8]}){ext}"
        check_phin_lai = cfg.phin_lai_suggestions and body.instrument == "phin" and body.lai in ("yai", "noi") and body.tuning in (None, body.lai)
        key_parts = [sha, 0.0, None, body.instrument, body.lai, body.tuning, PIPELINE_VERSION, body.separation]
        if body.capo:
            key_parts.append(f"capo:{body.capo}")
        if check_phin_lai:
            key_parts.append("phin-lai-v1")
        cache_key = hashlib.sha256(json.dumps(key_parts).encode()).hexdigest()[:32]
        queued = app.state.queue.submit(
            {
                "filename": name,
                "sha": sha,
                "ext": ext,
                "start": 0.0,
                "end": None,
                "instrument": body.instrument,
                "lai": body.lai,
                "tuning": body.tuning,
                "capo": body.capo,
                "check_phin_lai": check_phin_lai,
                "separation": body.separation,
                "cache_key": cache_key,
                **consent,
            },
            priority=cfg.priority_of(getattr(request.state, "contact_email", owner_email)),
            owner=owner_email,
        )
        status = queue_status(queued.id, owner_email)
        if status is not None:
            status["sha"] = sha
        return status

    @app.get("/api/jobs")
    def api_jobs(request: Request):
        return [{k: j[k] for k in ("id", "created", "filename", "start_s", "end_s", "instrument", "lai")} |
                {"edited": bool(j["edited"]), "audio_available": store.job_audio_available(j)}
                for j in store.jobs(request.state.user_email)]

    @app.get("/api/jobs/{job_id}")
    def api_job(job_id: int, request: Request):
        j = store.job(job_id, request.state.user_email)
        result = store.cached_result(j)
        if result is not None:
            result = result_for_lai(result, j["lai"])
        payload = {**{k: v for k, v in j.items() if k not in ("edited", "consent_log")}, "result": result,
                   "audio_available": store.job_audio_available(j),
                   "edited": json.loads(j["edited"]) if j["edited"] else None}
        payload["separated_audio_available"] = bool(
            store.has_owned_audio(request.state.user_email, j["sha"]) and _separated_wav_path(store, j) is not None)
        return payload

    @app.get("/api/jobs/{job_id}/separated-audio")
    def api_separated_audio(job_id: int, request: Request):
        j = store.job(job_id, request.state.user_email)
        if not store.has_owned_audio(request.state.user_email, j["sha"]):
            raise HTTPException(404, "Audio unavailable")
        wav_path = _separated_wav_path(store, j)
        if wav_path is None or not wav_path.is_file():
            raise HTTPException(404, "Separated audio unavailable")
        return FileResponse(wav_path, media_type="audio/wav", filename=f"separated_{job_id}.wav")

    @app.post("/api/jobs/{job_id}/phin-lai/{lai}")
    def api_choose_phin_lai(job_id: int, lai: PhinLai, request: Request):
        return store.choose_phin_lai(job_id, request.state.user_email, lai)

    @app.delete("/api/jobs/{job_id}")
    def api_delete_job(job_id: int, request: Request):
        deleted = store.delete_job(job_id, request.state.user_email)
        app.state.queue.forget_result_job(job_id, request.state.user_email)
        store.sweep_expired_audio(app.state.queue)
        return {"ok": True, "deleted_job_id": deleted["id"]}

    @app.delete("/api/account")
    def api_delete_account(request: Request):
        # Resumable multi-store deletion; the session is revoked first, and any
        # interrupted run is retried periodically in the background loop.
        result = deletion.run(request.state.user_email)
        if result["status"] != "deleted":
            return JSONResponse({"ok": False, "status": "pending"}, status_code=202, headers={"Cache-Control": "no-store"})
        return {"ok": True, "status": "deleted", "deleted_jobs": result["deleted_jobs"],
                "cancelled_queue_jobs": result["cancelled_queue_jobs"]}

    @app.get("/api/audio/{sha}")
    def api_audio(sha: str, request: Request):
        if not _ID.match(sha):
            raise HTTPException(404)
        if not store.has_owned_audio(request.state.user_email, sha):
            raise HTTPException(404, "Audio unavailable")
        matches = list((store.data / "uploads").glob(f"{sha}.*"))
        if not matches:
            raise HTTPException(404)
        return FileResponse(matches[0])

    @app.post("/api/jobs/{job_id}/corrections")
    def api_corrections(job_id: int, body: CorrectionIn, request: Request):
        j = store.job(job_id, request.state.user_email)
        patch = {
            "type": "TeacherCorrectionPatch",
            "patch_id": uuid.uuid4().hex, "owner_hmac": store.owner_hmac(request.state.user_email),
            "time": dt.datetime.now().isoformat(timespec="seconds"),
            "job_id": job_id, "audio_sha": j["sha"], "start_s": j["start_s"], "end_s": j["end_s"],
            "instrument": j["instrument"], "pipeline": PIPELINE_VERSION,
            **body.model_dump(exclude={"all_edit_ops"}),
        }
        store.save_correction(job_id, request.state.user_email, patch,
                              {"events": body.edited_events, "meta": body.meta,
                               "edit_ops": body.all_edit_ops if body.all_edit_ops is not None else body.edit_ops})
        return {"ok": True, "edit_count": len(body.edit_ops)}

    @app.post("/api/jobs/{job_id}/use-as-truth")
    def api_use_as_truth(job_id: int, body: TruthIn, request: Request):
        # It writes files for the eval set, so with sign-in open to everyone only the listed team may use it.
        if cfg.allowed_domain == "*" and cfg.priority_of(getattr(request.state, "contact_email", request.state.user_email)):
            raise HTTPException(403, "Account outside trial")
        if body.split not in ("dev", "test"):
            raise HTTPException(422, "Expected dev or test split")
        j = store.job(job_id, request.state.user_email)
        if not store.job_audio_available(j):
            raise HTTPException(410, "Audio unavailable for ground truth")
        clip_id = re.sub(r"[^a-z0-9-]+", "-", (body.name or f"{j['instrument']}-job{job_id}").lower()).strip("-")
        clips, truth = eval_dir / "clips", eval_dir / "truth"
        clips.mkdir(parents=True, exist_ok=True)
        truth.mkdir(parents=True, exist_ok=True)
        existing_truth = truth / f"{clip_id}.json"
        existing_clip = next(clips.glob(f"{clip_id}.*"), None)
        if existing_truth.exists():
            try:
                existing_meta = json.loads(existing_truth.read_text(encoding="utf-8")).get("meta", {})
            except (OSError, json.JSONDecodeError):
                existing_meta = {}
            if existing_meta.get("owner_email") != request.state.user_email:
                raise HTTPException(409, "Ground truth name taken")
        elif existing_clip is not None:
            raise HTTPException(409, "Clip name taken")
        src = store.upload_path(j["sha"], j["ext"])
        dst = clips / f"{clip_id}.wav"
        cmd = [find_ffmpeg() or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
        if j["start_s"]:
            cmd += ["-ss", str(j["start_s"])]
        if j["end_s"] is not None:
            cmd += ["-to", str(j["end_s"])]
        run_ffmpeg([*cmd, *SAFE_INPUT, "-i", str(src), "-vn", "-ac", "1", "-ar", "22050", str(dst)])
        # Events are relative to the segment start already.
        tonic = body.tonic_midi
        data = {
            "meta": {"clip": dst.name, "instrument": j["instrument"], "lai": j["lai"] or "", "tuning": j["tuning"] or "",
                     "tonic": str(tonic), "source": f"melodify job {job_id}",
                     "owner_email": request.state.user_email} | _sep_meta(j),
            "events": sorted(body.events, key=lambda e: e["start_ms"]),
        }
        (truth / f"{clip_id}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        split_file = eval_dir / "split.json"
        splits = json.loads(split_file.read_text(encoding="utf-8")) if split_file.exists() else {}
        splits[clip_id] = body.split
        split_file.write_text(json.dumps(splits, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return {"ok": True, "clip_id": clip_id, "split": body.split}

    @app.exception_handler(Exception)
    async def on_error(request, exc):  # noqa: ARG001
        log.exception("unhandled error")
        headers = {"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"} if request.url.path == "/api" or request.url.path.startswith("/api/") else None
        return JSONResponse({"detail": "Internal server error"}, status_code=500, headers=headers)

    @app.middleware("http")
    async def api_security_headers(request: Request, call_next):
        response = await call_next(request)
        if state and request.method not in ("GET", "HEAD", "OPTIONS"):
            state.wake.set()
        if request.url.path == "/api" or request.url.path.startswith("/api/"):
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["Content-Security-Policy"] = "sandbox"
        return response

    dist = web_dist or WEB_DIST
    if dist.exists():
        app.mount("/", SpaFiles(directory=dist, html=True), name="web")
    return app


def warm_up() -> None:
    """Load the model and compile librosa's numba code so the first click is fast."""
    import numpy as np
    import soundfile as sf
    import tempfile

    try:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "warm.wav"
            t = np.arange(22050 * 4) / 22050
            sf.write(p, 0.3 * np.sin(2 * np.pi * 440 * t), 22050)
            transcribe(p, "phin", "yai")
        log.warning("Melodify พร้อมใช้งาน")
    except Exception:  # noqa: BLE001
        log.exception("warm-up failed")


def _port_in_use(port: int) -> bool:
    import socket

    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _is_melodify(port: int) -> bool:
    """True when whatever answers on this port is a Melodify worker (its /api/health shape)."""
    import urllib.request

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1.5) as r:
            body = json.loads(r.read().decode("utf-8"))
    except Exception:  # noqa: BLE001 - anything else on the port (other app, not HTTP, error page)
        return False
    return isinstance(body, dict) and body.get("ok") is True and "queue" in body and "auth_configured" in body


def _open_browser_when_ready(url: str, port: int) -> None:
    import time
    import webbrowser

    for _ in range(100):
        if _port_in_use(port):
            webbrowser.open(url)
            return
        time.sleep(0.2)


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    load_env_file()  # so MELODIFY_PORT in worker/.env is honoured, not only a shell variable
    port = int(os.environ.get("MELODIFY_PORT", "8000"))
    url = f"http://127.0.0.1:{port}/"
    open_browser = os.environ.get("MELODIFY_OPEN") == "1"
    if _port_in_use(port):
        if not _is_melodify(port):
            log.error("พอร์ต %s ถูกโปรแกรมอื่นใช้อยู่ (ไม่ใช่ Melodify) จึงเปิด Melodify ไม่ได้ "
                      "แก้ได้โดยใส่ MELODIFY_PORT=8010 ใน worker/.env แล้วเปิดใหม่ "
                      "และในแอปให้ตั้งเซิร์ฟเวอร์เป็น http://<IP เครื่องนี้>:8010", port)
            raise SystemExit(1)
        log.warning("Melodify เปิดอยู่แล้วที่ %s", url)
        if open_browser:
            _open_browser_when_ready(url, port)
        return
    if not (WEB_DIST / "index.html").exists():
        log.warning("ยังไม่มีหน้าเว็บ (app/dist) ให้รัน: cd app; npm run export:web")
    log.warning("กำลังเปิด Melodify ที่ %s (ปิดหน้าต่างนี้เพื่อหยุด)", url)
    os.environ.setdefault("MELODIFY_WARM_UP", "1")
    if open_browser:
        threading.Thread(target=_open_browser_when_ready, args=(url, port), daemon=True).start()
    uvicorn.run(create_app(), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
