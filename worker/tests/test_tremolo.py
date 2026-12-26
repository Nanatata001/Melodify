"""Pick-tremolo ('กรอปิ๊ก') detection, Pass 1/Pass 2 collapse, and anti-FP guard tests."""

from __future__ import annotations

import importlib.util

import numpy as np
import pytest

from melodify.legato import extract_transient_features
from melodify.pipeline import FPS, Note, PipelineConfig, estimate_bpm, transcribe
from melodify.synth import SR, render, render_tremolo, write_wav
from melodify.tremolo import collapse_tremolo, group_legato_chains


def _f(ms: float) -> int:
    return round(ms * FPS / 1000.0)


def test_pass1_collapses_regular_same_pitch_burst_with_isolated_glitch():
    cfg = PipelineConfig()
    # 7 strokes at 85 ms IOI (~11.8 Hz) with one isolated 45 ms +1 semitone fret-buzz glitch
    starts = [0, 85, 170, 255, 340, 425, 510]
    pitches = [64, 64, 65, 64, 64, 64, 64]
    notes = [
        Note(_f(s), _f(s + (45 if p != 64 else 80)), p, 0.78)
        for s, p in zip(starts, pitches)
    ]
    out = collapse_tremolo(notes, None, beat_ms=500.0, cfg=cfg)
    assert len(out) == 1
    t = out[0]
    assert t.tremolo is True
    assert t.pitch == 64
    assert t.start == notes[0].start and t.end == notes[-1].end
    assert t.tremolo_strokes == 7
    assert t.tremolo_rate_hz is not None and 10.5 <= t.tremolo_rate_hz <= 13.0
    assert t.tremolo_conf is not None and t.tremolo_conf >= 0.70
    assert t.tremolo_source == "ai"


def test_hard_negative_three_hit_phin_figure_never_collapsed():
    """Intentional 2-3 hit repeated Phin figures (e.g., ลx3, ซx3) MUST NOT collapse."""
    cfg = PipelineConfig()  # tremolo_min_notes = 4
    three_hits = [
        Note(_f(0), _f(85), 69, 0.8),
        Note(_f(90), _f(175), 69, 0.8),
        Note(_f(180), _f(265), 69, 0.8),
        Note(_f(450), _f(650), 67, 0.8),
    ]
    out = collapse_tremolo(three_hits, None, beat_ms=500.0, cfg=cfg)
    assert len(out) == 4
    assert all(not n.tremolo for n in out)


def test_hard_negative_fast_melodic_runs_and_trills_never_collapsed():
    """Fast 16th-note melodic runs and 2-pitch trills MUST be rejected by Anti-FP Melodic Guard."""
    cfg = PipelineConfig()
    # Fast melodic 16th-note Phin phrase (100 ms IOI)
    melodic_pitches = [64, 67, 69, 72, 69, 67, 64, 62]
    melodic = [Note(_f(i * 100), _f(i * 100 + 95), p, 0.8) for i, p in enumerate(melodic_pitches)]
    out_m = collapse_tremolo(melodic, None, beat_ms=500.0, cfg=cfg)
    assert len(out_m) == len(melodic)
    assert all(not n.tremolo for n in out_m)

    # Fast 1-semitone trill: 2 distinct pitches each occurring >= 2 times -> hard reject
    trill_pitches = [64, 65, 64, 65, 64, 65]
    trill = [Note(_f(i * 80), _f(i * 80 + 75), p, 0.8) for i, p in enumerate(trill_pitches)]
    out_t = collapse_tremolo(trill, None, beat_ms=500.0, cfg=cfg)
    assert len(out_t) == len(trill)
    assert all(not n.tremolo for n in out_t)


@pytest.mark.parametrize("ioi_ms", [160.0, 150.0])
def test_hard_negative_repeated_picks_slower_than_16ths_never_collapsed(ioi_ms):
    """Same-pitch picks slower than 16ths at 120 BPM stay separate notes."""
    cfg = PipelineConfig()
    notes = [Note(_f(i * ioi_ms), _f(i * ioi_ms + 0.8 * ioi_ms), 64, 0.6) for i in range(6)]
    out = collapse_tremolo(notes, None, beat_ms=500.0, cfg=cfg)
    assert len(out) == len(notes)
    assert all(not n.tremolo for n in out)


