import subprocess

import pytest

from melodify import audio


def test_decode_timeout_removes_partial_wav(tmp_path, monkeypatch):
    src = tmp_path / "input.mp3"
    src.write_bytes(b"input")
    cache = tmp_path / "cache"
    monkeypatch.setattr(audio, "find_ffmpeg", lambda: "ffmpeg")

    def timed_out(cmd, **kwargs):
        assert kwargs["timeout"] == audio.FFMPEG_TIMEOUT_S
        from pathlib import Path
        Path(cmd[-1]).write_bytes(b"partial")
        raise subprocess.TimeoutExpired(cmd, kwargs["timeout"])

    monkeypatch.setattr(audio.subprocess, "run", timed_out)
    with pytest.raises(subprocess.TimeoutExpired):
        audio.to_wav(src, cache)
    assert not list(cache.iterdir())
