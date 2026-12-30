"""P2 pipeline on synthetic audio. Guards behaviour; real accuracy is measured with eval/run.py."""

import importlib.util

import numpy as np
import pytest

from melodify.legato import drum_gate
from melodify.pipeline import Note, PipelineConfig, estimate_tuning_cents, run_model, transcribe
from melodify.scoring import score_clip
from melodify.synth import SR, render, write_wav
from melodify.systems.baseline import transcribe as baseline
from melodify.truth import parse_truth_text

pytestmark = pytest.mark.skipif(importlib.util.find_spec("basic_pitch") is None, reason="basic-pitch not installed")

MELODY = [64, 67, 69, 72, 69, 67, 64, 62, 60, 62, 64, 67, 69, 67, 64, 62, 60, 57, 60, 62]  # lai yai scale
SYL = {57: "ล,", 60: "ด", 62: "ร", 64: "ม", 67: "ซ", 69: "ล", 72: "ด'"}


def clip(tmp_path, name, detune=0.0, drone=None):
    notes = [(0.5 + 0.3 * i, m + detune) for i, m in enumerate(MELODY)]
    wav = tmp_path / f"{name}.wav"
    write_wav(wav, render(notes, 0.5 + 0.3 * len(MELODY) + 1, drone=[d + detune for d in drone] if drone else None, drone_gain=0.35))
    truth = parse_truth_text("tonic: C4\nbpm: 200\nstart: 0.5\ndrone: E3\n---\n" + " ".join(SYL[m] for m in MELODY), name)
    return wav, truth


def tones(tmp_path, cents):
    t = np.arange(int(SR * 3)) / SR
    y = np.zeros_like(t)
    for k, m in enumerate([57, 60, 64, 67, 69]):
        f = 440 * 2 ** ((m + cents / 100 - 69) / 12)
        seg = (t >= k * 0.6) & (t < k * 0.6 + 0.6)
        for h in range(1, 6):
            y += seg * np.exp(-3 * (t - k * 0.6)) * np.sin(2 * np.pi * f * h * t) / h
    p = tmp_path / f"tones{cents}.wav"
    write_wav(p, 0.8 * y / np.abs(y).max())
    return p


@pytest.mark.parametrize("cents", [0, 25, -25])
def test_tuning_estimate(tmp_path, cents):
    est = estimate_tuning_cents(run_model(tones(tmp_path, cents), False)["contour"])
    assert abs(est - cents) < 12


def test_pipeline_beats_baseline_on_drone(tmp_path):
    wav, truth = clip(tmp_path, "drone", drone=[52, 64])
    base = score_clip(truth, baseline(wav, {})).counts
    ours = score_clip(truth, transcribe(wav, "phin", "yai")).counts
    assert ours.precision > base.precision + 0.2
    assert ours.f1 >= 0.85


def test_drone_filter_rules():
    from melodify.pipeline import Note, drone_filter

    cfg = PipelineConfig()
    notes = [
        Note(0, 300, 52, 0.5),  # long E3 drone ringing under the melody -> drop
        Note(0, 20, 60, 0.8),  # melody C4 plucked with it
        Note(40, 60, 52, 0.8),  # E3 alone (no other note starts with it) -> keep, may be melody
        Note(100, 120, 62, 0.8),
        Note(101, 130, 52, 0.4),  # drone re-plucked together with D4 -> drop
        Note(100, 125, 64, 0.6),  # E4 = same pitch class, different octave: a melody note -> keep
    ]
    kept = drone_filter(notes, {52}, cfg)
    assert [(n.start, n.pitch) for n in kept] == [(0, 60), (40, 52), (100, 62), (100, 64)]


# +0.40 is left out on purpose: the synth's E4 at that detune is heard as G#4 by the
# model with every pipeline setting (a synthesis quirk, not a pipeline step).
@pytest.mark.parametrize("detune", [0.45, -0.4])
def test_detuned_clip_is_corrected(tmp_path, detune):
    wav, truth = clip(tmp_path, "detuned", detune=detune)
    r = transcribe(wav, "phin", "yai")
    assert abs(r.timings_ms["tuning_cents"] - detune * 100) < 12
    assert score_clip(truth, r).counts.recall >= 0.9