@pytest.mark.parametrize(("ioi_ms", "beat_ms"), [(125.0, 500.0), (120.0, 500.0), (100.0, 400.0)])
def test_repeated_same_pitch_16ths_collapse_as_phin_tremolo(ioi_ms, beat_ms):
    """On phin, 4+ same-pitch picks at the 16th grid are played as tremolo (กรอปิ๊ก)."""
    cfg = PipelineConfig()
    notes = [Note(_f(i * ioi_ms), _f(i * ioi_ms + 0.8 * ioi_ms), 64, 0.7) for i in range(6)]
    out = collapse_tremolo(notes, None, beat_ms=beat_ms, cfg=cfg)
    assert len(out) == 1 and out[0].tremolo is True


def test_hard_negative_repeated_eighths_at_fast_tempo_never_collapsed():
    """At 150 BPM an 8th is 200 ms: repeated 8th picks are not tremolo."""
    cfg = PipelineConfig()
    notes = [Note(_f(i * 200), _f(i * 200 + 160), 64, 0.7) for i in range(6)]
    out = collapse_tremolo(notes, None, beat_ms=400.0, cfg=cfg)
    assert len(out) == len(notes)
    assert all(not n.tremolo for n in out)


def test_sixteen_hz_tremolo_still_collapses_at_fast_tempo():
    cfg = PipelineConfig()
    notes = [Note(_f(i * 62), _f(i * 62 + 55), 64, 0.75) for i in range(8)]
    out = collapse_tremolo(notes, None, beat_ms=333.0, cfg=cfg)
    assert len(out) == 1 and out[0].tremolo is True


def test_hard_negative_decaying_ghost_bounces_rejected():
    cfg = PipelineConfig()
    # Second half amp drops below 45% of first half -> decaying bounce, not pick tremolo
    amps = [0.85, 0.80, 0.75, 0.20, 0.15, 0.10]
    notes = [Note(_f(i * 85), _f(i * 85 + 80), 64, a) for i, a in enumerate(amps)]
    out = collapse_tremolo(notes, None, beat_ms=500.0, cfg=cfg)
    assert len(out) == len(notes)
    assert all(not n.tremolo for n in out)


def test_pass2_detects_superfast_fused_tremolo_and_rejects_plain_sustain():
    cfg = PipelineConfig()
    # Super-fast 16 Hz tremolo represented as a single fused 800 ms note
    y_trem = render_tremolo(64, 0.8, rate_hz=16.0, start_s=0.2, total_s=1.2)
    feats_trem = extract_transient_features(y_trem, SR)
    fused = [Note(_f(200), _f(1000), 64, 0.82)]
    out_trem = collapse_tremolo(fused, feats_trem, beat_ms=500.0, cfg=cfg)
    assert len(out_trem) == 1
    assert out_trem[0].tremolo is True
    assert out_trem[0].tremolo_source == "ai"
    assert out_trem[0].tremolo_strokes is not None and out_trem[0].tremolo_strokes >= 4
    assert out_trem[0].tremolo_rate_hz is not None and 12.0 <= out_trem[0].tremolo_rate_hz <= 20.0

    # Hard negative: plain sustained single pluck (800 ms) must NOT trigger Pass 2
    y_plain = render([(0.2, 64)], 1.2)
    feats_plain = extract_transient_features(y_plain, SR)
    sustained = [Note(_f(200), _f(1000), 64, 0.82)]
    out_plain = collapse_tremolo(sustained, feats_plain, beat_ms=500.0, cfg=cfg)
    assert len(out_plain) == 1
    assert out_plain[0].tremolo is False


def test_tremolo_safe_estimate_bpm_does_not_double_on_tremolo():
    # 4-second clip at 120 BPM (500 ms quarter notes) with a 12 Hz tremolo embedded in beats 2..3
    y = render([(0.2 + 0.5 * i, m) for i, m in enumerate([64, 67, 69, 67, 64, 62, 60, 62])], 4.5)
    trem = render_tremolo(64, 0.9, rate_hz=12.0, start_s=1.2, total_s=4.5)
    mix = 0.7 * y + 0.3 * trem
    bpm = estimate_bpm(mix, SR)
    assert bpm is not None
    assert 90.0 <= bpm <= 155.0, f"tremolo caused erratic/doubled BPM: {bpm}"


