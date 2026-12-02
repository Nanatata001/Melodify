import importlib.util

import pytest

from melodify import pipeline
from melodify.pipeline import Note, PipelineConfig, detect_phin_lai
from melodify.synth import render, write_wav


@pytest.mark.parametrize(("phrase", "repeat", "expected"), [
    ([57, 60, 64, 62, 67], 4, "yai"),
    ([55, 58, 62, 60, 65], 4, "noi"),
    ([60, 62, 67], 6, None),  # pitches shared by both profiles
    ([57, 58, 64, 65, 67], 4, None),  # competing evidence
    ([57, 60, 64, 62, 67], 1, None),  # short selection
])
def test_phin_lai_requires_repeated_distinctive_notes(phrase, repeat, expected):
    notes = [Note(i * 23, i * 23 + 17, pitch, 0.8) for i, pitch in enumerate(phrase * repeat)]
    assert detect_phin_lai(notes) == expected


@pytest.mark.skipif(importlib.util.find_spec("basic_pitch") is None, reason="basic-pitch not installed")
def test_noi_audio_prepares_both_results_with_one_model_run(tmp_path, monkeypatch):
    melody = [55, 58, 62, 60, 65, 62, 58, 65] * 3
    wav = tmp_path / "noi.wav"
    write_wav(wav, render([(0.5 + i * 0.3, pitch) for i, pitch in enumerate(melody)], 8.3))
    run_model = pipeline.run_model
    calls = []

    def count_runs(path, gpu):
        calls.append(path)
        return run_model(path, gpu)

    monkeypatch.setattr(pipeline, "run_model", count_runs)
    result = pipeline.transcribe(wav, "phin", "yai", "yai", PipelineConfig(tuning=False, check_phin_lai=True))
    assert calls == [wav]
    assert result.detected_phin_lai == "noi"
    assert result.detected_root_midi == 60
    alternate = result.alternate_phin_result
    assert alternate is not None and alternate.detected_root_midi == 70
    assert len(alternate.events) >= len(melody) * 0.8
