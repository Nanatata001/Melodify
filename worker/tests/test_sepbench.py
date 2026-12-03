"""Benchmark results must describe actual inference, not an earlier cached run."""

import csv
from types import SimpleNamespace

from melodify import sepbench


def test_benchmark_uses_fresh_separation_cache_and_reports_device(monkeypatch, tmp_path):
    clips = tmp_path / "clips"
    clips.mkdir()
    (clips / "clip.wav").touch()
    clip = SimpleNamespace(audio_name="clip.wav", instrument="phin", meta={})
    monkeypatch.setattr(sepbench, "load_eval_set", lambda _: ([(clip, None)], None))
    monkeypatch.setattr(sepbench, "load_stems", lambda *_: {})
    monkeypatch.setattr(sepbench.S, "available", lambda: True)
    monkeypatch.setattr(sepbench.S, "last_run_info", lambda: {"device": "cuda"})
    seen = []

    def isolate(audio, cache, method, device):
        # Preexisting shared separation results must never enter this run.
        assert not cache.exists()
        seen.append(cache)
        return audio

    monkeypatch.setattr(sepbench.S, "isolate", isolate)
    monkeypatch.setattr(sepbench.sf, "info", lambda _: SimpleNamespace(duration=1.0))
    monkeypatch.setattr(sepbench, "transcribe", lambda *a: None)
    monkeypatch.setattr(sepbench, "score_clip", lambda *a: None)
    monkeypatch.setattr(sepbench, "aggregate", lambda _: SimpleNamespace(f1=1.0, precision=1.0, recall=1.0, octave_rate=0.0))

    assert sepbench.main(["--eval-dir", str(tmp_path), "--interference", "unused", "--conditions", "solo",
                          "--methods", "htdemucs:other,none", "--device", "cuda"]) == 0
    assert len(set(seen)) == 2
    with next((tmp_path / "reports").glob("*.csv")).open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    assert [row["device"] for row in rows] == ["cuda", "none"]
    assert rows[1]["vram_peak_mb"] == "0"
