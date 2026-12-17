"""Read-only public project shares and owner share management routes."""

from __future__ import annotations

import datetime as dt
import math
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, StrictInt

from .audio import sha256_file
from .tools import find_ffmpeg
from .projects import MAX_SECTION_S, ProjectError, ProjectStore
from .shares import ShareStore


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreateShareIn(_Body):
    expires_in_seconds: StrictInt | None = ShareStore.DEFAULT_EXPIRY_SECONDS


MAX_SHARED_AUDIO_SECONDS = MAX_SECTION_S


def _render_audio_segment(source: Path, start_s: float, end_s: float) -> Path:
    """Decode just the selected interval to an isolated temporary WAV."""
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg is unavailable")
    handle = tempfile.NamedTemporaryFile(prefix="melodify-share-", suffix=".wav", delete=False)
    target = Path(handle.name)
    handle.close()
    try:
        subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                        "-ss", str(start_s), "-to", str(end_s), "-i", str(source),
                        "-vn", "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le", str(target)],
                       check=True, capture_output=True)
        return target
    except Exception:
        target.unlink(missing_ok=True)
        raise


def _is_finite_number(value) -> bool:
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)


def _resolve_eligible_audio(
    jobs,
    *,
    raw_job_id,
    owner_email: str,
    start_s,
    end_s,
) -> tuple[dict, Path, float, float] | None:
    """Validate retained audio eligibility and section bounds fail-closed."""
    if raw_job_id is None or isinstance(raw_job_id, bool) or not isinstance(raw_job_id, (int, str)):
        return None
    job_lookup = getattr(jobs, "job", None)
    available = getattr(jobs, "job_audio_available", None)
    upload_path = getattr(jobs, "upload_path", None)
    if not callable(job_lookup) or not callable(available) or not callable(upload_path):
        return None
    try:
        job_id = int(raw_job_id)
        if job_id < 1:
            return None
        job = job_lookup(job_id, owner_email)
    except (TypeError, ValueError, HTTPException):
        return None
    if not isinstance(job, dict) or not available(job):
        return None
    job_start, job_end = job.get("start_s"), job.get("end_s")
    if (not _is_finite_number(start_s) or not _is_finite_number(end_s)
            or start_s < 0 or end_s <= start_s or end_s - start_s > MAX_SHARED_AUDIO_SECONDS
            or not _is_finite_number(job_start) or not _is_finite_number(job_end)
            # Fail closed when the section's source timeline cannot be
            # proven to fit inside the retained job's selected interval.
            or start_s < job_start or end_s > job_end):
        return None
    sha, ext = job.get("sha"), job.get("ext")
    if not isinstance(sha, str) or not sha or not isinstance(ext, str) or not ext:
        return None
    source = upload_path(sha, ext)
    if not isinstance(source, Path):
        source = Path(source)
    if not source.is_file():
        return None
    return job, source, float(start_s), float(end_s)


