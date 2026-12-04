from melodify.events import PitchContourEvent, TranscriptionResult
from melodify.scoring import aggregate, score_clip
from melodify.truth import parse_truth_text

TONIC = 57  # ด = A3


def result(notes, start=0.0, step=0.5, tags=None, root=None):
    """notes: list of MIDI pitches at regular times."""
    evs = []
    for i, m in enumerate(notes):
        s = int((start + i * step) * 1000)
        evs.append(PitchContourEvent(s, s + 300, m, 0.9, (tags or {}).get(i)))
    return TranscriptionResult(evs, detected_root_midi=root)


SEQ = "instrument: phin\n---\nด ร ม ซ ล ด'"
REL = [0, 2, 4, 7, 9, 12]


def test_sequence_perfect_any_key():
    truth = parse_truth_text(SEQ, "s")
    for tonic in (50, 57, 64):
        s = score_clip(truth, result([tonic + r for r in REL]))
        assert s.mode == "sequence"
        assert s.counts.correct == 6 and s.counts.f1 == 1.0 and s.counts.ner == 0
        assert s.shift == tonic


def test_sequence_errors_classified():
    truth = parse_truth_text(SEQ, "s")
    # ร -> octave up, ม missing, extra note inserted after ซ, ด' -> wrong pitch
    pred = [TONIC + 0, TONIC + 14, TONIC + 7, TONIC + 1, TONIC + 9, TONIC + 11]
    c = score_clip(truth, result(pred)).counts
    assert (c.correct, c.octave, c.missing, c.extra, c.wrong_pitch) == (3, 1, 1, 1, 1)
    assert c.n_truth == 6 and c.n_pred == 6
    assert abs(c.ner - 4 / 6) < 1e-9


def test_drone_extras_counted():
    truth = parse_truth_text("drone: E4 A3\n---\nด ร ม", "d")
    pred = [TONIC, 64, TONIC + 2, 64, TONIC + 4]  # E4 drone leaking between melody notes
    c = score_clip(truth, result(pred)).counts
    assert c.correct == 3 and c.extra == 2 and c.drone_extra == 2


def test_timed_perfect_and_onset_tolerance():
    truth = parse_truth_text("tonic: A3\nbpm: 120\ngrid: 1\n---\nด ร ม ซ", "t")
    rel = [0, 2, 4, 7]
    ok = score_clip(truth, result([TONIC + r for r in rel], start=0.03, step=0.5)).counts
    assert ok.correct == 4 and ok.f1 == 1.0
    late = score_clip(truth, result([TONIC + r for r in rel], start=0.08, step=0.5)).counts
    assert late.correct == 0 and late.missing == 4 and late.extra == 4


def test_timed_wrong_key_counts_as_wrong():
    truth = parse_truth_text("tonic: A3\nbpm: 120\n---\nด ร ม", "t")
    c = score_clip(truth, result([TONIC + 1 + r for r in (0, 2, 4)])).counts
    assert c.correct == 0 and c.wrong_pitch == 3


def test_timed_octave():
    truth = parse_truth_text("tonic: A3\nbpm: 120\n---\nด ร ม", "t")
    c = score_clip(truth, result([TONIC, TONIC + 14, TONIC + 4])).counts
    assert (c.correct, c.octave) == (2, 1)
    assert c.octave_rate == 1 / 3


def test_tags_and_key():
    truth = parse_truth_text("tonic: A3\n---\nด ร(h) ม(~)", "k")
    s = score_clip(truth, result([TONIC, TONIC + 2, TONIC + 4], tags={1: "h", 2: "p"}, root=69))
    assert s.counts.tag_total == 2 and s.counts.tag_correct == 1
    assert s.key_ok is True


def test_empty_prediction():
    truth = parse_truth_text(SEQ, "s")
    c = score_clip(truth, result([])).counts
    assert c.missing == 6 and c.f1 == 0.0


