"""The same portable feature/score cases are run in the web TypeScript tests."""
import json
from pathlib import Path

import numpy as np

from melodify.legato_model import features, predict, validate_model
from melodify.legato import band_energy, hfc_hit


def test_shared_portable_fixture():
    path = Path(__file__).resolve().parents[2] / "eval" / "fixtures" / "legato_portable.json"
    fixture = json.loads(path.read_text(encoding="utf-8"))
    sr = fixture["sample_rate"]
    i = np.arange(fixture["length"])
    audio = (.3 * np.sin(2 * np.pi * 440 * i / sr) + np.where(i >= 1024, .1 * np.sin(2 * np.pi * 3500 * i / sr), 0)).astype(np.float32)
    validate_model(fixture["model"])
    band = band_energy(audio, sr)
    np.testing.assert_allclose(band, fixture["hfc"]["band"], atol=1e-8)
    times = np.arange(9) * 256 / sr
    assert [hfc_hit(band, times, i, sr, 3, 1.7) for i in range(9)] == fixture["hfc"]["hits"]
    for case in fixture["cases"]:
        got = features(audio, sr, case["center"] / sr, 60, 62, .25, .25, .8, .7)
        np.testing.assert_allclose(got, case["features"], rtol=1e-9, atol=1e-9)
        np.testing.assert_allclose(predict(fixture["model"], got), case["probability"], atol=1e-12)