def test_estimate_bpm_across_spectrogram_blocks_and_silence():
    # 40 s spans two 2048-frame blocks
    y = render([(0.25 + 0.5 * i, 64 + i % 5) for i in range(79)], 40.0)
    assert estimate_bpm(y, SR) == pytest.approx(120, abs=4)
    assert estimate_bpm(np.zeros(SR * 5), SR) is None


@pytest.mark.parametrize("rate_hz", [10.0, 12.0, 14.0])
def test_synthetic_tremolo_end_to_end_collapses_into_one_event(tmp_path, rate_hz):
    if importlib.util.find_spec("basic_pitch") is None:
        pytest.skip("basic-pitch not installed")
    wav = tmp_path / f"tremolo_{int(rate_hz)}hz.wav"
    y = render_tremolo(64, 0.85, rate_hz=rate_hz, start_s=0.3, total_s=1.4)
    write_wav(wav, y)

    res = transcribe(wav, "phin", "yai")
    assert len(res.events) == 1, f"expected 1 collapsed tremolo event at {rate_hz} Hz, got {res.events}"
    ev = res.events[0]
    assert ev.midi_pitch == 64
    assert ev.tremolo is True
    assert ev.tremolo_source == "ai"
    assert ev.tremolo_strokes is not None and ev.tremolo_strokes >= 4
    assert ev.tremolo_rate_hz is not None and abs(ev.tremolo_rate_hz - rate_hz) <= 3.0
    assert ev.tremolo_confidence is not None and ev.tremolo_confidence >= 0.70

    # Verify JSON round-trip preserves all optional tremolo fields
    payload = ev.to_json()
    assert payload["tremolo"] is True
    assert payload["tremolo_rate_hz"] == ev.tremolo_rate_hz
    assert payload["tremolo_strokes"] == ev.tremolo_strokes

    # Ablation flag: tremolo=False keeps individual strokes uncollapsed
    off = transcribe(wav, "phin", "yai", cfg=PipelineConfig(tremolo=False))
    assert all(e.tremolo is None for e in off.events)


def test_hard_negatives_end_to_end_never_falsely_collapsed(tmp_path):
    if importlib.util.find_spec("basic_pitch") is None:
        pytest.skip("basic-pitch not installed")

    # 1. Fast melodic 16th-note Phin run (~110 ms IOI)
    wav_run = tmp_path / "fast_16th.wav"
    pitches = [64, 67, 69, 72, 69, 67, 64, 62]
    write_wav(wav_run, render([(0.3 + 0.11 * i, m) for i, m in enumerate(pitches)], 1.6))
    res_run = transcribe(wav_run, "phin", "yai")
    assert all(not e.tremolo for e in res_run.events), res_run.events
    assert len(res_run.events) >= 7

    # 2. Intentional 3-hit repeated Phin figure (ลx3 -> ซ)
    wav_3hit = tmp_path / "three_hit.wav"
    write_wav(wav_3hit, render([(0.3, 69), (0.4, 69), (0.5, 69), (0.8, 67)], 1.3))
    res_3hit = transcribe(wav_3hit, "phin", "yai")
    assert all(not e.tremolo for e in res_3hit.events), res_3hit.events
    assert [e.midi_pitch for e in res_3hit.events] == [69, 69, 69, 67]


def test_group_legato_chains_breaks_at_tremolo_notes():
    notes = [
        Note(0, 10, 64, 0.8),
        Note(10, 20, 66, 0.8, tag="h", legato_conf=0.85),
        Note(20, 80, 69, 0.8, tremolo=True, tremolo_conf=0.9),
    ]
    group_legato_chains(notes, beat_ms=500.0)
    assert [n.legato_group_id for n in notes] == [1, 1, None]


def test_group_legato_chains_clears_overflow_followers_instead_of_orphaning():
    """A 5th+ h/p follower can't be in a single-pluck chain: its tag is dropped, never left ungrouped."""
    pitches = [64, 66, 68, 69, 71, 72]
    notes = [Note(i * 10, i * 10 + 10, p, 0.8) for i, p in enumerate(pitches)]
    for n in notes[1:]:
        n.tag, n.legato_conf = "h", 0.85
    group_legato_chains(notes, beat_ms=500.0)
    assert [n.legato_group_id for n in notes[:4]] == [1, 1, 1, 1]
    assert all(n.tag is None and n.legato_conf is None and n.legato_group_id is None for n in notes[4:])
    assert all(n.legato_group_id is not None for n in notes if n.tag in ("h", "p"))
