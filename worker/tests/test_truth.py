import pytest

from melodify.truth import TruthFormatError, parse_note_name, parse_note_token, parse_truth_text, rel_to_text


def test_note_tokens():
    assert parse_note_token("ด") == (0, None)
    assert parse_note_token("ด'") == (12, None)
    assert parse_note_token("ล,") == (-3, None)
    assert parse_note_token("ด̇") == (12, None)  # dot above
    assert parse_note_token("ซ̣") == (-5, None)  # dot below
    assert parse_note_token("ฟ#") == (6, None)
    assert parse_note_token("ร(h)") == (2, "h")
    assert parse_note_token("ม''(~)") == (28, "~")
    with pytest.raises(TruthFormatError):
        parse_note_token("x")


def test_rel_to_text_roundtrip():
    for rel in range(-24, 25):
        assert parse_note_token(rel_to_text(rel))[0] == rel


def test_note_names():
    assert parse_note_name("A4") == 69
    assert parse_note_name("C4") == 60
    assert parse_note_name("C#4") == 61
    assert parse_note_name("Bb2") == 46
    assert parse_note_name("57") == 57


def test_untimed_truth():
    clip = parse_truth_text("instrument: phin\nlai: yai\n---\nด ร ม - | ซ ล(h)\n# comment\nด'", "c1")
    assert clip.instrument == "phin"
    assert [n.rel for n in clip.notes] == [0, 2, 4, 7, 9, 12]
    assert clip.notes[4].tag == "h"
    assert not clip.timed
    assert clip.tonic_midi is None


def test_grid_timed_truth():
    clip = parse_truth_text("tonic: C4  # Do\nbpm: 120\ngrid: 1/2\nstart: 1.0\n---\nด ร - ม", "c2")
    assert clip.timed
    assert clip.tonic_midi == 60
    assert [n.onset_s for n in clip.notes] == [1.0, 1.25, 1.75]


def test_explicit_times():
    clip = parse_truth_text("---\n@0.5 ด @1.25 ร", "c3")
    assert [n.onset_s for n in clip.notes] == [0.5, 1.25]


def test_mixed_times_rejected():
    with pytest.raises(TruthFormatError):
        parse_truth_text("---\n@0.5 ด ร", "c4")


def test_example_file_parses():
    from pathlib import Path

    from melodify.truth import load_truth

    clip = load_truth(Path(__file__).resolve().parents[2] / "eval" / "truth" / "_example.txt")
    assert clip.instrument == "phin" and len(clip.notes) == 15 and not clip.timed


def test_missing_separator():
    with pytest.raises(TruthFormatError):
        parse_truth_text("ด ร ม", "c5")


# ---- simultaneous notes (chords / double-stops) and hp_annotated header

from pathlib import Path

from melodify.truth import load_truth

TRUTH_DIR = Path(__file__).resolve().parents[2] / "eval" / "truth"


def test_plus_joins_notes_into_one_chord_with_shared_onset():
    # Arrange
    text = "bpm: 60\nstart: 1\n---\nด ม+ม' ซ"
    # Act
    notes = parse_truth_text(text).notes
    # Assert
    assert [n.rel for n in notes] == [0, 4, 16, 7]
    assert [n.onset_s for n in notes] == [1.0, 2.0, 2.0, 3.0]
    assert notes[1].chord_id == notes[2].chord_id is not None
    assert notes[0].chord_id is None and notes[3].chord_id is None


def test_plus_prefix_token_joins_previous_note():
    # Arrange / Act
    notes = parse_truth_text("bpm: 60\n---\nม +ม' ซ").notes
    # Assert
    assert [n.chord_id for n in notes] == [0, 0, None]
    assert notes[0].onset_s == notes[1].onset_s


