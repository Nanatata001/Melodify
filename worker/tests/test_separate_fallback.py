"""Demucs OOM fallback (mocked, no real model) and note_gate wiring for separated jobs."""

import dataclasses
import time
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

import melodify.server as server
from melodify import separate
from melodify.events import PitchContourEvent, TranscriptionResult
from melodify.pipeline import PipelineConfig
from test_isolation_e2e import _auth_headers, _consent_form, _setup_isolated_app, _write_deterministic_wav

torch = pytest.importorskip("torch")
pytest.importorskip("demucs")


class _FakeModel:
    sources = ["other", "guitar"]
    max_allowed_segment = 7.8


@pytest.fixture
def fake_run(monkeypatch):
    calls = []
    monkeypatch.setattr(separate, "_demucs_model", lambda name: _FakeModel())
    monkeypatch.setattr(separate, "_free_cuda", lambda: None)

    def install(behaviour):
        def run(model, mix, device, segment, split=True):
            calls.append((device, segment))
            return behaviour(len(calls), device, mix)
        monkeypatch.setattr(separate, "_run_demucs", run)
    return calls, install


def _ok(_n, _dev, mix):
    return torch.zeros((2, *mix.shape[1:]))


def _oom(msg=None):
    return torch.cuda.OutOfMemoryError(msg) if msg is None else RuntimeError(msg)


AUDIO = np.zeros((2, 4410), dtype=np.float32)


def test_oom_then_retry_with_smaller_segment(fake_run):
    calls, install = fake_run

    def behaviour(n, dev, mix):
        if n == 1:
            raise _oom()
        return _ok(n, dev, mix)

    install(behaviour)
    stems = separate.demucs_stems(AUDIO, "htdemucs_6s", "cuda")
    assert set(stems) == {"other", "guitar"}
    assert calls == [("cuda", 7.8), ("cuda", 3.9)]
    assert separate.last_run_info() == {"device": "cuda", "segment": 3.9, "retries": 1}


def test_runtime_error_out_of_memory_text_counts_as_oom(fake_run):
    calls, install = fake_run
    install(lambda n, d, m: (_ for _ in ()).throw(_oom("CUDA out of memory.")) if n == 1 else _ok(n, d, m))
    separate.demucs_stems(AUDIO, "htdemucs_6s", "cuda")
    assert len(calls) == 2


def test_oom_twice_falls_back_to_cpu(fake_run):
    calls, install = fake_run

    def behaviour(n, dev, mix):
        if dev == "cuda":
            raise _oom()
        return _ok(n, dev, mix)

    install(behaviour)
    separate.demucs_stems(AUDIO, "htdemucs_6s", "cuda")
    assert [c[0] for c in calls] == ["cuda", "cuda", "cpu"]
    assert separate.last_run_info()["device"] == "cpu"
    assert separate.last_run_info()["retries"] == 2


def test_non_oom_errors_propagate_without_retry(fake_run):
    calls, install = fake_run

    def behaviour(n, dev, mix):
        raise RuntimeError("shape mismatch")

    install(behaviour)
    with pytest.raises(RuntimeError, match="shape mismatch"):
        separate.demucs_stems(AUDIO, "htdemucs_6s", "cuda")
    assert len(calls) == 1


def test_cpu_oom_is_not_retried(fake_run):
    calls, install = fake_run
    install(lambda n, d, m: (_ for _ in ()).throw(_oom("out of memory")))
    with pytest.raises(RuntimeError):
        separate.demucs_stems(AUDIO, "htdemucs_6s", "cpu")
    assert len(calls) == 1


def test_auto_device_uses_cuda_only_when_available(fake_run, monkeypatch):
    calls, install = fake_run
    install(_ok)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    separate.demucs_stems(AUDIO, "htdemucs_6s", "auto")
    assert calls[-1][0] == "cpu"


@dataclasses.dataclass
class _GatedConfig(PipelineConfig):
    note_gate: bool = False


def _run_job(tmp_path, monkeypatch, separation, verdict, config_cls):
    app, _data_dir, _ = _setup_isolated_app(tmp_path, monkeypatch)
    seen = []

    def fake_transcribe(_wav, instrument, lai, tuning, cfg):
        seen.append(getattr(cfg, "note_gate", None))
        return TranscriptionResult(events=[PitchContourEvent(0, 200, 64)], instrument=instrument)

    monkeypatch.setattr(server, "transcribe", fake_transcribe)
    monkeypatch.setattr(server, "PipelineConfig", config_cls)
    monkeypatch.setattr(separate, "available", lambda: True)
    monkeypatch.setattr(separate, "isolate", lambda src, cache, method, **kw: _write_deterministic_wav(cache / "x.wav")
                        if (cache.mkdir(parents=True, exist_ok=True) or True) else None)
    def fake_isolate_with_timeout(src, cache, method, start, end, device, timeout):
        out = cache / "separated.wav"
        _write_deterministic_wav(out)
        return out, {"device": device}

    monkeypatch.setattr(separate, "isolate_with_timeout", fake_isolate_with_timeout)
    import melodify.mixcheck as mixcheck
    monkeypatch.setattr(mixcheck, "check_mix", lambda *a, **k: SimpleNamespace(
        verdict=verdict, confidence=0.9, reasons=[], ms=1.0))
    data = {**_consent_form(store_audio=False), "start": "0", "end": "1", "instrument": "guitar",
            "lai": "auto", "tuning": "standard", "separation": separation}
    audio = _write_deterministic_wav(tmp_path / "audio.wav")
    headers = _auth_headers("alice")
    with TestClient(app) as client:
        qid = client.post("/api/queue/jobs", headers=headers, data=data,
                          files={"file": ("audio.wav", audio, "audio/wav")}).json()["queue_id"]
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            resp = client.get(f"/api/queue/jobs/{qid}", headers=headers).json()
            if resp["status"] in ("done", "error"):
                break
            time.sleep(0.02)
    assert resp["status"] == "done", resp
    return seen


def test_note_gate_only_when_mixed(tmp_path, monkeypatch):
    assert _run_job(tmp_path / "a", monkeypatch, "auto", "mixed", _GatedConfig) == [True]


def test_note_gate_off_for_clean_audio(tmp_path, monkeypatch):
    assert _run_job(tmp_path / "b", monkeypatch, "auto", "clean", _GatedConfig) == [False]


def test_note_gate_on_when_user_requests_separation(tmp_path, monkeypatch):
    assert _run_job(tmp_path / "c", monkeypatch, separate.DEFAULT_SEPARATOR, "clean", _GatedConfig) == [True]


def test_note_gate_skipped_if_pipeline_has_no_field(tmp_path, monkeypatch):
    @dataclasses.dataclass
    class Plain:
        check_phin_lai: bool = False
        capo: int = 0
    assert _run_job(tmp_path / "d", monkeypatch, "auto", "mixed", Plain) == [None]
