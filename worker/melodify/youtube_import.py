"""Experimental audio preview & download from YouTube, Facebook, TikTok, Instagram and X via yt-dlp + ffmpeg."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from .tools import find_ffmpeg

ALLOWED_YOUTUBE_HOSTS = frozenset(
    {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtu.be",
        "www.youtu.be",
    }
)
# Other platforms yt-dlp handles; a link only needs to point at a post (non-empty path).
ALLOWED_PLATFORM_HOSTS = frozenset(
    {
        "facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.watch", "www.fb.watch",
        "tiktok.com", "www.tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com",
        "instagram.com", "www.instagram.com",
        "x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com",
    }
)

_BOT_CHECK_PHRASES = (
    "sign in to confirm you're not a bot",
    "sign in to confirm you are not a bot",
    "confirm you're not a bot",
    "confirm you are not a bot",
    "http error 429",
    "too many requests",
    "captcha",
)
_BOT_WORD_RE = re.compile(r"\bbot\b")


class YoutubeImportError(RuntimeError):
    """Base error for YouTube import operations."""


class YoutubeInvalidUrlError(YoutubeImportError):
    """Raised when the provided URL is not a valid YouTube video URL."""


class YtdlpUnavailableError(YoutubeImportError):
    """Raised when the yt-dlp binary is not installed or not on PATH."""


class YoutubeBotCheckError(YoutubeImportError):
    """Raised when YouTube blocks yt-dlp with a bot-check, sign-in, captcha, or 429 error."""


class YoutubeDownloadError(YoutubeImportError):
    """Raised when yt-dlp or ffmpeg fails for other reasons."""


def validate_youtube_url(url: str) -> str:
    """Validate and normalize a YouTube URL; raise YoutubeInvalidUrlError if unsafe or unsupported."""
    if not isinstance(url, str):
        raise YoutubeInvalidUrlError("URL ไม่ถูกต้อง")
    raw = url.strip()
    if not raw or any(ch.isspace() or ord(ch) < 32 for ch in raw) or raw.startswith("-"):
        raise YoutubeInvalidUrlError("URL ไม่ถูกต้อง")
    parsed = urlparse(raw)
    if parsed.scheme.lower() not in ("http", "https"):
        raise YoutubeInvalidUrlError("รองรับเฉพาะลิงก์ http หรือ https")
    host = (parsed.hostname or "").lower()
    if host in ALLOWED_PLATFORM_HOSTS:
        if not (parsed.path or "").strip("/"):
            raise YoutubeInvalidUrlError("ลิงก์ต้องชี้ไปที่โพสต์หรือวิดีโอ")
        return raw
    if host not in ALLOWED_YOUTUBE_HOSTS:
        raise YoutubeInvalidUrlError("รองรับลิงก์จาก YouTube, Facebook, TikTok, Instagram และ X")

    path = parsed.path or ""
    if host in ("youtu.be", "www.youtu.be"):
        video_id = path.strip("/").split("/")[0]
        if not video_id:
            raise YoutubeInvalidUrlError("ไม่พบรหัสวิดีโอในลิงก์ youtu.be")
    else:
        qs = parse_qs(parsed.query)
        has_v = bool(qs.get("v", [""])[0].strip())
        has_path_id = any(
            path.startswith(prefix) and len(path[len(prefix) :].strip("/")) > 0
            for prefix in ("/shorts/", "/live/", "/embed/", "/v/")
        )
        if not (has_v or has_path_id):
            raise YoutubeInvalidUrlError("ลิงก์ YouTube ต้องระบุวิดีโอ")
    return raw


def _find_ytdlp() -> str:
    # The venv Scripts dir is not on PATH when the worker runs without activating it.
    exe = shutil.which("yt-dlp") or shutil.which("yt-dlp", path=str(Path(sys.executable).parent))
    if not exe:
        raise YtdlpUnavailableError("ไม่พบ yt-dlp บนเซิร์ฟเวอร์")
    return exe


def _is_bot_check_error(stderr: str) -> bool:
    text = (stderr or "").lower()
    if any(phrase in text for phrase in _BOT_CHECK_PHRASES):
        return True
    return _BOT_WORD_RE.search(text) is not None


def _raise_for_ytdlp_failure(stderr: str, action: str) -> None:
    if _is_bot_check_error(stderr):
        raise YoutubeBotCheckError(
            "แพลตฟอร์มขอให้ยืนยันตัวตน (bot check / rate limit) ไม่สามารถดึงเสียงจากลิงก์นี้ได้ในขณะนี้"
        )
    text = (stderr or "").lower()
    if "ip address is blocked" in text or "not available in your country" in text or "geo restrict" in text:
        raise YoutubeDownloadError("แพลตฟอร์มบล็อกโพสต์นี้จากเซิร์ฟเวอร์ (เช่น จำกัดประเทศ) ลองโพสต์อื่นหรือดาวน์โหลดไฟล์มาอัปโหลดแทน")
    if "cookies" in text or "log in" in text or "login" in text or "no video could be found" in text:
        raise YoutubeDownloadError("โพสต์นี้ต้องล็อกอินหรือไม่มีวิดีโอ จึงดึงเสียงไม่ได้ ลองดาวน์โหลดไฟล์มาอัปโหลดแทน")
    detail = (stderr or "").strip().splitlines()[-1] if (stderr or "").strip() else action
    raise YoutubeDownloadError(f"{action}: {detail}")


def preview_youtube(url: str) -> dict[str, Any]:
    """Fetch metadata for a YouTube video without downloading the media."""
    clean_url = validate_youtube_url(url)
    ytdlp = _find_ytdlp()
    cmd = [
        ytdlp,
        "--no-playlist",
        "--skip-download",
        "--dump-single-json",
        "--no-warnings",
        "--socket-timeout",
        "15",
        "--retries",
        "2",
        "--",
        clean_url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=30)
    if proc.returncode != 0:
        _raise_for_ytdlp_failure(proc.stderr, "ไม่สามารถอ่านข้อมูลวิดีโอจากลิงก์นี้ได้")
    try:
        info = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise YoutubeDownloadError("ข้อมูลที่ได้รับจาก yt-dlp ไม่ถูกต้อง") from exc
    return {
        "title": info.get("title") or "YouTube Audio",
        "duration_sec": float(info["duration"]) if info.get("duration") is not None else None,
        "thumbnail_url": info.get("thumbnail"),
        "audio_url": info.get("url"),
    }


def _trim_audio_with_ffmpeg(
    src_path: Path,
    dst_path: Path,
    start_sec: float | None,
    end_sec: float | None,
) -> Path:
    ffmpeg = find_ffmpeg() or shutil.which("ffmpeg")
    if not ffmpeg:
        raise YoutubeDownloadError("ไม่พบ ffmpeg สำหรับตัดช่วงเสียง")
    cmd = [ffmpeg, "-y", "-i", str(src_path)]
    if start_sec is not None and start_sec > 0:
        cmd.extend(["-ss", f"{start_sec:.3f}"])
    if end_sec is not None:
        if start_sec is not None and start_sec > 0:
            duration = end_sec - start_sec
            if duration <= 0:
                raise YoutubeDownloadError("end_sec ต้องมากกว่า start_sec")
            cmd.extend(["-t", f"{duration:.3f}"])
        else:
            cmd.extend(["-to", f"{end_sec:.3f}"])
    cmd.extend(["-vn", "-acodec", "pcm_s16le", str(dst_path)])
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=120)
    if proc.returncode != 0 or not dst_path.exists():
        detail = (proc.stderr or "").strip().splitlines()[-1] if (proc.stderr or "").strip() else "ffmpeg error"
        raise YoutubeDownloadError(f"ตัดช่วงเสียงไม่สำเร็จ: {detail}")
    return dst_path


def download_youtube_audio(
    url: str,
    out_dir: Path,
    start_sec: float | None = None,
    end_sec: float | None = None,
) -> Path:
    """Download best audio from YouTube into out_dir, optionally trimming [start_sec, end_sec] with ffmpeg."""
    clean_url = validate_youtube_url(url)
    if start_sec is not None and start_sec < 0:
        raise YoutubeDownloadError("start_sec ต้องไม่ติดลบ")
    if end_sec is not None and start_sec is not None and end_sec <= start_sec:
        raise YoutubeDownloadError("end_sec ต้องมากกว่า start_sec")
    ytdlp = _find_ytdlp()
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = f"yt-{uuid.uuid4().hex}"
    out_template = str(out_dir / f"{stem}.%(ext)s")
    cmd = [
        ytdlp,
        "--no-playlist",
        "--extract-audio",
        "--format",
        "bestaudio",
        "--concurrent-fragments",
        "4",
        "--socket-timeout",
        "15",
        "--retries",
        "2",
        "--no-warnings",
        "--print",
        "after_move:filepath",
        "-o",
        out_template,
        "--",
        clean_url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=180)
    if proc.returncode != 0:
        _raise_for_ytdlp_failure(proc.stderr, "ดาวน์โหลดเสียงจากลิงก์นี้ไม่สำเร็จ")

    downloaded: Path | None = None
    for line in reversed((proc.stdout or "").splitlines()):
        candidate = Path(line.strip())
        if line.strip() and candidate.exists():
            downloaded = candidate
            break
    if downloaded is None:
        matches = sorted(out_dir.glob(f"{stem}.*"))
        if matches:
            downloaded = matches[0]
    if downloaded is None or not downloaded.exists():
        raise YoutubeDownloadError("ไม่พบไฟล์เสียงที่ดาวน์โหลดมา")

    if start_sec is not None or end_sec is not None:
        trimmed = out_dir / f"{stem}-trimmed.wav"
        try:
            _trim_audio_with_ffmpeg(downloaded, trimmed, start_sec, end_sec)
        finally:
            if downloaded != trimmed:
                downloaded.unlink(missing_ok=True)
        return trimmed
    return downloaded
