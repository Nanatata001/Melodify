import numpy as np

from melodify.events import TranscriptionResult
from melodify.pipeline import PipelineConfig, transcribe
from melodify.synth import SR, pluck, write_wav


def test_guitar_capo_keeps_overlapping_chord_notes(tmp_path):
    pitches = (55, 59, 62)
    audio = np.zeros(3 * SR)
    for pitch in pitches:
        audio[SR // 2:3 * SR // 2] += pluck(pitch, 1, decay=0.999)
    wav = tmp_path / "chord.wav"
    write_wav(wav, audio / np.max(np.abs(audio)) * 0.8)

    result = transcribe(wav, "guitar", "auto", "standard", PipelineConfig(capo=2))
    assert result.capo == 2
    assert TranscriptionResult.from_json(result.to_json()).capo == 2

    chord = [event for event in result.events if event.midi_pitch in pitches and event.start_ms < 650]
    assert len({event.midi_pitch for event in chord}) >= 2
    assert max(event.start_ms for event in chord) < min(event.end_ms for event in chord)
