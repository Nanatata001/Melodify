"""Server settings from environment variables, optionally loaded from ``worker/.env`` (never committed).

See ``worker/.env.example`` for every setting.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


def load_env_file(path: Path = ENV_FILE) -> None:
    """Minimal .env reader: KEY=VALUE lines, # comments, optional quotes. Real env vars win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        os.environ.setdefault(key, value)


def _emails(raw: str) -> frozenset[str]:
    return frozenset(e.strip().lower() for e in raw.replace(";", ",").split(",") if e.strip())


def _flag(raw: str | None) -> bool:
    return (raw or "").strip().lower() in ("1", "true", "yes", "on")


def _int(raw: str | None, default: int, minimum: int = 0) -> int:
    text = (raw or "").strip()
    return max(minimum, int(text) if text else default)


def _float(raw: str | None, default: float, minimum: float = 0.0) -> float:
    text = (raw or "").strip()
    return max(minimum, float(text) if text else default)


def _memory_limit_mb() -> float | None:
    """The container's memory limit; None when there is none (a normal computer)."""
    for name in ("memory.max", "memory/memory.limit_in_bytes"):  # cgroup v2, v1
        try:
            limit = int(Path("/sys/fs/cgroup", name).read_text()) / 2**20
        except (OSError, ValueError):  # missing, or "max"
            continue
        if limit < 2**20:  # v1 writes a huge number for "no limit"
            return limit
    return 512.0 if os.environ.get("RENDER") else None  # smallest Render plan when its limit is not readable


def safe_segment_s(memory_mb: float | None) -> float:
    """Longest audio this much memory can transcribe, in 30 s steps up to 10 min.

    Measured peaks (API included): 60 s 329 MB, 120 s 406 MB, 150 s 439 MB. 15% is kept free.
    """
    if memory_mb is None:
        return 600.0
    return min(600.0, max(30.0, (memory_mb * 0.85 - 260) / 1.3 // 30 * 30))


@dataclass(frozen=True)
class Settings:
    priority_emails: frozenset[str] = field(default_factory=frozenset)  # always first in the queue
    demo_only: bool = False  # only priority_emails may submit jobs (during a demo)
    allowed_domain: str = "msu.ac.th"  # Google sign-in: only this Workspace domain
    google_client_id: str = ""  # Required audience for verified Google ID tokens; empty fails closed
    workers: int = 1  # jobs processed at the same time (GPU memory decides; 1 is safe on 4 GB)
    device: str = "auto"  # auto | cuda | cpu for separation
    keep_audio_days: int = 180  # audio kept only for jobs whose user consented
    cors_origins: tuple[str, ...] = ()  # empty means same-origin only
    enable_sync_api: bool = False  # legacy endpoint bypasses queue; leave disabled for pilot
    phin_lai_suggestions: bool = False  # enable after evaluating on independent recordings
    max_upload_mb: int = 120  # max audio upload size in MB (min 1); 10 min of 48 kHz stereo WAV is ~115 MB
    max_segment_s: float = 600.0  # max transcription segment length in seconds (min 1.0); lowered to what the memory limit can hold
    max_active_per_user: int = 3  # max queued+running jobs per user (0 = unlimited)
    rate_limit_per_min: int = 12  # max queue submissions per user per 60s (0 = unlimited)
    job_timeout_s: float = 180.0  # max runtime per 30 s of audio in a queued job, in seconds (0 = unlimited)
    hmac_secret: str = ""  # optional HMAC key for corrections.jsonl; blank persists a random key in <data>/.hmac_key
    edge_secret: str = ""  # when set, /api answers only requests the Cloudflare Worker marked with the same value
    state_secret: str = ""  # when set, account, project and community data is kept in Cloudflare D1 (state_sync.py)
    state_url: str = "https://melodify.nanatata646.workers.dev"  # the Cloudflare Worker that holds it
    youtube_import_enabled: bool = False  # experimental YouTube import (requires yt-dlp; may hit bot checks)
    # Development only: accept "Bearer dev-login" as this email, but only from loopback/private-network
    # clients. Lets the app be tested at home before a Google OAuth client exists. Leave empty in production.
    dev_login_email: str = ""

    def priority_of(self, email: str | None) -> int:
        """0 = front of the queue, 1 = everyone else."""
        return 0 if email and email.lower() in self.priority_emails else 1

    def may_submit(self, email: str | None) -> bool:
        return not self.demo_only or (email is not None and email.lower() in self.priority_emails)


def settings() -> Settings:
    load_env_file()
    e = os.environ
    return Settings(
        priority_emails=_emails(e.get("MELODIFY_PRIORITY_EMAILS", "")),
        demo_only=_flag(e.get("MELODIFY_DEMO_ONLY")),
        allowed_domain=e.get("MELODIFY_ALLOWED_DOMAIN", "msu.ac.th").strip().lower(),
        google_client_id=e.get("MELODIFY_GOOGLE_CLIENT_ID", "").strip(),
        workers=_int(e.get("MELODIFY_WORKERS"), 1, 1),
        device=e.get("MELODIFY_DEVICE", "auto").strip().lower() or "auto",
        keep_audio_days=_int(e.get("MELODIFY_KEEP_AUDIO_DAYS"), 180, 0),
        cors_origins=tuple(origin.strip().rstrip("/") for origin in e.get("MELODIFY_CORS_ORIGINS", "").split(",") if origin.strip()),
        enable_sync_api=_flag(e.get("MELODIFY_ENABLE_SYNC_API")),
        phin_lai_suggestions=_flag(e.get("MELODIFY_PHIN_LAI_SUGGESTIONS")),
        max_upload_mb=_int(e.get("MELODIFY_MAX_UPLOAD_MB"), 120, 1),
        max_segment_s=min(_float(e.get("MELODIFY_MAX_SEGMENT_S"), 600.0, 1.0), safe_segment_s(_memory_limit_mb())),
        max_active_per_user=_int(e.get("MELODIFY_MAX_ACTIVE_PER_USER"), 3, 0),
        rate_limit_per_min=_int(e.get("MELODIFY_RATE_LIMIT_PER_MIN"), 12, 0),
        job_timeout_s=_float(e.get("MELODIFY_JOB_TIMEOUT_S"), 600.0 if e.get("RENDER") else 180.0, 0.0),
        hmac_secret=e.get("MELODIFY_HMAC_SECRET", "").strip(),
        edge_secret=e.get("MELODIFY_EDGE_SECRET", "").strip(),
        state_secret=e.get("MELODIFY_STATE_SECRET", "").strip(),
        state_url=e.get("MELODIFY_STATE_URL", "").strip() or Settings.state_url,
        youtube_import_enabled=_flag(e.get("MELODIFY_YOUTUBE_IMPORT_ENABLED")),
        dev_login_email=e.get("MELODIFY_DEV_LOGIN_EMAIL", "").strip().lower(),
    )


def resolve_device(pref: str) -> str:
    """'cuda' when asked for (or auto) and torch sees an NVIDIA GPU, else 'cpu'."""
    if pref == "cpu":
        return "cpu"
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda"
    except ImportError:
        pass
    if pref == "cuda":
        raise RuntimeError("MELODIFY_DEVICE=cuda but torch has no CUDA (install the CUDA build; see docs/SETUP.md)")
    return "cpu"
