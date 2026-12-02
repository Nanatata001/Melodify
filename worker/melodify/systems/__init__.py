"""Transcription systems that eval/run.py can score.

A system is `transcribe(wav: Path, hints: dict) -> TranscriptionResult`.
`hints` holds only what a user would pick in the UI (instrument, lai, tuning),
never anything from the answer key.
"""

from __future__ import annotations

import importlib
from collections.abc import Callable
from pathlib import Path

from ..events import TranscriptionResult

System = Callable[[Path, dict], TranscriptionResult]

SYSTEMS = {
    "baseline": "melodify.systems.baseline",  # raw basic-pitch, no filtering (P1 baseline)
    "melodify": "melodify.systems.melodify",  # P2 pipeline with phin/guitar knowledge
    "web": "melodify.systems.web",  # same pipeline in TypeScript (on-device / phone), run in Node
}

UI_HINT_KEYS = ("instrument", "lai", "tuning")


def get_system(name: str) -> System:
    if name not in SYSTEMS:
        raise KeyError(f"unknown system {name!r}; choose from {sorted(SYSTEMS)}")
    return importlib.import_module(SYSTEMS[name]).transcribe
