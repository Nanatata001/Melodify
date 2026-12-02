"""The P2 pipeline as an eval system. `eval/run.py --system melodify --set drone_filter=false` for ablations."""

from __future__ import annotations

from pathlib import Path

from ..events import TranscriptionResult
from ..pipeline import PipelineConfig, transcribe as run_pipeline


def transcribe(wav: Path, hints: dict) -> TranscriptionResult:
    cfg = PipelineConfig.from_overrides(hints.get("config"))
    return run_pipeline(wav, hints.get("instrument", "phin"), hints.get("lai"), hints.get("tuning"), cfg)
