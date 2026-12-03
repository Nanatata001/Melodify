"""W2-2 pre-processing: loudness normalization and the Silero speech mask."""

import importlib.util

import numpy as np
import pytest

from melodify import speech
from melodify.speech import mask_speech, normalize_loudness, probs_to_intervals

HAS_BASIC_PITCH = importlib.util.find_spec("basic_pitch") is not None
FPS = 22050 / 256


def db(x: float) -> float:
    return 20 * np.log10(x)


def rms(y: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(y, dtype=np.float64))))


# ------------------------------------------------------------------ normalization


def test_normalize_hits_rms_target_when_peak_allows():
    y = 0.001 * np.sin(np.linspace(0, 200 * np.pi, 22050))  # quiet sine, crest factor 3 dB
    out = normalize_loudness(y, rms_db=-20.0, peak_db=-1.0)
    assert abs(db(rms(out)) - -20.0) < 0.05
    assert db(np.abs(out).max()) <= -1.0 + 1e-6


def test_normalize_peak_cap_wins_for_spiky_audio():
    y = np.zeros(22050)
    y[::2205] = 0.5  # sparse clicks: high crest factor, RMS target would clip
    out = normalize_loudness(y, rms_db=-20.0, peak_db=-1.0)
    assert abs(db(np.abs(out).max()) - -1.0) < 0.01
    assert db(rms(out)) < -20.0


def test_normalize_leaves_silence_and_input_alone():
    silent = np.zeros(1000, dtype=np.float32)
    assert np.array_equal(normalize_loudness(silent), silent)
    y = np.full(100, 0.01, dtype=np.float32)
    before = y.copy()
    normalize_loudness(y)
    assert np.array_equal(y, before)  # not mutated


# ------------------------------------------------------------------ VAD post-processing


def test_probs_to_intervals_hysteresis_and_min_lengths():
    hop = 512 / 16000  # 32 ms
    probs = np.zeros(100)
    probs[10:30] = 0.9  # 640 ms speech
    probs[30:32] = 0.4  # between the two thresholds: still speech
    probs[32:33] = 0.1  # 32 ms dip: shorter than min silence, bridged
    probs[33:40] = 0.9
    probs[60:63] = 0.9  # 96 ms blip: shorter than min speech, dropped
    segs = probs_to_intervals(probs, hop_s=hop, pad_s=0.0)
    assert len(segs) == 1
    s, e = segs[0]
    assert abs(s - 10 * hop) < 1e-9 and abs(e - 40 * hop) < 1e-9


def test_probs_to_intervals_pads_and_merges():
    hop = 512 / 16000
    probs = np.zeros(80)
    probs[5:20] = 0.9
    probs[25:40] = 0.9  # 5 silent chunks (160 ms) apart: separate segments...
    segs = probs_to_intervals(probs, hop_s=hop, pad_s=0.1)  # ...until 100 ms padding joins them
    assert len(segs) == 1
    assert segs[0][0] == pytest.approx(5 * hop - 0.1)


def test_probs_to_intervals_open_segment_runs_to_end():
    probs = np.r_[np.zeros(5), np.full(20, 0.9)]
    segs = probs_to_intervals(probs, hop_s=0.032, pad_s=0.0)
    assert segs == [(pytest.approx(0.16), pytest.approx(25 * 0.032))]


# ------------------------------------------------------------------ masking


def _note(start_s: float, end_s: float, amp: float = 0.8):
    from melodify.pipeline import Note

    return Note(round(start_s * FPS), round(end_s * FPS), 60, amp)


TIMES = np.arange(2000) / FPS


def test_mask_speech_damps_overlapping_and_drops_short_notes():
    clear = _note(0.1, 0.5)
    long_in_speech = _note(1.1, 1.6)
    short_in_speech = _note(1.2, 1.28)  # 80 ms, fully inside
    short_edge = _note(1.97, 2.07)  # ~90 ms, less than half of it inside speech: kept, damped
    notes = [clear, long_in_speech, short_in_speech, short_edge]
    out = mask_speech(notes, [(1.0, 2.0)], TIMES, amp_scale=0.6, min_ms=120.0)
    assert [n.start for n in out] == [clear.start, long_in_speech.start, short_edge.start]
    assert out[0] is clear and out[0].amp == 0.8
    assert out[1].amp == pytest.approx(0.48)
    assert long_in_speech.amp == 0.8  # input not mutated
    assert out[2].amp == pytest.approx(0.48)