def test_aggregate_and_gate():
    truth = parse_truth_text(SEQ, "s")
    good = score_clip(truth, result([TONIC + r for r in REL]))
    bad = score_clip(truth, result([TONIC + r for r in REL[:3]]))
    total = aggregate([good, bad])
    assert total.n_truth == 12 and total.correct == 9
    assert total.precision == 1.0 and total.recall == 0.75
    assert not total.passes_gate()
    assert aggregate([good]).passes_gate()


# ---- chords / double-stops and hammer-on / pull-off metrics

from pathlib import Path

import pytest

from melodify.scoring import Counts
from melodify.truth import load_truth

TRUTH_DIR = Path(__file__).resolve().parents[2] / "eval" / "truth"


def events_at(spec):
    """spec: list of (start_s, midi, legato_marker)."""
    return TranscriptionResult([
        PitchContourEvent(int(s * 1000), int(s * 1000) + 300, m, 0.9, tag) for s, m, tag in spec
    ])


TIMED = "tonic: A3\nbpm: 120\ngrid: 1\nhp_annotated: yes\n---\n"


def test_chord_second_voice_is_not_counted_as_extra():
    # Arrange: truth has a double-stop on beat 2; prediction has both voices
    truth = parse_truth_text(TIMED + "ด ม+ม' ซ", "c")
    pred = events_at([(0.0, 57, None), (0.5, 61, None), (0.5, 73, None), (1.0, 64, None)])
    # Act
    c = score_clip(truth, pred).counts
    # Assert
    assert (c.n_truth, c.correct, c.extra, c.missing) == (4, 4, 0, 0)


def test_chord_with_one_voice_missing_is_one_missing_not_extra():
    truth = parse_truth_text(TIMED + "ด ม+ม' ซ", "c")
    pred = events_at([(0.0, 57, None), (0.5, 61, None), (1.0, 64, None)])
    c = score_clip(truth, pred).counts
    assert (c.correct, c.missing, c.extra) == (3, 1, 0)


def test_chord_member_one_octave_off_is_an_octave_error():
    truth = parse_truth_text(TIMED + "ด ม+ม' ซ", "c")
    pred = events_at([(0.0, 57, None), (0.5, 61, None), (0.5, 61, None), (1.0, 64, None)])
    c = score_clip(truth, pred).counts
    assert (c.correct, c.octave, c.extra) == (3, 1, 0)


def test_chord_prediction_outside_tolerance_is_not_matched_as_chord():
    truth = parse_truth_text(TIMED + "ด ม+ม' ซ", "c")
    pred = events_at([(0.0, 57, None), (0.5, 61, None), (0.62, 73, None), (1.0, 64, None)])
    c = score_clip(truth, pred).counts
    assert c.correct == 3 and c.missing == 1 and c.extra == 1


def test_without_chords_the_score_matches_plain_timed_matching():
    # Arrange: every existing truth file, made timed, against a deterministic imperfect prediction
    from melodify.scoring import _timed_pairs, _timed_pairs_with_chords

    for f in sorted(TRUTH_DIR.glob("*.txt")):
        clip = parse_truth_text("bpm: 120\ngrid: 1\ntonic: A3\n" + f.read_text(encoding="utf-8-sig"), f.stem)
        if not clip.timed:
            continue
        spec = [(n.onset_s + (0.02 if i % 5 == 0 else 0.0), 57 + n.rel + (12 if i % 11 == 5 else 0), None)
                for i, n in enumerate(clip.notes) if i % 7 != 3]
        events = sorted(events_at(spec).events, key=lambda e: (e.start_ms, e.midi_pitch))
        # Act / Assert
        assert _timed_pairs_with_chords(clip, events, 57) == _timed_pairs(clip, events, 57), f.name


def test_existing_truth_files_have_no_hp_metrics_without_the_header():
    for f in sorted(TRUTH_DIR.glob("*.txt")):
        clip = load_truth(f)
        if clip.hp_annotated:
            continue
        pred = events_at([(i * 0.4, 57 + n.rel, n.tag) for i, n in enumerate(clip.notes)])
        c = score_clip(clip, pred).counts
        assert (c.hp_tp, c.hp_fp, c.hp_fn) == (0, 0, 0), f.name
        assert c.hp_precision is None and c.hp_recall is None and c.hp_f1 is None


