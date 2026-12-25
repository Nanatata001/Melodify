"""Audio decoding through ffmpeg, cached by content hash."""

from __future__ import annotations

import hashlib
import subprocess
from pathlib import Path

from .tools import find_ffmpeg

SAMPLE_RATE = 22050
FFMPEG_TIMEOUT_S = 300
# Goes before every -i on user media: self-contained local audio/video files only.
SAFE_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", "wav,mp3,flac,ogg,aac,mov,matroska,avi,aiff,caf,mpegts"]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run_ffmpeg(cmd: list[str]) -> bytes:
    """Run ffmpeg and return stdout; a timeout raises CalledProcessError, like unreadable media."""
    try:
        return subprocess.run(cmd, check=True, capture_output=True, timeout=FFMPEG_TIMEOUT_S).stdout
    except subprocess.TimeoutExpired as exc:
        raise subprocess.CalledProcessError(-1, cmd[0], stderr=b"timed out") from exc


def check_media(src: Path) -> None:
    """Raise CalledProcessError unless ffmpeg can open src as audio or video."""
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found")
    run_ffmpeg([ffmpeg, "-hide_banner", "-loglevel", "error", *SAFE_INPUT, "-i", str(src),
                "-t", "1", "-c", "copy", "-f", "null", "-"])


def to_wav(src: Path, cache_dir: Path, start_s: float | None = None, end_s: float | None = None,
           max_s: float | None = None) -> Path:
    """Decode any audio/video file to mono 22.05 kHz 16-bit WAV (no filtering;
    normalization is a P2 pipeline step so it can be measured on/off).

    The result is cached as <cache_dir>/<sha256>[_start_end].wav.
    With max_s and no end_s, decoding stops 1 s past max_s: the caller must reject and delete a longer result.
    """
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found (winget install Gyan.FFmpeg --scope user)")
    cache_dir.mkdir(parents=True, exist_ok=True)
    suffix = f"_{start_s or 0:.2f}_{end_s:.2f}" if end_s is not None else ""
    dst = cache_dir / f"{sha256_file(src)}{suffix}.wav"
    if dst.exists():
        return dst
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y"]
    if start_s:
        cmd += ["-ss", str(start_s)]
    if end_s is not None:
        cmd += ["-to", str(end_s)]
    cmd += [*SAFE_INPUT, "-i", str(src)]
    if end_s is None and max_s is not None:
        cmd += ["-t", str(max_s + 1)]
    cmd += ["-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le"]
    tmp = dst.with_suffix(".tmp.wav")
    try:
        run_ffmpeg([*cmd, str(tmp)])
        tmp.replace(dst)
    finally:
        tmp.unlink(missing_ok=True)
    return dst
