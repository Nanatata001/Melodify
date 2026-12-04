"""Answer-key (truth) files for the eval set. Format is documented in eval/README.md.

A .txt truth file is a header of `key: value` lines, a `---` line, then notes:

    clip: phin-lesson-01.mp3
    instrument: phin
    lai: yai
    tonic: C4          # optional: the pitch of ด
    bpm: 80            # optional: makes the notes timed
    grid: 1/2          # beats per token (default 1)
    start: 0.52        # seconds of the first token (default 0)
    ---
    ด ร ม - | ซ ล(h) ด' -

Notes: ด ร ม ฟ ซ ล ท, optional # or b, octave up ' (or U+0307 dot above),
octave down , (or U+0323 dot below), optional tag (h) (p) (~) and/or (tr).
Simultaneous notes: join with `+` and no spaces (`ม+ม'`, `ด(h)+ซ`), or put a
`+` in front of the next token (`ม +ม'`). Members share one onset and TruthNote.chord_id.
Header `hp_annotated: yes` says every h/p is marked (enables h/p metrics).
Header `tremolo_annotated: yes` says every tremolo (กรอปิ๊ก) is marked (enables tremolo metrics).
`-` holds/rests one grid step, `|` is a bar line (ignored), `@12.34` sets the
time of the next note in seconds. Lines starting with # are comments.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path

SOLFEGE_SEMITONES = {"ด": 0, "ร": 2, "ม": 4, "ฟ": 5, "ซ": 7, "ล": 9, "ท": 11}
SEMITONE_TO_SOLFEGE = {  # used to print relative pitches back as Thai notes
    0: "ด", 1: "ด#", 2: "ร", 3: "ร#", 4: "ม", 5: "ฟ",
    6: "ฟ#", 7: "ซ", 8: "ซ#", 9: "ล", 10: "ล#", 11: "ท",
}
_OCT_UP = ("'", "̇")
_OCT_DOWN = (",", "̣")
_NOTE_RE = re.compile(
    r"^(?P<syl>[ดรมฟซลท])(?P<mods>[#b',̣̇]*)"
    r"(?:\((?P<tag>h|p|~|tr)\))?(?:\((?P<tag2>h|p|~|tr)\))?$"
)
_NOTE_NAME_RE = re.compile(r"^([A-Ga-g])([#b]?)(-?\d)$")
_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


class TruthFormatError(ValueError):
    pass


@dataclass
class TruthNote:
    rel: int  # semitones from ด (Do) in the middle octave, e.g. ด' = 12
    onset_s: float | None
    tag: str | None
    token: str
    chord_id: int | None = None  # notes sharing an id sound together (double-stop / chord)
    tremolo: bool = False
    legato_group_id: int | None = None
    end_ms: int | None = None


@dataclass
class TruthClip:
    clip_id: str
    meta: dict[str, str]
    notes: list[TruthNote]
    path: Path | None = None
    extra: dict = field(default_factory=dict)

    @property
    def instrument(self) -> str:
        return self.meta.get("instrument", "phin")

    @property
    def timed(self) -> bool:
        return bool(self.notes) and all(n.onset_s is not None for n in self.notes)

    @property
    def hp_annotated(self) -> bool:
        """True when every hammer-on/pull-off in the clip is marked, so unmarked notes are real negatives."""
        return self.meta.get("hp_annotated", "").strip().lower() in ("yes", "true", "1")

    @property
    def tremolo_annotated(self) -> bool:
        """True when every tremolo (กรอปิ๊ก) in the clip is marked, so unmarked notes are real negatives."""
        return self.meta.get("tremolo_annotated", "").strip().lower() in ("yes", "true", "1")

    @property
    def tonic_midi(self) -> int | None:
        t = self.meta.get("tonic")
        return parse_note_name(t) if t else None

    @property
    def audio_name(self) -> str:
        return self.meta.get("clip", self.clip_id)


def parse_note_name(text: str) -> int:
    """'A3' -> 57, 'C#4' -> 61, '60' -> 60."""
    text = text.strip()
    if re.fullmatch(r"-?\d+", text):
        return int(text)
    m = _NOTE_NAME_RE.match(text)
    if not m:
        raise TruthFormatError(f"bad note name {text!r} (use e.g. A3, C#4 or a MIDI number)")
    letter, acc, octave = m.groups()
    pc = _PC[letter.upper()] + {"#": 1, "b": -1, "": 0}[acc]
    return (int(octave) + 1) * 12 + pc


def _parse_note_token_parts(token: str) -> tuple[int, str | None, bool]:
    """'ด\\'(h)(tr)' -> (12, 'h', True). Raises TruthFormatError on anything else."""
    m = _NOTE_RE.match(token)
    if not m:
        raise TruthFormatError(f"cannot read note {token!r}")
    rel = SOLFEGE_SEMITONES[m["syl"]]
    for ch in m["mods"]:
        if ch == "#":
            rel += 1
        elif ch == "b":
            rel -= 1
        elif ch in _OCT_UP:
            rel += 12
        elif ch in _OCT_DOWN:
            rel -= 12
    legato_tag: str | None = None
    tremolo = False
    for raw_tag in (m["tag"], m["tag2"]):
        if not raw_tag:
            continue
        if raw_tag == "tr":
            if tremolo:
                raise TruthFormatError(f"duplicate (tr) marker on {token!r}")
            tremolo = True
        else:
            if legato_tag is not None:
                raise TruthFormatError(f"conflicting tags on {token!r}")
            legato_tag = raw_tag
    return rel, legato_tag, tremolo