def test_hp_correct_direction_is_true_positive():
    truth = parse_truth_text(TIMED + "ด ร(h) ม ร(p)", "h")
    pred = events_at([(0.0, 57, None), (0.5, 59, "h"), (1.0, 61, None), (1.5, 59, "p")])
    c = score_clip(truth, pred).counts
    assert (c.hp_tp, c.hp_fp, c.hp_fn) == (2, 0, 0)
    assert c.hp_precision == c.hp_recall == c.hp_f1 == 1.0


def test_hp_wrong_direction_is_both_false_positive_and_false_negative():
    truth = parse_truth_text(TIMED + "ด ร(h) ม", "h")
    pred = events_at([(0.0, 57, None), (0.5, 59, "p"), (1.0, 61, None)])
    c = score_clip(truth, pred).counts
    assert (c.hp_tp, c.hp_fp, c.hp_fn) == (0, 1, 1)
    assert c.hp_f1 == 0.0
    assert c.tag_accuracy == 0.0  # existing metric unchanged


def test_hp_on_wrong_pitch_note_does_not_count_as_match():
    truth = parse_truth_text(TIMED + "ด ร(h) ม", "h")
    pred = events_at([(0.0, 57, None), (0.5, 60, "h"), (1.0, 61, None)])
    c = score_clip(truth, pred).counts
    assert (c.hp_tp, c.hp_fp, c.hp_fn) == (0, 1, 1)


def test_hp_spurious_prediction_on_unmarked_note_is_false_positive_and_vibrato_is_ignored():
    truth = parse_truth_text(TIMED + "ด ร ม(~) ซ", "h")
    pred = events_at([(0.0, 57, "h"), (0.5, 59, None), (1.0, 61, "~"), (1.5, 64, None)])
    c = score_clip(truth, pred).counts
    assert (c.hp_tp, c.hp_fp, c.hp_fn) == (0, 1, 0)
    assert c.hp_precision == 0.0 and c.hp_recall is None


def test_hp_counts_add_and_summary_reports_them():
    a = Counts(hp_tp=2, hp_fp=1, hp_fn=1)
    b = Counts(hp_tp=1, hp_fp=0, hp_fn=2)
    total = a + b
    s = total.summary()
    assert (total.hp_tp, total.hp_fp, total.hp_fn) == (3, 1, 3)
    assert s["hp_precision"] == 0.75 and s["hp_recall"] == 0.5 and s["hp_f1"] == 0.6


# ---- events: optional part / voice_role

def test_event_json_omits_part_and_voice_role_when_unset():
    result = TranscriptionResult([PitchContourEvent(0, 100, 60)])
    event = result.to_json()["events"][0]
    assert "part" not in event and "voice_role" not in event


def test_event_json_roundtrips_part_and_voice_role():
    result = TranscriptionResult([PitchContourEvent(0, 100, 60, part=1, voice_role="pair")])
    data = result.to_json()
    assert data["events"][0]["part"] == 1 and data["events"][0]["voice_role"] == "pair"
    back = TranscriptionResult.from_json(data).events[0]
    assert (back.part, back.voice_role) == (1, "pair")


@pytest.mark.parametrize("kwargs", [{"part": -1}, {"part": 1.5}, {"part": True}, {"voice_role": "lead"}])
def test_event_rejects_bad_part_or_voice_role(kwargs):
    with pytest.raises(ValueError):
        PitchContourEvent(0, 100, 60, **kwargs)


# ---- Wave 0: H/P certainty, legato chains, tremolo, bar density, synth & history upgrade


