"""Baseline: raw basic-pitch output with default settings and no phin knowledge.

This is the "how wrong are we today" number. P2 must beat it on the dev set.
"""

from __future__ import annotations

import logging
import time
from functools import lru_cache
from pathlib import Path

from ..events import PitchContourEvent, TranscriptionResult


@lru_cache(maxsize=1)
def _model():
    from ..pipeline import quiet_tf_logs

    quiet_tf_logs()
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import Model

    return Model(ICASSP_2022_MODEL_PATH)


def transcribe(wav: Path, hints: dict) -> TranscriptionResult:
    from basic_pitch.inference import predict

    t0 = time.perf_counter()
    model = _model()
    t1 = time.perf_counter()
    _, _, note_events = predict(str(wav), model)
    t2 = time.perf_counter()
    events = [
        PitchContourEvent(
            start_ms=round(start * 1000),
            end_ms=round(end * 1000),
            midi_pitch=int(pitch),
            confidence=round(float(amp), 3),
        )
        for start, end, pitch, amp, _bends in note_events
    ]
    events.sort(key=lambda e: (e.start_ms, e.midi_pitch))
    return TranscriptionResult(
        events=events,
        instrument=hints.get("instrument", "phin"),
        timings_ms={"load_model": (t1 - t0) * 1000, "predict": (t2 - t1) * 1000},
    )
