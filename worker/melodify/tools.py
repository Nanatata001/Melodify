"""Locate external tools the worker depends on."""

import os
import shutil
from pathlib import Path


def find_ffmpeg() -> str | None:
    """Return the ffmpeg executable path, or None if not installed.

    Checks PATH first, then the winget per-user install folder, because a shell
    started before `winget install` does not see the updated PATH.
    """
    found = shutil.which("ffmpeg")
    if found:
        return found
    packages = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
    for exe in packages.glob("Gyan.FFmpeg*/*/bin/ffmpeg.exe"):
        return str(exe)
    return None