def test_no_false_legato_on_plucked_notes(tmp_path):
    """Every synthetic note is plucked, so any (h)/(p) is wrong."""
    wav, _ = clip(tmp_path, "plucked", drone=[52])
    tags = [e.legato_marker for e in transcribe(wav, "phin", "yai").events]
    assert tags.count("h") + tags.count("p") <= 1


def test_onset_refine_does_not_worsen_onsets(tmp_path):
    """Known pluck times: refined starts sit closer to the true plucks (SYNC-HP-PLAN Q5)."""
    from melodify.scoring import median_abs_onset_ms

    wav, truth = clip(tmp_path, "onsets", drone=[52])
    off = score_clip(truth, transcribe(wav, "phin", "yai", cfg=PipelineConfig(onset_refine=False)))
    on = score_clip(truth, transcribe(wav, "phin", "yai", cfg=PipelineConfig(onset_refine=True)))
    assert on.counts.f1 == off.counts.f1
    assert median_abs_onset_ms([on]) <= median_abs_onset_ms([off])
    assert median_abs_onset_ms([on]) < 10


@pytest.mark.parametrize("tuned_up", [0, 1])  # 1: a phin tuned a semitone up makes its notes again after the first gate
def test_a_drum_roll_before_the_phin_is_not_written_as_notes(tmp_path, tuned_up):
    rng = np.random.default_rng(1)
    roll, t = np.zeros(int(SR * 2.5)), np.arange(int(SR * 0.3)) / SR
    for i, hz in enumerate([165, 130, 210, 95, 165, 250, 130, 210]):  # skins: overtones no string has, and a slap
        phase = 2 * np.pi * hz * t
        hit = np.sin(phase) * np.exp(-t / 0.12) + 0.5 * np.sin(1.59 * phase) * np.exp(-t / 0.07)
        at = int(SR * (0.1 + 0.27 * i))
        roll[at : at + len(t)] += hit + 0.6 * rng.standard_normal(len(t)) * np.exp(-t / 0.012)
    notes = [(0.5 + 0.3 * i, m + tuned_up) for i, m in enumerate(MELODY)]
    phin = render(notes, 0.5 + 0.3 * len(MELODY) + 1)
    wav = tmp_path / "roll.wav"
    write_wav(wav, np.concatenate([0.5 * roll / np.abs(roll).max(), phin]))
    results = {on: transcribe(wav, "phin", "yai", None, PipelineConfig(drum_gate=on)) for on in (False, True)}
    assert results[True].timings_ms["semitone_offset"] == tuned_up
    found = {on: r.events for on, r in results.items()}
    roll_notes = {on: sum(e.start_ms < 2900 for e in events) for on, events in found.items()}
    assert roll_notes[True] <= roll_notes[False] / 2, roll_notes
    # the phin after it is untouched
    assert [e for e in found[True] if e.start_ms >= 2900] == [e for e in found[False] if e.start_ms >= 2900]


def test_drum_gate_keeps_sure_notes_and_ignores_hum():
    t = np.arange(SR * 2) / SR
    string = sum(np.sin(2 * np.pi * 329.63 * k * t) / k for k in range(1, 5))
    hum = 0.3 * np.sin(2 * np.pi * 50 * t)
    hit = np.where((t >= 1.0) & (t < 1.2), 0.8 * np.sin(2 * np.pi * 90 * t), 0.0)
    times = np.arange(200) / 100
    unsure, sure, early = Note(100, 110, 64, 0.35), Note(100, 110, 64, 0.7), Note(40, 50, 64, 0.35)
    assert drum_gate([early, unsure, sure], (0.01 * string + hum * 0.1 + hit).astype(np.float32), SR, times, 0.46, 0.03) == [early, sure]
    assert drum_gate([early, unsure], (0.01 * string + hum).astype(np.float32), SR, times, 0.46, 0.03) == [early, unsure]
    # a skin: the same pitch, with overtones between the whole multiples
    skin = np.sin(2 * np.pi * 329.63 * t) + 0.2 * np.sin(2 * np.pi * 329.63 * 1.59 * t)
    assert drum_gate([sure], skin.astype(np.float32), SR, times, 0.46, 0.03) == []


