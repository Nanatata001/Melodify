import numpy as np

from melodify.events import TranscriptionResult
from melodify.pipeline import estimate_timing


def test_detects_accelerating_click_grid():
    sr = 22050
    signal = np.zeros(sr * 20, dtype=np.float32)
    clicks = list(np.arange(0.5, 10, 0.6)) + list(np.arange(10, 19.9, 0.4))
    for when in clicks:
        start = int(when * sr)
        signal[start:start + 100] = np.hanning(200)[:100]
    bpm, anchors = estimate_timing(signal, sr)
    assert bpm is not None and len(anchors) > 20
    gaps = np.diff(anchors)
    assert 540 < np.median(gaps[2:12]) < 650
    assert 360 < np.median(gaps[-12:]) < 450


def test_beat_map_and_timing_warnings_round_trip():
    result = TranscriptionResult([], beat_times_ms=[0, 600, 1200, 1600], timing_warnings=["meter_unverified"])
    assert TranscriptionResult.from_json(result.to_json()).beat_times_ms == [0, 600, 1200, 1600]
    assert "beat_times_ms" not in TranscriptionResult([]).to_json()
