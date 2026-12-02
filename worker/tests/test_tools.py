import subprocess

import melodify
from melodify.tools import find_ffmpeg


def test_package_imports():
    assert melodify.__version__


def test_ffmpeg_runs():
    ffmpeg = find_ffmpeg()
    assert ffmpeg, "ffmpeg not found; install with: winget install Gyan.FFmpeg --scope user"
    out = subprocess.run([ffmpeg, "-version"], capture_output=True, text=True, check=True)
    assert out.stdout.startswith("ffmpeg version")