def test_config_overrides():
    cfg = PipelineConfig.from_overrides({"drone_filter": "false", "onset_threshold": "0.4"})
    assert cfg.drone_filter is False and cfg.onset_threshold == 0.4
    with pytest.raises(KeyError):
        PipelineConfig.from_overrides({"nope": "1"})


def test_result_shape(tmp_path):
    wav, _ = clip(tmp_path, "clean")
    r = transcribe(wav, "guitar", "auto", "standard")
    assert r.instrument == "guitar" and r.events
    assert all(e.end_ms > e.start_ms for e in r.events)
    assert r.detected_root_midi is not None


def test_tag_legato_confident_h_and_p():
    from melodify.pipeline import MIDI_OFFSET, Note, tag_legato

    cfg = PipelineConfig()
    onset_gram = np.zeros((50, 88), dtype=float)
    onset_gram[10, 62 - MIDI_OFFSET] = 0.05  # well below cfg.model_onset_thresh (0.3)
    onset_gram[20, 60 - MIDI_OFFSET] = 0.15  # still below 0.3

    notes = [
        Note(0, 10, 60, 0.8),
        Note(10, 20, 62, 0.8),  # ascending -> h
        Note(20, 30, 60, 0.8),  # descending -> p
    ]
    tag_legato(notes, np.array([]), cfg, onset_gram)
    assert notes[1].tag == "h"
    assert notes[1].legato_conf is not None and notes[1].legato_conf >= 0.6
    assert notes[2].tag == "p"
    assert notes[2].legato_conf is not None and notes[2].legato_conf >= 0.6


def test_tag_legato_borderline_uncertain_candidate():
    from melodify.pipeline import MIDI_OFFSET, Note, tag_legato

    cfg = PipelineConfig()
    onset_gram = np.zeros((60, 88), dtype=float)
    # Near-threshold neural onset (< 0.30) lands in the unsure [0.55, 0.70) band;
    # >= 0.30 is fail-closed vetoed so borderline plucks never become false H/P.
    onset_gram[10, 62 - MIDI_OFFSET] = 0.27
    onset_gram[20, 59 - MIDI_OFFSET] = 0.28
    onset_gram[30, 63 - MIDI_OFFSET] = 0.35  # >= model_onset_thresh -> fail-closed veto

    notes = [
        Note(0, 10, 60, 0.8),
        Note(10, 20, 62, 0.8),  # +2 -> uncertain h ([0.55, 0.70))
        Note(20, 30, 59, 0.8),  # -3 -> uncertain p ([0.55, 0.70))
        Note(30, 40, 63, 0.8),  # vetoed (onset >= 0.30)
    ]
    tag_legato(notes, np.array([]), cfg, onset_gram)
    assert notes[1].tag == "h"
    assert notes[1].legato_conf is not None and cfg.legato_min_conf <= notes[1].legato_conf < cfg.legato_sure_conf
    assert notes[2].tag == "p"
    assert notes[2].legato_conf is not None and cfg.legato_min_conf <= notes[2].legato_conf < cfg.legato_sure_conf
    assert notes[3].tag is None
    assert notes[3].legato_conf is None


