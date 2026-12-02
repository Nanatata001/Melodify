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