def test_hp_sure_precision_recall_and_fp_rates():
    from melodify.scoring import LEGATO_SURE_CONF

    assert LEGATO_SURE_CONF == 0.70
    truth = parse_truth_text(TIMED + "ด ร(h) ม ซ ล(p)", "hp-sure")
    pred = TranscriptionResult([
        PitchContourEvent(0, 300, 57, 0.9, None),                                # TN
        PitchContourEvent(500, 800, 59, 0.9, "h", legato_confidence=0.85),       # sure TP
        PitchContourEvent(1000, 1300, 61, 0.9, "h", legato_confidence=0.45),     # unsure FP (not sure)
        PitchContourEvent(1500, 1800, 64, 0.9, "h", legato_confidence=0.75),     # sure FP
        PitchContourEvent(2000, 2300, 66, 0.9, "p", legato_confidence=0.60),     # unsure TP -> sure FN
    ])
    c = score_clip(truth, pred).counts
    assert (c.hp_tp, c.hp_fp, c.hp_fn, c.hp_tn) == (2, 2, 0, 1)
    assert c.hp_fp_rate == pytest.approx(2 / 3)
    assert (c.hp_sure_tp, c.hp_sure_fp, c.hp_sure_fn, c.hp_sure_tn) == (1, 1, 1, 2)
    assert c.hp_sure_precision == pytest.approx(0.5)
    assert c.hp_sure_recall == pytest.approx(0.5)
    assert c.hp_sure_fp_rate == pytest.approx(1 / 3)
    s = c.summary()
    assert s["hp_sure_precision"] == 0.5
    assert s["hp_sure_recall"] == 0.5
    assert s["hp_sure_fp_rate"] == round(1 / 3, 4)
    assert s["hp_fp_rate"] == round(2 / 3, 4)


def test_chain_exact_f1_and_len3_4_recall():
    # Clip 1: one 3-note chain (matched) + one 2-note chain (matched)
    truth1 = parse_truth_text(TIMED + "ด ร(h) ม(h) ซ ล(p)", "ch1")
    pred1 = events_at([
        (0.0, 57, None), (0.5, 59, "h"), (1.0, 61, "h"),
        (1.5, 64, None), (2.0, 66, "p"),
    ])
    c1 = score_clip(truth1, pred1).counts
    assert c1.chain_exact_f1 == 1.0
    assert c1.chain_len3_4_recall == 1.0

    # Clip 2: one 4-note chain broken into a 2-note chain in prediction
    truth2 = parse_truth_text(TIMED + "ด ร(h) ม(h) ร(p)", "ch2")
    pred2 = events_at([
        (0.0, 57, None), (0.5, 59, "h"), (1.0, 61, None), (1.5, 59, None),
    ])
    c2 = score_clip(truth2, pred2).counts
    assert (c2.chain_tp, c2.chain_fp, c2.chain_fn) == (0, 1, 1)
    assert c2.chain_exact_f1 == 0.0
    assert c2.chain_len3_4_recall == 0.0

    # Aggregate across both clips: 2 matched chains, 1 FP, 1 FN; 1 of 2 len3-4 chains recalled
    total = c1 + c2
    assert total.chain_exact_f1 == pytest.approx(4 / 6)
    assert total.chain_len3_4_recall == pytest.approx(0.5)


