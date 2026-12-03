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
from melodify.profiles import resolve

PHIN = resolve("phin", "yai", None)  # strings E4 A3 E3, max_fret 17


def test_same_string_helper():
    strings, mf = PHIN["strings"], PHIN["max_fret"]
    assert strings == [64, 57, 52] and mf == 17
    assert same_string(64, 66, strings, mf)
    assert same_string(66, 64, strings, mf)  # order does not matter
    assert same_string(52, 69, strings, mf)  # E3 open .. fret 17
    assert not same_string(50, 52, strings, mf)  # below the lowest open string
    assert not same_string(80, 83, strings, mf)  # E4 + 17 = A5 (81) is the top
    assert same_string(79, 81, strings, mf)
    assert not same_string(60, 62, [60], 1)  # fret 2 does not exist


def _no_pluck_pair(a: int, b: int) -> list[Note]:
    return [Note(0, 10, a, 0.8), Note(10, 20, b, 0.8)]


def test_tag_legato_skips_impossible_pairs():
    cfg = PipelineConfig()
    gram = np.zeros((40, 88))
    # Playable on one string -> tagged as before.
    ok = _no_pluck_pair(64, 66)
    tag_legato(ok, np.array([]), cfg, gram, PHIN["strings"], PHIN["max_fret"])
    assert ok[1].tag == "h" and ok[1].legato_conf is not None
    # 81 -> 83: no phin string reaches 83, so no hammer-on.
    high = _no_pluck_pair(81, 83)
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

from melodify.legato import energy_envelope, highpass, reattack_frames  # noqa: E402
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
)
from melodify.synth import SR, render, render_double_stop, render_legato  # noqa: E402


def _legato_case(y: np.ndarray, a: int, b: int, change_s: float = 0.6):
    """Notes a -> b around `change_s`, flux/envelope evidence from the audio, then tag_legato."""
    cfg = PipelineConfig()
    f = round(change_s * FPS)
    notes = [Note(f - 40, f, a, 0.8), Note(f, f + 40, b, 0.8)]
    times = np.arange(int(len(y) / 256) + 1) * 256 / SR
    onsets = np.searchsorted(times, flux_onsets(y, SR, cfg, flux_envelope(y, SR, cfg)) * 256 / SR)
    reat = reattack_frames(energy_envelope(y, SR), times, SR, cfg.reattack_db)
    return tag_legato(notes, onsets, cfg, None, PHIN["strings"], PHIN["max_fret"], reat)[1], reat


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


def test_flux_envelope_disagreement_tags_with_low_confidence():
    cfg = PipelineConfig()
    notes = _no_pluck_pair(64, 66)
    tag_legato(notes, np.array([10]), cfg, None, None, None, np.array([], dtype=int))  # flux only
    assert notes[1].tag == "h" and notes[1].legato_conf == 0.35
    both = _no_pluck_pair(64, 66)
    tag_legato(both, np.array([10]), cfg, None, None, None, np.array([10]))
    assert both[1].tag is None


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
