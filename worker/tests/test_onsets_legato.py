"""Onset refinement and same-string legato (docs/plans/SYNC-HP-PLAN.md Q5, Q7). Pure functions, no model."""

import numpy as np
import pytest

from melodify.pipeline import (
    Note,
    PipelineConfig,
    attack_times,
    merge_vibrato,
    refine_onsets,
    same_string,
    tag_legato,
)
from melodify.profiles import load_profile, resolve

PHIN = resolve("phin", "yai", None)  # strings E4 A3 E3, reach 24 semitones (fret 15)


def test_same_string_helper():
    strings, mf = PHIN["strings"], PHIN["max_fret"]
    assert strings == [64, 57, 52] and mf == 24
    assert same_string(64, 66, strings, mf)
    assert same_string(66, 64, strings, mf)  # order does not matter
    assert same_string(52, 69, strings, mf)  # E3 open .. A4
    assert not same_string(50, 52, strings, mf)  # below the lowest open string
    assert not same_string(88, 90, strings, mf)  # E4 + 24 = E6 (88) is the top
    assert same_string(79, 81, strings, mf)
    assert not same_string(60, 62, [60], 1)  # fret 2 does not exist


def _no_pluck_pair(a: int, b: int) -> list[Note]:
    return [Note(0, 10, a, 0.8), Note(10, 20, b, 0.8)]


def test_phin_legato_requires_real_frets():
    steps = load_profile("phin")["fret_steps"]
    for pitch, tag in [(68, None), (69, "h")]:
        notes = _no_pluck_pair(67, pitch)
        tag_legato(notes, np.array([]), PipelineConfig(), None, PHIN["strings"], PHIN["max_fret"], fret_steps=steps)
        assert notes[1].tag == tag


def test_tag_legato_skips_impossible_pairs():
    cfg = PipelineConfig()
    gram = np.zeros((40, 88))
    # Playable on one string -> tagged as before.
    ok = _no_pluck_pair(64, 66)
    tag_legato(ok, np.array([]), cfg, gram, PHIN["strings"], PHIN["max_fret"])
    assert ok[1].tag == "h" and ok[1].legato_conf is not None
    # 88 -> 90: no phin string reaches 90 (E4 + 24 = 88 is the top), so no hammer-on.
    high = _no_pluck_pair(88, 90)
    tag_legato(high, np.array([]), cfg, gram, PHIN["strings"], PHIN["max_fret"])
    assert high[1].tag is None and high[1].legato_conf is None
    # Without tuning info the old behaviour stays.
    old = _no_pluck_pair(81, 83)
    tag_legato(old, np.array([]), cfg, gram)
    assert old[1].tag == "h"
    # Tiny fretboard: open 60, one fret -> 60..61 only.
    p = [Note(0, 10, 62, 0.8), Note(10, 20, 60, 0.8)]
    tag_legato(p, np.array([]), cfg, gram, [60], 1)
    assert p[1].tag is None


def test_vibrato_gets_legato_confidence():
    cfg = PipelineConfig()
    notes = [Note(i * 4, i * 4 + 4, 64 + (i % 2), 0.7) for i in range(4)]  # 4 short wobbles, no plucks
    out = merge_vibrato(notes, np.array([]), cfg)
    assert len(out) == 1 and out[0].tag == "~"
    assert out[0].legato_conf is not None and 0 < out[0].legato_conf <= 1
    bent = Note(0, 60, 64, 0.7, bends=[(-2 if i % 4 < 2 else 2) for i in range(40)])
    out = merge_vibrato([bent], np.array([]), cfg)
    assert out[0].tag == "~" and out[0].legato_conf is not None and out[0].legato_conf >= 0.5


def test_refine_moves_to_strongest_attack_within_window():
    att = np.array([0.970, 0.990, 1.030, 1.060])
    w = np.array([5.0, 1.0, 3.0, 9.0])
    # 1.060 is strongest but 60 ms away; 0.970 is 30 ms away and strongest of the rest.
    assert refine_onsets([1.0], [2.0], att, w, 0.04) == pytest.approx([0.970])
    # Nothing in the window -> unchanged.
    assert refine_onsets([3.0], [4.0], att, w, 0.04) == [3.0]