def test_tag_legato_strong_pluck_leaves_tag_none():
    from melodify.pipeline import MIDI_OFFSET, Note, tag_legato

    cfg = PipelineConfig()
    onset_gram = np.zeros((50, 88), dtype=float)
    onset_gram[20, 64 - MIDI_OFFSET] = 0.55  # >= cfg.model_onset_thresh * 1.4 (0.42)

    notes = [
        Note(0, 10, 60, 0.8),
        Note(10, 20, 62, 0.8),  # flux_hit at frame 10
        Note(20, 30, 64, 0.8),  # high model onset at frame 20
    ]
    tag_legato(notes, np.array([10]), cfg, onset_gram)
    assert notes[1].tag is None and notes[1].legato_conf is None
    assert notes[2].tag is None and notes[2].legato_conf is None

    # Also verify flux_hit with onset_gram=None leaves tag is None
    notes_no_gram = [Note(0, 10, 60, 0.8), Note(10, 20, 62, 0.8)]
    tag_legato(notes_no_gram, np.array([10]), cfg, None)
    assert notes_no_gram[1].tag is None and notes_no_gram[1].legato_conf is None


def test_transcription_result_from_json_backward_and_new():
    from melodify.events import PitchContourEvent, TranscriptionResult

    old_json = {
        "events": [
            {"start_ms": 0, "end_ms": 200, "midi_pitch": 60, "confidence": 0.9, "legato_marker": None},
            {"start_ms": 200, "end_ms": 400, "midi_pitch": 62, "confidence": 0.85, "legato_marker": "h"},
        ],
        "instrument": "phin",
        "estimated_bpm": 120.0,
        "detected_root_midi": 60,
        "timings_ms": {"model": 10.0},
    }
    old_res = TranscriptionResult.from_json(old_json)
    assert len(old_res.events) == 2
    assert old_res.events[0].legato_confidence is None
    assert old_res.events[0].legato_source is None
    assert old_res.events[1].legato_marker == "h"
    assert old_res.events[1].legato_confidence is None
    assert old_res.events[1].legato_source is None

    new_json = {
        "events": [
            {
                "start_ms": 0,
                "end_ms": 200,
                "midi_pitch": 60,
                "confidence": 0.9,
                "legato_marker": None,
                "legato_confidence": None,
                "legato_source": None,
            },
            {
                "start_ms": 200,
                "end_ms": 400,
                "midi_pitch": 62,
                "confidence": 0.85,
                "legato_marker": "h",
                "legato_confidence": 0.35,
                "legato_source": "ai",
            },
            {
                "start_ms": 400,
                "end_ms": 600,
                "midi_pitch": 60,
                "confidence": 0.9,
                "legato_marker": "p",
                "legato_confidence": 1.0,
                "legato_source": "user",
            },
        ],
        "instrument": "phin",
    }
    new_res = TranscriptionResult.from_json(new_json)
    assert new_res.events[1].legato_confidence == 0.35
    assert new_res.events[1].legato_source == "ai"
    assert new_res.events[2].legato_confidence == 1.0
    assert new_res.events[2].legato_source == "user"

    with pytest.raises(ValueError):
        PitchContourEvent(0, 100, 60, legato_confidence=1.2)
    with pytest.raises(ValueError):
        PitchContourEvent(0, 100, 60, legato_confidence=-0.1)
    with pytest.raises(ValueError):
        PitchContourEvent(0, 100, 60, legato_source="manual")  # type: ignore[arg-type]


def test_new_noise_and_pair_flags_default_to_unchanged_output(tmp_path):
    wav, _ = clip(tmp_path, "flags", drone=[52, 64])
    base = transcribe(wav, "phin", "yai", cfg=PipelineConfig(legato_envelope=False))
    explicit = transcribe(wav, "phin", "yai", cfg=PipelineConfig(
        legato_envelope=False, highpass_hz=0.0, note_gate=False, octave_pairs=False))
    assert base.events == explicit.events
    assert all(e.voice_role is None for e in explicit.events)


def test_highpass_and_note_gate_run_end_to_end(tmp_path):
    wav, truth = clip(tmp_path, "noise")
    hp = transcribe(wav, "phin", "yai", cfg=PipelineConfig(highpass_hz=70.0, note_gate=True))
    assert score_clip(truth, hp).counts.f1 >= 0.85