def test_tremolo_metrics_and_false_collapse_rate():
    def tr_event(start_ms, end_ms, pitch, tremolo=False):
        return PitchContourEvent(
            start_ms=start_ms,
            end_ms=end_ms,
            midi_pitch=pitch,
            confidence=0.9,
            tremolo=True if tremolo else None,
        )

    header = "tonic: A3\nbpm: 120\ngrid: 1\ntremolo_annotated: yes\n---\n"
    truth = parse_truth_text(header + "ด ร(tr) ม ซ", "tr1")

    # Perfect tremolo prediction
    pred_ok = TranscriptionResult([
        tr_event(0, 400, 57, False),
        tr_event(500, 900, 59, True),
        tr_event(1000, 1400, 61, False),
        tr_event(1500, 1900, 64, False),
    ])
    c_ok = score_clip(truth, pred_ok).counts
    assert c_ok.tremolo_precision == 1.0
    assert c_ok.tremolo_recall == 1.0
    assert c_ok.tremolo_f1 == 1.0
    assert c_ok.tremolo_false_collapse_rate == 0.0

    # Missed true tremolo + false collapse on a non-tremolo note
    pred_bad = TranscriptionResult([
        tr_event(0, 400, 57, False),
        tr_event(500, 900, 59, False),
        tr_event(1000, 1400, 61, True),
        tr_event(1500, 1900, 64, False),
    ])
    c_bad = score_clip(truth, pred_bad).counts
    assert c_bad.tremolo_precision == 0.0
    assert c_bad.tremolo_recall == 0.0
    assert c_bad.tremolo_f1 == 0.0
    assert c_bad.tremolo_false_collapse_rate == pytest.approx(1 / 3)

    # Without the tremolo_annotated header, (tr) marks only give recall (tp/fn):
    # unmarked notes are not known negatives, so no fp / tn / false-collapse.
    truth_implicit = parse_truth_text("tonic: A3\nbpm: 120\n---\nด ร(tr) ม", "tr2")
    c_imp = score_clip(truth_implicit, TranscriptionResult([
        tr_event(0, 400, 57, False),
        tr_event(500, 900, 59, True),
        tr_event(1000, 1400, 61, False),
    ])).counts
    assert (c_imp.tremolo_tp, c_imp.tremolo_fn) == (1, 0)
    assert c_imp.tremolo_recall == 1.0
    assert c_imp.tremolo_false_collapse_rate is None

    # Legacy clip without tremolo_annotated and without (tr) leaves all tremolo metrics None
    legacy = parse_truth_text("tonic: A3\nbpm: 120\n---\nด ร ม", "legacy")
    c_leg = score_clip(legacy, pred_ok).counts
    assert c_leg.tremolo_precision is None
    assert c_leg.tremolo_recall is None
    assert c_leg.tremolo_f1 is None
    assert c_leg.tremolo_false_collapse_rate is None


def test_unannotated_tremolo_clip_counts_only_recall_never_false_positives():
    # Arrange: (tr) marks but no tremolo_annotated header; prediction marks every note tremolo
    truth = parse_truth_text("tonic: A3\nbpm: 120\n---\nด ร(tr) ม ซ(tr)", "tr-unann")
    pred = TranscriptionResult([
        PitchContourEvent(0, 400, 57, 0.9, tremolo=True),     # unmarked note: not a known negative
        PitchContourEvent(500, 900, 59, 0.9, tremolo=True),   # TP
        PitchContourEvent(1000, 1400, 61, 0.9, tremolo=True), # unmarked note: not a known negative
        PitchContourEvent(1500, 1900, 64, 0.9, tremolo=None), # FN
        PitchContourEvent(2500, 2900, 50, 0.9, tremolo=True), # extra event
    ])
    # Act
    c = score_clip(truth, pred).counts
    # Assert
    assert (c.tremolo_tp, c.tremolo_fn) == (1, 1)
    assert (c.tremolo_fp, c.tremolo_tn, c.tremolo_false_collapse, c.tremolo_fp_extra) == (0, 0, 0, 0)
    assert c.tremolo_recall == pytest.approx(0.5)
    assert c.tremolo_false_collapse_rate is None


def test_empty_prediction_on_annotated_clip_gives_no_fp_rates():
    # Arrange: fully annotated clip, nothing predicted -> no truth note is matched
    header = "tonic: A3\nbpm: 120\ngrid: 1\nhp_annotated: yes\ntremolo_annotated: yes\n---\n"
    truth = parse_truth_text(header + "ด ร(h) ม(tr) ซ ล(p)", "empty")
    # Act
    c = score_clip(truth, TranscriptionResult([])).counts
    # Assert: missing notes are not true negatives
    assert (c.hp_tn, c.hp_sure_tn, c.tremolo_tn) == (0, 0, 0)
    assert c.hp_fp_rate is None
    assert c.hp_sure_fp_rate is None
    assert c.tremolo_false_collapse_rate is None
    s = c.summary()
    assert s["hp_fp_rate"] is None and s["hp_sure_fp_rate"] is None and s["tremolo_false_collapse_rate"] is None