def test_refine_never_passes_previous_start_or_own_end():
    # Note 2 (start 1.00) would like 0.97, but note 1 now starts there -> must stay after it.
    att = np.array([0.97, 0.99])
    w = np.array([9.0, 1.0])
    out = refine_onsets([0.98, 1.00], [1.00, 2.0], att, w, 0.04)
    assert out[0] == pytest.approx(0.97)
    assert out[1] == pytest.approx(0.99) and out[1] > out[0]
    # Only attack lies past the note's own end -> unchanged.
    assert refine_onsets([1.0], [1.02], np.array([1.03]), np.array([1.0]), 0.04) == [1.0]
    # Starts stay strictly increasing whatever the attacks are.
    rng = np.random.default_rng(0)
    starts = list(np.cumsum(rng.uniform(0.02, 0.2, 200)))
    ends = [s + 0.015 for s in starts]
    att = rng.uniform(0, starts[-1], 400)
    out = refine_onsets(starts, ends, att, rng.random(400), 0.04)
    assert all(b > a for a, b in zip(out, out[1:]))
    assert all(abs(o - s) <= 0.04 + 1e-12 and o < e for o, s, e in zip(out, starts, ends))


def test_attack_times_parabolic_and_lag():
    sr = 22050
    env = np.zeros(20)
    env[9], env[10], env[11] = 1.0, 2.0, 1.0  # symmetric -> exactly frame 10
    t, w = attack_times(env, np.array([10]), sr, 0.0)
    assert t[0] == pytest.approx(10 * 256 / sr) and w[0] == 2.0
    env[11] = 1.5  # skewed right -> between 10 and 11
    t2, _ = attack_times(env, np.array([10]), sr, 0.038)
    assert 10 * 256 / sr - 0.038 < t2[0] < 10.5 * 256 / sr - 0.038


def test_onset_refine_config_switch():
    assert PipelineConfig().onset_refine is True
    assert PipelineConfig.from_overrides({"onset_refine": "false"}).onset_refine is False
    assert PipelineConfig.from_overrides({"legato_same_string": "0"}).legato_same_string is False


# ---------------------------------------------------------------- legato envelope / trills / noise / pairs

from melodify.legato import energy_envelope, highpass, reattack_frames, rise_db  # noqa: E402
from melodify.pipeline import (  # noqa: E402
    FPS,
    MIDI_OFFSET,
    drone_filter,
    flux_envelope,
    flux_onsets,
    fold_range,
    melody_line,
    octave_fix,
    scale_snap,
    semitone_offset,
    shift_bins,
)
from melodify.synth import SR, render, render_double_stop, render_legato  # noqa: E402


def _legato_case(y: np.ndarray, a: int, b: int, change_s: float = 0.6):
    """Notes a -> b around `change_s`, flux/envelope/transient evidence from the audio, then tag_legato."""
    cfg = PipelineConfig()
    f = round(change_s * FPS)
    notes = [Note(f - 40, f, a, 0.8), Note(f, f + 40, b, 0.8)]
    times = np.arange(int(len(y) / 256) + 1) * 256 / SR
    peaks = flux_onsets(y, SR, cfg, flux_envelope(y, SR, cfg))
    onsets = np.searchsorted(times, np.maximum(0.0, peaks * 256 / SR - cfg.onset_refine_lag_ms / 1000.0))
    reat = reattack_frames(energy_envelope(y, SR), times, SR, cfg.reattack_db)
    feats = extract_transient_features(y, SR)
    return tag_legato(notes, onsets, cfg, None, PHIN["strings"], PHIN["max_fret"], reat,
                      times=times, sr=SR, transient_feats=feats)[1], reat


