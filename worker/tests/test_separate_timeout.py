import subprocess
import sys
import hashlib
import json
from pathlib import Path

import pytest

from melodify import separate


def test_separation_timeout_kills_child_and_cleans_partial_output(tmp_path, monkeypatch):
    src = tmp_path / "input.wav"
    src.write_bytes(b"audio")
    cache = tmp_path / "cache"
    actual_run = subprocess.run

    def stalled_process(args, **kwargs):
        work = Path(args[4])
        return actual_run([sys.executable, "-c", "import pathlib,sys,time; pathlib.Path(sys.argv[1]).write_text('partial'); time.sleep(30)",
                           str(work / "partial.wav")], **kwargs)

    monkeypatch.setattr(separate.subprocess, "run", stalled_process)
    with pytest.raises(TimeoutError):
        separate.isolate_with_timeout(src, cache, "htdemucs:other", None, 5, "cpu", 1)
    assert list(cache.iterdir()) == []


def test_completed_separation_publishes_only_final_wav_and_reuses_it(tmp_path, monkeypatch):
    src = tmp_path / "input.wav"
    src.write_bytes(b"audio")
    cache = tmp_path / "cache"
    calls = []

    def completed(args, **kwargs):
        calls.append(args)
        work = Path(args[4])
        name = f"{hashlib.sha256(b'audio').hexdigest()}_0.00_5.00_sep{hashlib.sha1(b'htdemucs:other').hexdigest()[:8]}.wav"
        (work / name).write_bytes(b"wav")
        (work / "partial.npz").write_bytes(b"internal")
        Path(args[-1]).write_text(json.dumps({"output": name, "info": {"device": "cpu"}}), encoding="utf-8")

    monkeypatch.setattr(separate.subprocess, "run", completed)
    wav, info = separate.isolate_with_timeout(src, cache, "htdemucs:other", None, 5, "cpu", 10)
    assert wav.read_bytes() == b"wav"
    assert info == {"device": "cpu"}
    assert list(cache.iterdir()) == [wav]
    assert separate.isolate_with_timeout(src, cache, "htdemucs:other", None, 5, "cpu", 10) == (wav, None)
    assert len(calls) == 1