def test_spurious_tagged_extras_are_reported_separately_from_fp_rates():
    # Arrange: 2 plain truth notes matched correctly + 5 h-tagged / tremolo extras
    header = "tonic: A3\nbpm: 120\ngrid: 1\nhp_annotated: yes\ntremolo_annotated: yes\n---\n"
    truth = parse_truth_text(header + "ด ร", "extras")
    pred = TranscriptionResult(
        [PitchContourEvent(0, 400, 57, 0.9), PitchContourEvent(500, 900, 59, 0.9)]
        + [PitchContourEvent(2000 + i * 500, 2400 + i * 500, 62, 0.9, "h", legato_confidence=0.9, tremolo=True)
           for i in range(5)]
    )
    # Act
    c = score_clip(truth, pred).counts
    # Assert: extras still hurt precision but do not inflate the rate's numerator
    assert (c.hp_fp, c.hp_fp_neg, c.hp_fp_extra, c.hp_tn) == (5, 0, 5, 2)
    assert c.hp_precision == 0.0
    assert c.hp_fp_rate == 0.0
    assert (c.hp_sure_fp, c.hp_sure_fp_neg, c.hp_sure_fp_extra, c.hp_sure_tn) == (5, 0, 5, 2)
    assert c.hp_sure_fp_rate == 0.0
    assert (c.tremolo_fp, c.tremolo_false_collapse, c.tremolo_fp_extra, c.tremolo_tn) == (5, 0, 5, 2)
    assert c.tremolo_false_collapse_rate == 0.0
    assert c.summary()["hp_fp_extra"] == 5


def test_fp_rate_counts_tag_on_matched_negative_note():
    # Arrange: one of two plain notes wrongly tagged h -> rate 1/2, no extras
    truth = parse_truth_text(TIMED + "ด ร", "neg")
    pred = events_at([(0.0, 57, None), (0.5, 59, "h")])
    # Act
    c = score_clip(truth, pred).counts
    # Assert
    assert (c.hp_fp, c.hp_fp_neg, c.hp_fp_extra, c.hp_tn) == (1, 1, 0, 1)
    assert c.hp_fp_rate == pytest.approx(0.5)


def test_bar_density_max_weighted_slots_and_aggregate_max():
    from melodify.scoring import bar_density

    # 120 BPM => 500 ms per beat, 2000 ms per 4-beat bar
    quarter_bar = [PitchContourEvent(i * 500, i * 500 + 400, 60 + i) for i in range(4)]
    assert bar_density(quarter_bar, 120.0) == (4.0, 1)

    sixteenth_bar = [PitchContourEvent(i * 125, i * 125 + 100, 60 + (i % 4)) for i in range(16)]
    assert bar_density(sixteenth_bar, 120.0) == (16.0, 4)

    # Rapid uncollapsed tremolo: 8 strokes inside beat 0 (0..437.5 ms) + 3 quarter notes
    tremolo_raw = [PitchContourEvent(int(i * 60), int(i * 60) + 50, 64) for i in range(8)] + [
        PitchContourEvent(500, 900, 62),
        PitchContourEvent(1000, 1400, 60),
        PitchContourEvent(1500, 1900, 62),
    ]
    w_raw, b_raw = bar_density(tremolo_raw, 120.0)
    assert b_raw == 8 and w_raw == 11.0

    # Aggregate takes max, not sum
    truth = parse_truth_text("tonic: C4\nbpm: 120\n---\nด ร ม ฟ", "b1")
    s_sparse = score_clip(truth, TranscriptionResult(quarter_bar, estimated_bpm=120.0))
    s_dense = score_clip(truth, TranscriptionResult(sixteenth_bar, estimated_bpm=120.0))
    total = aggregate([s_sparse, s_dense])
    assert total.max_weighted_slots_per_bar == 16.0
    assert total.max_beat_slots == 4


