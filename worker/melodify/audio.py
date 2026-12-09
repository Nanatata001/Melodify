"""Audio decoding through ffmpeg, cached by content hash."""

from __future__ import annotations

import hashlib
import subprocess
from pathlib import Path

from .tools import find_ffmpeg

SAMPLE_RATE = 22050
FFMPEG_TIMEOUT_S = 300


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def to_wav(src: Path, cache_dir: Path, start_s: float | None = None, end_s: float | None = None) -> Path:
    """Decode any audio/video file to mono 22.05 kHz 16-bit WAV (no filtering;
    normalization is a P2 pipeline step so it can be measured on/off).

    The result is cached as <cache_dir>/<sha256>[_start_end].wav.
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
    cmd += ["-i", str(src), "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le"]
    tmp = dst.with_suffix(".tmp.wav")
    try:
        subprocess.run([*cmd, str(tmp)], check=True, capture_output=True, timeout=FFMPEG_TIMEOUT_S)
        tmp.replace(dst)
    finally:
        tmp.unlink(missing_ok=True)
    return dst
