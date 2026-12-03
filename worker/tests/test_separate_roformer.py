"""roformer_guitar backend: selection, OOM fallback and the missing-package path (mocked, no model needed)."""

import builtins

import numpy as np
import pytest

from melodify import separate

torch = pytest.importorskip("torch")

AUDIO = np.ones((2, 4410), dtype=np.float32) * 0.1


class _FakeSeparator:
    def __init__(self, fail_first: int = 0, stems=None):
        self.calls = 0
        self.fail_first = fail_first
        self.stems = stems

    def _separate_file(self, samples_major, return_numpy=False):
        self.calls += 1
        assert return_numpy and samples_major.shape == (AUDIO.shape[1], 2)
        if self.calls <= self.fail_first:
            raise torch.cuda.OutOfMemoryError("CUDA out of memory.")
        return self.stems if self.stems is not None else {"Guitar": samples_major * 0.5, "Other": samples_major * 0.5}


@pytest.fixture
def fake_roformer(monkeypatch):
    built = []

    def install(sep):
        def factory(device, dim_t):
            built.append((device, dim_t))
            return sep
        monkeypatch.setattr(separate, "_roformer_separator", factory)
        factory.cache_clear = lambda: None  # type: ignore[attr-defined]
    monkeypatch.setattr(separate, "_free_cuda", lambda: None)
    return built, install


def test_default_backend_is_htdemucs(monkeypatch):
    monkeypatch.setattr(separate, "roformer_stems", lambda *a, **k: pytest.fail("roformer must be opt-in"))
    monkeypatch.setattr(separate, "_demucs_model", lambda name: (_ for _ in ()).throw(KeyError(name)))
    with pytest.raises(KeyError):
        separate.demucs_stems(AUDIO, "htdemucs_6s", "cpu")


def test_unknown_backend_rejected():
    with pytest.raises(ValueError, match="unknown separator"):
        separate.demucs_stems(AUDIO, "x", "cpu", separator="nope")


def test_roformer_selected_and_returns_demucs_shape(fake_roformer):
    built, install = fake_roformer
    install(_FakeSeparator())
    stems = separate.demucs_stems(AUDIO, "ignored", "cuda", separator="roformer_guitar")
    assert set(stems) == {"guitar", "other"}
    assert all(v.shape == AUDIO.shape and v.dtype == np.float32 for v in stems.values())
    assert built == [("cuda", 1101)]
    info = separate.last_run_info()
    assert info["device"] == "cuda" and info["retries"] == 0 and info["separator"] == "roformer_guitar"


def test_roformer_oom_halves_segment_then_cpu(fake_roformer):
    built, install = fake_roformer
    install(_FakeSeparator(fail_first=2))
    separate.roformer_stems(AUDIO, "cuda")
    assert built == [("cuda", 1101), ("cuda", 550), ("cpu", 1101)]
    assert separate.last_run_info()["device"] == "cpu"
    assert separate.last_run_info()["retries"] == 2


def test_roformer_non_oom_error_propagates(fake_roformer):
    built, install = fake_roformer

    class Boom(_FakeSeparator):
        def _separate_file(self, *a, **k):
            raise RuntimeError("bad shape")

    install(Boom())
    with pytest.raises(RuntimeError, match="bad shape"):
        separate.roformer_stems(AUDIO, "cuda")
    assert len(built) == 1


def test_roformer_missing_other_stem_is_derived(fake_roformer):
    _, install = fake_roformer
    install(_FakeSeparator(stems={"Guitar": np.full((AUDIO.shape[1], 2), 0.04, dtype=np.float32)}))
    stems = separate.roformer_stems(AUDIO, "cpu")
    assert np.allclose(stems["other"], 0.06, atol=1e-6)


def test_roformer_without_guitar_stem_fails_loudly(fake_roformer):
    _, install = fake_roformer
    install(_FakeSeparator(stems={"Vocals": np.zeros((AUDIO.shape[1], 2), dtype=np.float32)}))
    with pytest.raises(RuntimeError, match="expected 'guitar'"):
        separate.roformer_stems(AUDIO, "cpu")


def test_missing_audio_separator_gives_install_hint(monkeypatch):
    separate._roformer_separator.cache_clear()
    real_import = builtins.__import__

    def fake_import(name, *a, **k):
        if name.startswith("audio_separator"):
            raise ImportError("no audio_separator")
        return real_import(name, *a, **k)

    monkeypatch.setattr(builtins, "__import__", fake_import)
    assert separate.roformer_available() is False
    with pytest.raises(RuntimeError, match="needs audio-separator"):
        separate.roformer_stems(AUDIO, "cpu")


def test_isolate_dispatches_roformer_method(monkeypatch, tmp_path):
    src = tmp_path / "a.wav"
    import soundfile as sf
    sf.write(src, np.zeros(4410, dtype=np.float32), separate.SAMPLE_RATE)
    seen = {}

    def fake_stems(audio, model_name, device, separator="htdemucs"):
        seen.update(model=model_name, separator=separator)
        return {"guitar": audio, "other": audio * 0}

    monkeypatch.setattr(separate, "demucs_stems", fake_stems)
    monkeypatch.setattr(separate, "_decode_stereo", lambda *a: AUDIO.copy())
    monkeypatch.setattr(separate, "_to_mono22", lambda x: x.mean(0))
    out = separate.isolate(src, tmp_path / "cache", separate.ROFORMER_METHOD, device="cpu")
    assert out.exists() and seen == {"model": "roformer_guitar", "separator": "roformer_guitar"}