def test_synth_tremolo_and_legato_chain_helpers():
    import numpy as np
    from melodify.synth import SR, render_legato_chain, render_tremolo

    y_tr = render_tremolo(64, dur_s=0.8, rate_hz=12.0, total_s=1.0, start_s=0.1)
    assert len(y_tr) == SR
    assert np.isfinite(y_tr).all() and np.max(np.abs(y_tr)) > 0.8
    # Silence before start_s
    assert np.max(np.abs(y_tr[: int(0.05 * SR)])) < 1e-3

    y_ch = render_legato_chain([60, 62, 64, 62], step_s=0.12, start_s=0.1, tail_s=0.3)
    assert np.isfinite(y_ch).all() and np.max(np.abs(y_ch)) > 0.8
    with pytest.raises(ValueError):
        render_legato_chain([60])
    with pytest.raises(ValueError):
        render_legato_chain([60, 62, 64, 65, 67])


@pytest.mark.parametrize("start_s,total_s", [(1.0, 1.0), (1.5, 1.0), (0.5, -1.0)])
def test_synth_helpers_reject_start_at_or_after_total(start_s, total_s):
    from melodify.synth import render_legato_chain, render_tremolo

    with pytest.raises(ValueError):
        render_tremolo(64, dur_s=0.5, total_s=total_s, start_s=start_s)
    with pytest.raises(ValueError):
        render_legato_chain([60, 62], start_s=start_s, total_s=total_s)


def test_history_rewrite_is_atomic_and_leaves_no_temp_file(tmp_path, monkeypatch):
    import csv
    from melodify import evalrun

    hist = tmp_path / "history.csv"
    with open(hist, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["time", "system", "f1"])
        w.writeheader()
        w.writerow({"time": "t0", "system": "old", "f1": "0.8"})
    original = hist.read_bytes()

    def boom(src, dst):
        raise OSError("simulated crash before replace")

    monkeypatch.setattr(evalrun.os, "replace", boom)
    with pytest.raises(OSError):
        evalrun._append_history(hist, [{"time": "t1", "system": "new", "f1": 0.9}])
    assert hist.read_bytes() == original  # untouched on failure
    assert [p.name for p in tmp_path.iterdir()] == ["history.csv"]  # temp cleaned up

    monkeypatch.undo()
    evalrun._append_history(hist, [{"time": "t1", "system": "new", "f1": 0.9}])
    with open(hist, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    assert [r["system"] for r in rows] == ["old", "new"]
    assert [p.name for p in tmp_path.iterdir()] == ["history.csv"]


def test_history_csv_upgrades_legacy_columns_cleanly(tmp_path):
    import csv
    from melodify.evalrun import HISTORY_FIELDS, _append_history

    hist = tmp_path / "history.csv"
    legacy_header = [
        "time", "commit", "system", "instrument", "split", "clips", "n_truth", "n_pred",
        "precision", "recall", "f1", "ner", "octave_rate", "drone_extra", "tag_accuracy", "pass", "test_complete",
    ]
    with open(hist, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=legacy_header)
        w.writeheader()
        w.writerow({"time": "2026-01-01T00:00:00", "commit": "abc", "system": "old", "instrument": "phin", "split": "dev", "f1": "0.8"})

    _append_history(hist, [{
        "time": "2026-01-02T00:00:00", "commit": "def", "system": "new", "instrument": "phin", "split": "dev",
        "f1": 0.9, "hp_sure_precision": 0.95, "tremolo_f1": 0.88, "max_weighted_slots_per_bar": 8.0, "max_beat_slots": 2,
    }])

    with open(hist, "r", newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        assert set(HISTORY_FIELDS).issubset(set(reader.fieldnames or []))
        rows = list(reader)
    assert len(rows) == 2
    assert rows[0]["system"] == "old" and rows[0]["f1"] == "0.8" and rows[0]["tremolo_f1"] == ""
    assert rows[1]["system"] == "new" and rows[1]["hp_sure_precision"] == "0.95" and rows[1]["max_beat_slots"] == "2"