def _remaining_retention_days(orig_job: dict, now: dt.datetime) -> float | None:
    expires_raw = orig_job.get("audio_expires")
    if not isinstance(expires_raw, str) or not expires_raw.strip():
        return None
    try:
        expires_dt = dt.datetime.fromisoformat(expires_raw.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if expires_dt.tzinfo is None:
        return None
    remaining_seconds = (expires_dt - now).total_seconds()
    if not math.isfinite(remaining_seconds) or remaining_seconds <= 0:
        return None
    return remaining_seconds / 86400.0


def _persist_audio_segment(segment: Path, dst: Path) -> None:
    """Atomically store a rendered WAV segment at dst if not already present."""
    if dst.exists():
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    staged = dst.with_name(f".{dst.name}.{uuid.uuid4().hex}.tmp")
    try:
        shutil.copyfile(segment, staged)
        try:
            staged.replace(dst)
        except OSError:
            if not dst.exists():
                raise
    finally:
        staged.unlink(missing_ok=True)


def _copy_section_audio(
    jobs,
    *,
    orig_owner: str,
    recipient_email: str,
    project_name: str,
    section: dict,
) -> tuple[str, float] | None:
    """Copy one section's retained, unexpired audio interval into an owned job."""
    if section.get("job_id") is None:
        return None
    if not (callable(getattr(jobs, "add_job", None))
            and callable(getattr(jobs, "job_audio_available", None))
            and callable(getattr(jobs, "upload_path", None))):
        return None
    eligible = _resolve_eligible_audio(
        jobs,
        raw_job_id=section["job_id"],
        owner_email=orig_owner,
        start_s=section["start_s"],
        end_s=section["end_s"],
    )
    if eligible is None:
        return None
    orig_job, source, start_s, end_s = eligible
    if _remaining_retention_days(orig_job, dt.datetime.now(dt.timezone.utc)) is None:
        return None
    duration = end_s - start_s
    segment: Path | None = None
    marked_sha: str | None = None
    mark_active = getattr(jobs, "mark_upload_active", None)
    unmark_active = getattr(jobs, "unmark_upload_active", None)
    try:
        segment = _render_audio_segment(source, start_s, end_s)
        new_sha = sha256_file(segment)
        dst = jobs.upload_path(new_sha, ".wav")
        if not isinstance(dst, Path):
            dst = Path(dst)
        if callable(mark_active) and callable(unmark_active):
            mark_active(new_sha, ".wav")
            marked_sha = new_sha
        _persist_audio_segment(segment, dst)
        now = dt.datetime.now(dt.timezone.utc)
        remaining_days = _remaining_retention_days(orig_job, now)
        if remaining_days is None:
            return None
        new_job_id = jobs.add_job(
            filename=f"{project_name} - {section['name']}.wav",
            sha=new_sha,
            ext=".wav",
            start_s=0.0,
            end_s=duration,
            instrument=orig_job.get("instrument") or "phin",
            lai=orig_job.get("lai"),
            tuning=orig_job.get("tuning"),
            cache_key=f"shared-copy-{uuid.uuid4().hex[:24]}",
            owner_email=recipient_email,
            keep_audio_days=remaining_days,
            consent_audio=True,
            consent_store_audio=True,
            consent_version="shared-copy-v1",
            consent_at=now.isoformat(timespec="seconds"),
        )
        return str(new_job_id), duration
    except (OSError, RuntimeError, subprocess.SubprocessError):
        return None
    finally:
        if marked_sha is not None and callable(unmark_active):
            unmark_active(marked_sha, ".wav")
        if segment is not None:
            segment.unlink(missing_ok=True)


def create_share_router(shares: ShareStore, projects: ProjectStore, jobs) -> APIRouter:
    """Build share routes, including per-section retained-audio playback."""
    router = APIRouter(tags=["shares"])

    def owner(request: Request) -> str:
        email = getattr(request.state, "user_email", None)
        if not isinstance(email, str) or not email.strip():
            raise HTTPException(401, "Authentication required")
        return email

    def no_store(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Pragma"] = "no-cache"
        response.headers["Referrer-Policy"] = "no-referrer"

    @router.post("/api/projects/{project_id}/shares", status_code=201)
    def create(project_id: str, body: CreateShareIn, request: Request, response: Response):
        no_store(response)
        try:
            return shares.create_share(owner(request), project_id, body.expires_in_seconds)
        except ProjectError as exc:
            message = str(exc)
            raise HTTPException(404 if "project not found" in message else 422, message) from exc

    @router.get("/api/projects/{project_id}/shares")
    def list_shares(project_id: str, request: Request, response: Response):
        no_store(response)
        try:
            return shares.list_shares(owner(request), project_id)
        except ProjectError as exc:
            message = str(exc)
            raise HTTPException(404 if "project not found" in message else 422, message) from exc

    @router.delete("/api/shares/{share_id}", status_code=204)
    def revoke(share_id: str, request: Request, response: Response):
        no_store(response)
        try:
            if not shares.revoke_share(owner(request), share_id):
                raise HTTPException(404, "Share not found")
        except ProjectError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.get("/api/share/{token}")
    def guest_view(token: str, response: Response):
        no_store(response)
        result = shares.resolve(token)
        if result is None:
            raise HTTPException(404, "Share not found or expired")
        return result

    @router.get("/api/share/{token}/sections/{position}/audio")
    def guest_section_audio(token: str, position: int, background_tasks: BackgroundTasks,
                            response: Response):
        no_store(response)
        # Re-resolve the token and exact project section on every read. The
        # guest supplies only a public position, never a job ID or SHA.
        target = shares.resolve_audio_target(token, position)
        if target is None:
            raise HTTPException(404, "Share audio not found or expired")
        eligible = _resolve_eligible_audio(
            jobs,
            raw_job_id=target["job_id"],
            owner_email=target["owner"],
            start_s=target["start_s"],
            end_s=target["end_s"],
        )
        if eligible is None:
            raise HTTPException(404, "Share audio not found or expired")
        _job, source, start_s, end_s = eligible
        try:
            segment = _render_audio_segment(source, start_s, end_s)
        except (OSError, RuntimeError, subprocess.SubprocessError):
            raise HTTPException(503, "Audio segment unavailable")
        background_tasks.add_task(segment.unlink, missing_ok=True)
        file_response = FileResponse(segment, media_type="audio/wav", filename="section.wav",
                                     background=background_tasks)
        no_store(file_response)
        return file_response

    @router.post("/api/share/{token}/copy", status_code=201)
    def copy(token: str, request: Request, response: Response):
        no_store(response)
        email = owner(request)
        snapshot = shares.resolve_copy_sources(token)
        if snapshot is None:
            raise HTTPException(404, "Share not found or expired")
        copied_audio_sections = 0
        skipped_audio_sections = 0
        try:
            copied = projects.create_project(email, snapshot["name"])
            for section in snapshot["sections"]:
                copied_audio = _copy_section_audio(
                    jobs,
                    orig_owner=snapshot["owner"],
                    recipient_email=email,
                    project_name=snapshot["name"],
                    section=section,
                )
                if copied_audio is not None:
                    new_job_id, duration = copied_audio
                    projects.add_section(
                        email, copied["id"], name=section["name"],
                        start_s=0.0, end_s=duration,
                        content=section["content"], speed=section["speed"],
                        loop_start_s=section["loop_start_s"], loop_end_s=section["loop_end_s"],
                        job_id=new_job_id,
                    )
                    copied_audio_sections += 1
                else:
                    projects.add_section(
                        email, copied["id"], name=section["name"],
                        start_s=section["start_s"], end_s=section["end_s"],
                        content=section["content"], speed=section["speed"],
                        loop_start_s=section["loop_start_s"], loop_end_s=section["loop_end_s"],
                        job_id=None,
                    )
                    skipped_audio_sections += 1
            return {
                **projects.get_project(email, copied["id"]),
                "copied_audio_sections": copied_audio_sections,
                "skipped_audio_sections": skipped_audio_sections,
            }
        except ProjectError as exc:
            raise HTTPException(422, str(exc)) from exc

    return router