def test_chord_members_keep_their_own_tags_and_ids_are_distinct_per_chord():
    # Arrange / Act
    notes = parse_truth_text("---\nด(h)+ซ ร+ฟ").notes
    # Assert
    assert [n.tag for n in notes] == ["h", None, None, None]
    assert notes[0].chord_id == notes[1].chord_id
    assert notes[2].chord_id == notes[3].chord_id
    assert notes[0].chord_id != notes[2].chord_id


def test_chord_works_with_explicit_times():
    notes = parse_truth_text("---\n@1.5 ด+ด' @2.5 ม").notes
    assert [n.onset_s for n in notes] == [1.5, 1.5, 2.5]


@pytest.mark.parametrize("bad", ["ด+", "+ด", "ด++ม", "ด+x"])
def test_malformed_chord_raises(bad):
    with pytest.raises(TruthFormatError):
        parse_truth_text(f"---\n{bad}")


def test_hp_annotated_header_flag():
    assert parse_truth_text("hp_annotated: yes\n---\nด").hp_annotated is True
    assert parse_truth_text("hp_annotated: no\n---\nด").hp_annotated is False
    assert parse_truth_text("---\nด").hp_annotated is False


def test_tremolo_marker_and_header():
    assert parse_note_token("ซ(tr)") == (7, "tr")
    assert parse_note_token("ด'(tr)") == (12, "tr")
    clip = parse_truth_text("tremolo_annotated: yes\n---\nด ร(tr) ม(h)(tr) ซ(tr)(p) ล")
    assert clip.tremolo_annotated is True
    assert [n.tremolo for n in clip.notes] == [False, True, True, True, False]
    assert [n.tag for n in clip.notes] == [None, None, "h", "p", None]
    assert all(n.legato_group_id is None for n in clip.notes)
    assert parse_truth_text("tremolo_annotated: no\n---\nด").tremolo_annotated is False
    assert parse_truth_text("---\nด").tremolo_annotated is False
    for bad in ("ด(tr)(tr)", "ด(h)(p)", "ด(tr)(h)(p)"):
        with pytest.raises(TruthFormatError):
            parse_note_token(bad)


def test_parse_truth_json_preserves_end_ms_tremolo_and_legato_group_id():
    from melodify.truth import parse_truth_json

    data = {
        "meta": {"tonic": "A3", "hp_annotated": "yes", "tremolo_annotated": "yes"},
        "events": [
            {"midi_pitch": 57, "start_ms": 0, "end_ms": 240, "legato_group_id": 1},
            {"midi_pitch": 59, "start_ms": 250, "end_ms": 480, "legato_marker": "h", "legato_group_id": 1},
            {"midi_pitch": 64, "start_ms": 500, "end_ms": 1100, "tremolo": True},
            {"midi_pitch": 61, "start_ms": 1200},  # legacy event without optional fields
        ],
    }
    clip = parse_truth_json(data, "json-clip")
    assert clip.tremolo_annotated is True and clip.hp_annotated is True
    assert [(n.rel, n.end_ms, n.tag, n.tremolo, n.legato_group_id) for n in clip.notes] == [
        (0, 240, None, False, 1),
        (2, 480, "h", False, 1),
        (7, 1100, None, True, None),
        (4, None, None, False, None),
    ]


def test_existing_truth_files_parse_unchanged():
    # Arrange: independent count of note tokens (every token that is not a rest, bar, time or comment)
    files = sorted(TRUTH_DIR.glob("*.txt"))
    assert files
    for f in files:
        body = f.read_text(encoding="utf-8-sig").split("\n---", 1)[1]
        tokens = [t for line in body.splitlines() if not line.strip().startswith("#")
                  for t in line.split() if t not in ("|", "-") and not t.startswith("@")]
        # Act
        clip = load_truth(f)
        # Assert
        assert "+" not in "".join(tokens), f.name
        assert len(clip.notes) == len(tokens), f.name
        assert [n.token for n in clip.notes] == tokens, f.name
        assert all(n.chord_id is None for n in clip.notes), f.name
        assert [parse_note_token(t)[0] for t in tokens] == [n.rel for n in clip.notes], f.name