def test_reattack_frames_match_rise_db_per_frame():
    energy = np.random.default_rng(0).random(400) ** 8
    times = np.arange(-2, 405) * 256 / SR
    want = [i for i, t in enumerate(times) if rise_db(energy, t * SR / 256, SR) > 3.0]
    assert want and reattack_frames(energy, times, SR, 3.0).tolist() == want


def test_hammer_on_without_reexcitation_is_tagged_h():
    note, _ = _legato_case(render_legato([(0.1, 64), (0.6, 66)], 1.2), 64, 66)
    assert note.tag == "h" and note.legato_conf is not None


def test_pull_off_is_tagged_p():
    note, _ = _legato_case(render_legato([(0.1, 67), (0.6, 64)], 1.2), 67, 64)
    assert note.tag == "p"


def test_plucked_pair_at_same_pitches_is_not_tagged():
    note, reat = _legato_case(render([(0.1, 64), (0.6, 66)], 1.2), 64, 66)
    assert note.tag is None and len(reat) > 0


def test_legato_envelope_flag_off_matches_flux_only():
    cfg = PipelineConfig(legato_envelope=False)
    notes = _no_pluck_pair(64, 66)
    tag_legato(notes, np.array([]), cfg, None, None, None, np.array([10]))  # re-attack ignored
    assert notes[1].tag == "h"


def test_flux_envelope_disagreement_vetoes_legato():
    """Fail-closed OR-veto: either flux OR envelope re-attack vetoes H/P (no 0.35 auto-tagging)."""
    cfg = PipelineConfig()
    flux_only = _no_pluck_pair(64, 66)
    tag_legato(flux_only, np.array([10]), cfg, None, None, None, np.array([], dtype=int))
    assert flux_only[1].tag is None and flux_only[1].legato_conf is None
    env_only = _no_pluck_pair(64, 66)
    tag_legato(env_only, np.array([], dtype=int), cfg, None, None, None, np.array([10]))
    assert env_only[1].tag is None and env_only[1].legato_conf is None
    both = _no_pluck_pair(64, 66)
    tag_legato(both, np.array([10]), cfg, None, None, None, np.array([10]))
    assert both[1].tag is None and both[1].legato_conf is None


def test_wider_step_allowed_only_on_one_string():
    cfg = PipelineConfig()
    five = _no_pluck_pair(64, 69)  # 5 semitones, same string
    tag_legato(five, np.array([]), cfg, None, PHIN["strings"], PHIN["max_fret"])
    assert five[1].tag == "h"
    six = _no_pluck_pair(64, 70)
    tag_legato(six, np.array([]), cfg, None, PHIN["strings"], PHIN["max_fret"])
    assert six[1].tag is None
    none = _no_pluck_pair(64, 69)  # no string info -> general limit 4
    tag_legato(none, np.array([]), cfg)
    assert none[1].tag is None


def _alternating(pitches: list[int], length: int) -> list[Note]:
    return [Note(i * length, (i + 1) * length, p, 0.7) for i, p in enumerate(pitches)]


def test_trill_run_is_protected_and_short_wobble_is_merged():
    trill = _alternating([64, 65] * 3, 6)  # 6 frames = 70 ms >= trill_min_note_ms
    out = merge_vibrato(trill, np.array([]), PipelineConfig())
    assert [n.pitch for n in out] == [64, 65] * 3 and all(n.tag is None for n in out)
    wobble = _alternating([64, 65] * 3, 3)  # 35 ms notes
    out = merge_vibrato(wobble, np.array([]), PipelineConfig())
    assert len(out) == 1 and out[0].tag == "~"
    out = merge_vibrato(_alternating([64, 65] * 3, 6), np.array([]), PipelineConfig(protect_trills=False))
    assert len(out) == 1 and out[0].tag == "~"


