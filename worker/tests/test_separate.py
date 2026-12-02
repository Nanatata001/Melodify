import numpy as np
import pytest
import soundfile as sf

from melodify import separate as S
from melodify.synth import render, write_wav


def _phin_with_clicks(tmp_path):
    notes = [(0.2 + 0.4 * i, m) for i, m in enumerate([69, 72, 74, 76, 79, 76, 74, 72])]
    y = render(notes, 3.6)
    rng = np.random.default_rng(0)
    for t in np.arange(0.1, 3.5, 0.25):  # broadband hits like a hi-hat
        i = int(t * 22050)
        y[i : i + 600] += rng.normal(0, 0.5, 600) * np.exp(-np.arange(600) / 120)
    path = tmp_path / "mix.wav"
    write_wav(path, y)
    return path


def test_unknown_method_rejected(tmp_path):
    with pytest.raises(ValueError):
        S.isolate(_phin_with_clicks(tmp_path), tmp_path / "c", "nope")


def test_none_is_plain_decode(tmp_path):
    out = S.isolate(_phin_with_clicks(tmp_path), tmp_path / "c", "none")
    y, sr = sf.read(out)
    assert sr == 22050 and y.ndim == 1 and abs(len(y) / sr - 3.6) < 0.05


@pytest.mark.skipif(not S.available(), reason="demucs not installed")
def test_demucs_default_keeps_length_and_caches(tmp_path):
    src = _phin_with_clicks(tmp_path)
    out = S.isolate(src, tmp_path / "c", S.DEFAULT_SEPARATOR)
    y, sr = sf.read(out)
    assert sr == 22050 and y.ndim == 1 and abs(len(y) / sr - 3.6) < 0.05
    assert np.max(np.abs(y)) > 0.01  # the tone survives
    assert S.isolate(src, tmp_path / "c", S.DEFAULT_SEPARATOR) == out  # cached
    with pytest.raises(ValueError, match="no stem"):
        S.isolate(src, tmp_path / "c", "htdemucs_6s:singing")