def test_mask_speech_short_note_mostly_outside_speech_is_kept():
    n = _note(2.97, 3.07)  # 100 ms, ~30 ms of it inside speech
    out = mask_speech([n], [(0.0, 3.0)], TIMES)
    assert len(out) == 1 and out[0].amp == pytest.approx(0.48)


def test_mask_speech_without_intervals_is_identity():
    notes = [_note(0.1, 0.2), _note(1.0, 1.5)]
    assert mask_speech(notes, [], TIMES) == notes
    assert mask_speech([], [(0.0, 1.0)], TIMES) == []


def test_model_path_respects_env_override(tmp_path, monkeypatch):
    fake = tmp_path / "vad.onnx"
    fake.write_bytes(b"x")
    monkeypatch.setenv(speech.MODEL_ENV, str(fake))
    assert speech.model_path() == fake


# ------------------------------------------------------------------ pipeline


@pytest.fixture
def phin_clip(tmp_path):
    from test_pipeline import clip

    return clip(tmp_path, "speech")


@pytest.mark.skipif(not HAS_BASIC_PITCH, reason="basic-pitch not installed")
def test_flags_off_and_empty_mask_match_default(phin_clip, monkeypatch):
    from melodify import pipeline
    from melodify.pipeline import PipelineConfig, transcribe

    wav, _ = phin_clip
    base = transcribe(wav, "phin", "yai").events
    off = transcribe(wav, "phin", "yai", cfg=PipelineConfig(normalize_audio=False, speech_mask=False)).events
    monkeypatch.setattr(pipeline, "speech_intervals", lambda y, sr: [])
    empty = transcribe(wav, "phin", "yai", cfg=PipelineConfig(speech_mask=True)).events
    assert off == base and empty == base


@pytest.mark.skipif(not HAS_BASIC_PITCH, reason="basic-pitch not installed")
def test_speech_everywhere_lowers_confidence(phin_clip, monkeypatch):
    from melodify import pipeline
    from melodify.pipeline import PipelineConfig, transcribe

    wav, _ = phin_clip
    base = transcribe(wav, "phin", "yai").events
    monkeypatch.setattr(pipeline, "speech_intervals", lambda y, sr: [(0.0, 60.0)])
    masked = transcribe(wav, "phin", "yai", cfg=PipelineConfig(speech_mask=True)).events
    assert masked
    assert np.mean([e.confidence for e in masked]) < 0.8 * np.mean([e.confidence for e in base])


@pytest.mark.skipif(not HAS_BASIC_PITCH, reason="basic-pitch not installed")
def test_normalize_audio_end_to_end(phin_clip):
    from melodify.pipeline import PipelineConfig, transcribe
    from melodify.scoring import score_clip

    wav, truth = phin_clip
    r = transcribe(wav, "phin", "yai", cfg=PipelineConfig(normalize_audio=True, highpass_hz=70.0))
    assert score_clip(truth, r).counts.f1 >= 0.85


@pytest.mark.skipif(not speech.vad_available(), reason="Silero VAD model not available")
def test_vad_finds_no_speech_in_plucked_phin(phin_clip):
    import librosa

    wav, truth = phin_clip
    y, sr = librosa.load(str(wav), sr=22050, mono=True)
    assert speech.speech_intervals(np.zeros(sr * 2, dtype=np.float32), sr) == []
    assert sum(e - s for s, e in speech.speech_intervals(y, sr)) < 0.5
    if HAS_BASIC_PITCH:
        from melodify.pipeline import PipelineConfig, transcribe
        from melodify.scoring import score_clip

        r = transcribe(wav, "phin", "yai", cfg=PipelineConfig(speech_mask=True))
        assert "vad" in r.timings_ms
        assert score_clip(truth, r).counts.f1 >= 0.85