def test_highpass_removes_rumble_keeps_tone():
    t = np.arange(SR * 2) / SR
    rumble, tone = np.sin(2 * np.pi * 20 * t), np.sin(2 * np.pi * 300 * t)
    y = highpass(rumble + tone, SR, 70)
    mid = slice(SR // 2, -SR // 2)
    assert np.abs(y[mid] - tone[mid]).max() < 0.05
    assert PipelineConfig().highpass_hz == 0.0
    assert PipelineConfig.from_overrides({"highpass_hz": "70"}).highpass_hz == 70.0


def test_note_gate_drops_only_quiet_short_notes():
    from melodify.legato import note_gate

    notes = [Note(0, 4, 60, 0.2), Note(10, 30, 62, 0.2), Note(40, 44, 64, 0.8), Note(50, 70, 65, 0.8)]
    kept = note_gate(notes, 0.35, 80, FPS)  # 80 ms = 6.9 frames
    assert [n.pitch for n in kept] == [62, 64, 65]
    assert PipelineConfig().note_gate is False


def test_noi_tuning_preserves_low_d_and_selects_noi_scale():
    noi = resolve("phin", "yai", "noi")
    assert noi["lai"] == "noi" and noi["do_pc"] == 10
    assert noi["range"] == (50, 86)
    assert fold_range([Note(0, 10, 50, 0.8)], *noi["range"])[0].pitch == 50


def test_fold_range_moves_octaves_and_drops_unreachable():
    notes = [Note(0, 5, 40, 0.5), Note(5, 9, 95, 0.5), Note(9, 12, 60, 0.5)]
    out = fold_range(notes, 52, 88)
    assert [n.pitch for n in out] == [52, 83, 60]
    assert fold_range([Note(0, 5, 10, 0.5)], 52, 56) == []  # 58 is the only candidate, above 56


def _frames(**cols: float) -> np.ndarray:
    g = np.zeros((60, 88))
    for pitch, v in cols.items():
        g[:, int(pitch[1:]) - MIDI_OFFSET] = v
    return g


def test_melody_line_picks_one_per_cluster_and_trims_held_note():
    cfg = PipelineConfig()
    out = melody_line([Note(0, 30, 64, 0.8), Note(1, 10, 65, 0.3), Note(20, 30, 67, 0.8)], None, cfg)
    assert [n.pitch for n in out] == [64, 67] and out[0].end == 20
    top = melody_line([Note(0, 10, 60, 0.5), Note(0, 10, 72, 0.5)], None, cfg)  # top-voice bonus
    assert [n.pitch for n in top] == [72]
    assert melody_line([], None, cfg) == []


def _phin_tune(open_shift: int, fretted_shift: int) -> list[Note]:
    pitches = [64, 67, 69, 64, 72, 67, 64, 57, 60, 62, 64, 69, 76, 74, 64, 57]
    return [Note(i * 20, i * 20 + 15, p + (open_shift if p in PHIN["strings"] else fretted_shift), 0.8)
            for i, p in enumerate(pitches)]


def test_semitone_offset_needs_the_open_strings_to_move_too():
    assert [semitone_offset(_phin_tune(k, k), PHIN) for k in range(-3, 4)] == list(range(-3, 4))
    assert [semitone_offset(_phin_tune(0, k), PHIN) for k in range(-3, 4)] == [0] * 7  # another key, standard tuning
    assert semitone_offset(_phin_tune(1, 1)[:11], PHIN) == 0  # too little to tell


def test_shift_bins_moves_down_or_up_and_leaves_silence():
    m = np.array([[1, 2, 3, 4]])
    assert shift_bins(m, 1).tolist() == [[2, 3, 4, 0]] and shift_bins(m, -2).tolist() == [[0, 0, 1, 2]]


def _pair_notes() -> list[Note]:
    return [Note(0, 10, 64, 0.9), Note(2, 12, 76, 0.7), Note(20, 30, 67, 0.8)]


def test_octave_pairs_off_matches_plain_melody_line():
    out = melody_line(_pair_notes(), PHIN["scale_pcs"], PipelineConfig(), _frames(p76=0.8), PHIN)
    assert [n.pitch for n in out] == [64, 67] and not any(n.pair for n in out)


def test_octave_pairs_on_keeps_both_voices():
    cfg = PipelineConfig(octave_pairs=True)
    act, onset = _frames(p64=0.8, p76=0.8), _frames(p76=0.7)  # both sound; 76 has its own pluck
    out = melody_line(_pair_notes(), PHIN["scale_pcs"], cfg, act, PHIN, onset)
    assert [(n.pitch, n.pair) for n in out] == [(64, False), (76, True), (67, False)]
    assert out[1].start == out[0].start and out[1].end <= 20 and out[0].paired
    lonely = melody_line(_pair_notes(), PHIN["scale_pcs"], cfg, _frames(p64=0.8, p76=0.1), PHIN, onset)
    assert [n.pitch for n in lonely] == [64, 67]  # no activation
    quiet = _pair_notes()
    quiet[1].amp = 0.4  # < 0.6 x 0.9
    assert [n.pitch for n in melody_line(quiet, PHIN["scale_pcs"], cfg, act, PHIN, onset)] == [64, 67]
    loose = PipelineConfig(octave_pairs=True, pair_harmonic_check=False)  # Wave 1 behaviour
    assert len(melody_line(_pair_notes(), PHIN["scale_pcs"], loose, _frames(p76=0.8), PHIN)) == 3


def test_octave_pair_harmonic_check():
    cfg = PipelineConfig(octave_pairs=True)

    def run(act: np.ndarray, onset: np.ndarray | None, notes: list[Note] | None = None) -> list[int]:
        return [n.pitch for n in melody_line(notes or _pair_notes(), PHIN["scale_pcs"], cfg, act, PHIN, onset)]

    # high partner with no pluck of its own = the low note's 2nd harmonic
    assert run(_frames(p64=0.8, p76=0.8), _frames()) == [64, 67]
    # high partner far weaker than the low note = 2nd harmonic (0.35 < 0.5 x 0.9)
    assert run(_frames(p64=0.9, p76=0.35), _frames(p76=0.7)) == [64, 67]
    # without an onset posteriorgram only the salience tests apply
    assert run(_frames(p64=0.8, p76=0.8), None) == [64, 76, 67]
    # low partner much weaker than the melody note = sub-harmonic ghost (0.35 < 0.5 x 0.9)
    low = [Note(0, 10, 69, 0.9), Note(1, 10, 57, 0.6), Note(20, 30, 67, 0.8)]
    assert run(_frames(p69=0.9, p57=0.35), _frames(), low) == [69, 67]
    assert run(_frames(p69=0.9, p57=0.7), _frames(), low) == [69, 57, 67]  # low partner needs no onset
    # partner starting 3 frames (35 ms) after the melody note is not struck together
    late = [Note(0, 10, 69, 0.9), Note(3, 10, 57, 0.7), Note(20, 30, 67, 0.8)]
    assert run(_frames(p69=0.9, p57=0.7), _frames(), late) == [69, 67]


def test_octave_pair_on_drone_pitch_needs_model_onset():
    cfg = PipelineConfig(octave_pairs=True)

    def notes() -> list[Note]:
        return [Note(0, 10, 64, 0.9), Note(0, 10, 52, 0.8)]

    act = _frames(p52=0.9, p64=0.9)
    assert len(melody_line(notes(), PHIN["scale_pcs"], cfg, act, PHIN)) == 1
    onset = _frames(p52=0.9)
    assert len(melody_line(notes(), PHIN["scale_pcs"], cfg, act, PHIN, onset)) == 2


def test_octave_pair_needs_two_playable_strings():
    cfg = PipelineConfig(octave_pairs=True)
    out = melody_line([Note(0, 10, 76, 0.9), Note(0, 10, 88, 0.8)], None, cfg, _frames(p88=0.9), PHIN)
    assert len(out) == 1  # 88 is above the top string's 17th fret


def test_octave_fix_lowers_lone_harmonic_and_ignores_pairs():
    cfg = PipelineConfig()
    g = _frames(p72=1.0, p60=1.0)
    out = octave_fix([Note(0, 5, 60, 0.8), Note(10, 15, 72, 0.8)], g, 52, cfg)
    assert out[1].pitch == 60
    # A pair partner is never a melodic neighbour...
    partner = Note(6, 9, 70, 0.8, pair=True)
    out = octave_fix([Note(0, 5, 60, 0.8), partner, Note(10, 15, 72, 0.8)], g, 52, cfg)
    assert out[2].pitch == 60 and partner.pitch == 70
    # ...and neither pair member is moved.
    a, b = Note(10, 15, 72, 0.8, paired=True), Note(10, 15, 84, 0.8, pair=True)
    octave_fix([Note(0, 5, 60, 0.8), a, b], _frames(p72=1.0, p60=1.0, p84=1.0), 52, cfg)
    assert (a.pitch, b.pitch) == (72, 84)


def test_drone_filter_keeps_pair_members():
    n = Note(0, 400, 52, 0.5, pair=True)
    kept = drone_filter([n, Note(0, 20, 60, 0.8)], {52}, PipelineConfig())
    assert n in kept


def test_scale_snap_moves_weak_out_of_scale_note_to_better_neighbour():
    cfg = PipelineConfig()
    g = _frames(p64=0.9, p66=0.2)
    weak, strong = Note(0, 5, 65, 0.3), Note(5, 9, 65, 0.9)
    scale_snap([weak, strong], g, PHIN["scale_pcs"], cfg)
    assert weak.pitch == 64 and strong.pitch == 65  # confident notes are left alone
    keep = Note(0, 5, 65, 0.3)
    scale_snap([keep], g, None, cfg)
    assert keep.pitch == 65


def test_double_stop_synth_has_both_octaves():
    y = render_double_stop(0.0, 57, 1.0, 1.0)
    spec = np.abs(np.fft.rfft(y))
    f = np.fft.rfftfreq(len(y), 1 / SR)

    def peak(midi: int) -> float:
        hz = 440 * 2 ** ((midi - 69) / 12)
        return float(spec[(f > hz * 0.98) & (f < hz * 1.02)].max())

    assert peak(57) > 5 * np.median(spec) and peak(69) > 5 * np.median(spec)


# ---------------------------------------------------------------- legato v2: short-hop transients, slide veto & 2-4 note chains

import importlib.util  # noqa: E402

from melodify.legato import (  # noqa: E402
    extract_transient_features,
    is_slide_transition,
    pick_attack_probability,
    valid_chain_strings,
)
from melodify.pipeline import _refine_starts, transcribe  # noqa: E402
from melodify.synth import render_legato_chain, write_wav  # noqa: E402
from melodify.tremolo import group_legato_chains  # noqa: E402


def test_valid_chain_strings_checks_single_string_and_ergonomic_reach():
    strings, mf = PHIN["strings"], PHIN["max_fret"]
    # Open E4 (64) -> F#4 (66) -> A4 (69): frets [0, 2, 5] on string 0
    assert 0 in valid_chain_strings([64, 66, 69], strings, mf, max_reach=5)
    # Fretted chain [66, 69, 71]: frets [2, 5, 7], fretted span = 5 <= 5
    assert valid_chain_strings([66, 69, 71], strings, mf, max_reach=5)
    # Fretted span exceeds 5 frets: [66, 69, 72] -> frets [2, 5, 8], span 6 > 5
    assert valid_chain_strings([66, 69, 72], strings, mf, max_reach=5) == []
    # Open string + fretted cluster [64, 67, 71] -> frets [0, 3, 7]: steps 3, 4 and fretted span 4 <= 5
    assert 0 in valid_chain_strings([64, 67, 71], strings, mf, max_reach=5)
    # Step > max_reach rejected
    assert valid_chain_strings([64, 71], strings, mf, max_reach=5) == []
    # Pitch outside fretboard rejected
    assert valid_chain_strings([88, 90], strings, mf, max_reach=5) == []


def test_is_slide_transition_distinguishes_glide_from_clean_hp():
    contour = np.zeros((30, 264), dtype=float)
    # Clean hammer-on 64 -> 67 at frame 10 (jumps directly, 0 intermediate frames)
    b64 = (64 - MIDI_OFFSET) * 3 + 1
    b67 = (67 - MIDI_OFFSET) * 3 + 1
    contour[:10, b64] = 0.9
    contour[10:, b67] = 0.9
    assert not is_slide_transition(contour, 10, 10, 64, 67)

    # Smooth slide 64 -> 67 gliding through 6 intermediate frames
    slide = np.zeros((30, 264), dtype=float)
    slide[:7, b64] = 0.9
    for k, f in enumerate(range(7, 13)):  # 6 frames gliding smoothly from 64.5 to 66.5
        slide[f, b64 + 1 + k] = 0.9
    slide[13:, b67] = 0.9
    assert is_slide_transition(slide, 9, 11, 64, 67)

    # Slide veto blocks tag_legato even with zero flux/onset
    notes = [Note(0, 9, 64, 0.8), Note(11, 22, 67, 0.8)]
    tag_legato(notes, np.array([]), PipelineConfig(), None, PHIN["strings"], PHIN["max_fret"], contour=slide)
    assert notes[1].tag is None


def test_pick_attack_probability_separates_plucked_from_legato():
    y_pluck = render([(0.2, 64), (0.6, 66), (1.0, 69)], 1.4)
    feats_p = extract_transient_features(y_pluck, SR)
    p1, cues1 = pick_attack_probability(feats_p, 600.0, 600.0, onset_val=0.8)
    p2, cues2 = pick_attack_probability(feats_p, 1000.0, 1000.0, onset_val=0.8)
    assert p1 >= 0.70 and cues1["strong_hf_click"] is True
    assert p2 >= 0.70 and cues2["strong_hf_click"] is True

    y_leg = render_legato_chain([64, 66, 69, 67], step_s=0.10, start_s=0.3)
    feats_l = extract_transient_features(y_leg, SR)
    for t_ms in (400.0, 500.0, 600.0):
        p_leg, cues_l = pick_attack_probability(feats_l, t_ms, t_ms, onset_val=0.95)
        assert p_leg < 0.30 and cues_l["strong_hf_click"] is False


def test_melody_line_preserves_sequential_fast_legato_steps():
    """Overlap-aware melody_line must NOT delete sequential 30-45 ms legato steps."""
    cfg = PipelineConfig(cluster_ms=50.0)
    # 35 ms (3 frames) sequential steps: start_diff = 35 ms (<= 50 ms, > 25 ms), overlap = 0
    chain = [Note(0, 3, 64, 0.8), Note(3, 6, 66, 0.8), Note(6, 9, 69, 0.8), Note(9, 25, 67, 0.8)]
    kept = melody_line(chain, PHIN["scale_pcs"], cfg)
    assert [n.pitch for n in kept] == [64, 66, 69, 67]


def test_merge_vibrato_protects_3note_mordent_and_skips_tremolo():
    cfg = PipelineConfig()
    # 3-note mordent (>= 30 ms each) -> preserved for legato tagging, not collapsed to ~
    mordent = [Note(0, 4, 64, 0.8), Note(4, 8, 65, 0.8), Note(8, 12, 64, 0.8)]
    out = merge_vibrato(mordent, np.array([]), cfg)
    assert len(out) == 3 and all(n.tag is None for n in out)
    # Tremolo note with bends is never overwritten with ~
    trem = Note(0, 60, 64, 0.8, bends=[(-2 if i % 4 < 2 else 2) for i in range(40)], tremolo=True, tremolo_conf=0.9)
    out_t = merge_vibrato([trem], np.array([]), cfg)
    assert out_t[0].tag is None and out_t[0].tremolo is True


def test_refine_starts_skips_legato_followers_and_preserves_tremolo():
    cfg = PipelineConfig(onset_refine_ms=40.0)
    notes = [
        Note(0, 10, 64, 0.8),
        Note(10, 20, 66, 0.8, tag="h", legato_conf=0.85),
        Note(20, 30, 69, 0.8, tag="h", legato_conf=0.85),
        Note(40, 100, 67, 0.8, tremolo=True, tremolo_conf=0.9, tremolo_rate_hz=12.0, tremolo_strokes=8),
    ]
    starts = [0.300, 0.400, 0.500, 0.700]
    ends = [0.400, 0.500, 0.600, 1.400]
    # Strong nearby attacks right next to every note
    attacks = (np.array([0.285, 0.415, 0.520, 0.725]), np.array([9.0, 9.0, 9.0, 9.0]))
    refined = _refine_starts(notes, starts, ends, attacks, cfg, "phin")
    assert refined[0] == pytest.approx(0.285)  # plucked anchor refined
    assert refined[1] == pytest.approx(0.400)  # h follower NOT snapped
    assert refined[2] == pytest.approx(0.500)  # h follower NOT snapped
    assert refined[3] == pytest.approx(0.700)  # tremolo start preserved
    assert ends[3] == pytest.approx(1.400)     # tremolo end preserved


def test_pure_plucked_audio_has_zero_false_positive_hp(tmp_path):
    if importlib.util.find_spec("basic_pitch") is None:
        pytest.skip("basic-pitch not installed")
    melody = [64, 67, 69, 72, 69, 67, 64, 62, 60, 62, 64, 67]
    wav = tmp_path / "pure_plucked.wav"
    write_wav(wav, render([(0.4 + 0.28 * i, m) for i, m in enumerate(melody)], 4.2, drone=[52], drone_gain=0.3))
    res = transcribe(wav, "phin", "yai")
    hp_events = [e for e in res.events if e.legato_marker in ("h", "p")]
    assert hp_events == [], f"expected 0 FP H/P on plucked notes, got {hp_events}"


@pytest.mark.parametrize(
    "pitches,expected_markers",
    [
        ([64, 66], [None, "h"]),
        ([64, 66, 69], [None, "h", "h"]),
        ([64, 66, 69, 67], [None, "h", "h", "p"]),
    ],
)
def test_synthetic_legato_chains_2_3_4_notes_end_to_end(tmp_path, pitches, expected_markers):
    if importlib.util.find_spec("basic_pitch") is None:
        pytest.skip("basic-pitch not installed")
    wav = tmp_path / f"chain_{len(pitches)}.wav"
    y = render_legato_chain(pitches, step_s=0.11, start_s=0.3, tail_s=0.45)
    write_wav(wav, y)
    res = transcribe(wav, "phin", "yai")
    assert [e.midi_pitch for e in res.events] == pitches
    assert [e.legato_marker for e in res.events] == expected_markers
    assert all(e.legato_group_id == 1 for e in res.events)
    assert all(e.legato_cluster is True for e in res.events)
    for e in res.events[1:]:
        assert e.legato_confidence is not None and e.legato_confidence >= 0.70
        assert e.legato_source == "ai"
    # Verify starts remain strictly monotonic and close to true 110 ms steps (not corrupted by _refine_starts)
    steps_ms = [b.start_ms - a.start_ms for a, b in zip(res.events, res.events[1:])]
    assert all(70 <= step <= 160 for step in steps_ms), steps_ms


def test_group_legato_chains_assigns_ids_and_cluster_flag():
    # Rapid 3-note chain (80 ms steps, beat 500 ms) + slow 2-note chain (250 ms step)
    notes = [
        Note(0, 7, 64, 0.8),
        Note(7, 14, 66, 0.8, tag="h", legato_conf=0.85),
        Note(14, 30, 69, 0.8, tag="h", legato_conf=0.85),
        Note(50, 72, 67, 0.8),
        Note(72, 95, 64, 0.8, tag="p", legato_conf=0.85),
    ]
    group_legato_chains(notes, beat_ms=500.0)
    assert [n.legato_group_id for n in notes] == [1, 1, 1, 2, 2]
    assert [n.legato_cluster for n in notes] == [True, True, True, None, None]