def parse_note_token(token: str) -> tuple[int, str | None]:
    """'ด\\'(h)' -> (12, 'h'), 'ม(tr)' -> (4, 'tr'). Raises TruthFormatError on anything else."""
    rel, legato_tag, tremolo = _parse_note_token_parts(token)
    return rel, (legato_tag if legato_tag is not None else ("tr" if tremolo else None))


def rel_to_text(rel: int) -> str:
    """12 -> "ด'" ; -3 -> "ล," ."""
    octave, pc = divmod(rel, 12)
    return SEMITONE_TO_SOLFEGE[pc] + ("'" * octave if octave > 0 else "," * -octave)


def parse_truth_text(text: str, clip_id: str = "clip") -> TruthClip:
    meta: dict[str, str] = {}
    lines = text.splitlines()
    try:
        sep = next(i for i, line in enumerate(lines) if line.strip() == "---")
    except StopIteration:
        raise TruthFormatError("missing '---' line between header and notes") from None
    for line in lines[:sep]:
        line = line.split(" #", 1)[0].strip()
        if not line or line.startswith("#"):
            continue
        if ":" not in line:
            raise TruthFormatError(f"header line needs 'key: value': {line!r}")
        k, v = line.split(":", 1)
        meta[k.strip().lower()] = v.strip()

    beat_s = 60.0 / float(meta["bpm"]) if "bpm" in meta else None
    step_s = beat_s * float(Fraction(meta.get("grid", "1"))) if beat_s else None
    t = float(meta.get("start", 0.0))
    pending_time: float | None = None
    notes: list[TruthNote] = []
    next_chord = 0
    for line in lines[sep + 1 :]:
        if line.strip().startswith("#"):
            continue
        for tok in line.split():
            if tok == "|":
                continue
            if tok == "-":
                if step_s is not None:
                    t += step_s
                continue
            if tok.startswith("@"):
                try:
                    pending_time = t = float(tok[1:])
                except ValueError:
                    raise TruthFormatError(f"bad time {tok!r}") from None
                continue
            parts = tok.split("+")
            joins_previous = parts[0] == "" and len(parts) > 1
            if joins_previous:
                if not notes:
                    raise TruthFormatError(f"{tok!r}: '+' has no previous note to join")
                parts = parts[1:]
            parsed = [_parse_note_token_parts(part) for part in parts]  # raises on empty / bad members
            if joins_previous:
                onset = notes[-1].onset_s
                members = [notes[-1]]
            else:
                if step_s is not None:
                    onset = t
                    t += step_s
                else:
                    onset = pending_time
                pending_time = None
                members = []
            chord_id = None
            if joins_previous or len(parsed) > 1:
                chord_id = notes[-1].chord_id if joins_previous and notes[-1].chord_id is not None else next_chord
                if chord_id == next_chord:
                    next_chord += 1
                for m in members:
                    m.chord_id = chord_id
            for part, (rel, tag, tremolo) in zip(parts, parsed):
                notes.append(TruthNote(rel=rel, onset_s=onset, tag=tag, token=part, chord_id=chord_id, tremolo=tremolo))

    timed = [n.onset_s is not None for n in notes]
    if any(timed) and not all(timed):
        raise TruthFormatError("some notes have times and some do not; set bpm or put @time before every note")
    return TruthClip(clip_id=clip_id, meta=meta, notes=notes)


def parse_truth_json(data: dict, clip_id: str = "clip") -> TruthClip:
    """Truth saved by the correction editor (P5): absolute events + meta with tonic."""
    meta = {k: str(v) for k, v in data.get("meta", {}).items()}
    if "tonic" not in meta:
        raise TruthFormatError("JSON truth needs meta.tonic")
    tonic = parse_note_name(meta["tonic"])
    notes = []
    for e in sorted(data["events"], key=lambda e: e["start_ms"]):
        raw_marker = e.get("legato_marker")
        is_tremolo = bool(e.get("tremolo", False)) or raw_marker == "tr"
        tag = None if raw_marker == "tr" else raw_marker
        raw_end = e.get("end_ms")
        end_ms = None if raw_end is None else int(raw_end)
        raw_gid = e.get("legato_group_id")
        gid = None if raw_gid is None else int(raw_gid)
        notes.append(
            TruthNote(
                rel=e["midi_pitch"] - tonic,
                onset_s=e["start_ms"] / 1000,
                tag=tag,
                token="",
                tremolo=is_tremolo,
                legato_group_id=gid,
                end_ms=end_ms,
            )
        )
    for n in notes:
        n.token = rel_to_text(n.rel)
    return TruthClip(clip_id=clip_id, meta=meta, notes=notes)


def load_truth(path: Path) -> TruthClip:
    clip_id = path.stem
    if path.suffix == ".json":
        clip = parse_truth_json(json.loads(path.read_text(encoding="utf-8")), clip_id)
    else:
        clip = parse_truth_text(path.read_text(encoding="utf-8-sig"), clip_id)
    clip.path = path
    return clip
