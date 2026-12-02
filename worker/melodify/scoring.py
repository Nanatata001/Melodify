"""Score a transcription against a truth clip (docs/PLAN.md P1).

Two modes, chosen by the truth file:
- timed truth  -> note precision/recall/F1 with mir_eval (onset +-50 ms, pitch +-50 cents, offsets ignored)
- untimed truth -> key-invariant sequence alignment (edit distance) -> Note Error Rate

Both report the same counts (correct / wrong pitch / octave / missing / extra) so
results from both kinds of clip can be summed into one score per instrument.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np
from mir_eval import transcription as mt

from .events import TranscriptionResult
from .truth import TruthClip, parse_note_name, rel_to_text

GATE = {"precision": 0.85, "recall": 0.85, "f1": 0.85, "octave_rate_max": 0.03}
DEFAULT_ONSET_TOL_S = 0.05
_LAST_NOTE_S = 0.3


def _round_or_none(x: float | None) -> float | None:
    return None if x is None else round(x, 4)


@dataclass
class Row:
    """One line of the alignment shown in the report."""

    kind: str  # ok | wrong | octave | missing | extra
    truth: str = ""
    truth_s: float | None = None
    pred: str = ""
    pred_midi: int | None = None
    pred_s: float | None = None
    pred_end_s: float | None = None
    tag_truth: str | None = None
    tag_pred: str | None = None


@dataclass
class Counts:
    n_truth: int = 0
    n_pred: int = 0
    correct: int = 0
    wrong_pitch: int = 0
    octave: int = 0
    missing: int = 0
    extra: int = 0
    drone_extra: int = 0
    tag_total: int = 0
    tag_correct: int = 0
    hp_tp: int = 0  # hammer-on/pull-off: right note, right direction (hp_annotated clips only)
    hp_fp: int = 0  # predicted h/p that is not a true positive
    hp_fn: int = 0  # truth h/p that is not a true positive

    def __add__(self, other: Counts) -> Counts:
        return Counts(**{k: getattr(self, k) + getattr(other, k) for k in asdict(self)})

    @property
    def precision(self) -> float:
        return self.correct / self.n_pred if self.n_pred else 0.0

    @property
    def recall(self) -> float:
        return self.correct / self.n_truth if self.n_truth else 0.0

    @property
    def f1(self) -> float:
        p, r = self.precision, self.recall
        return 2 * p * r / (p + r) if p + r else 0.0

    @property
    def octave_rate(self) -> float:
        return self.octave / self.n_truth if self.n_truth else 0.0

    @property
    def ner(self) -> float:
        """Note Error Rate: (wrong + octave + missing + extra) / truth notes. Can exceed 1."""
        errors = self.wrong_pitch + self.octave + self.missing + self.extra
        return errors / self.n_truth if self.n_truth else 0.0

    @property
    def tag_accuracy(self) -> float | None:
        return self.tag_correct / self.tag_total if self.tag_total else None

    @property
    def hp_precision(self) -> float | None:
        n = self.hp_tp + self.hp_fp
        return self.hp_tp / n if n else None

    @property
    def hp_recall(self) -> float | None:
        n = self.hp_tp + self.hp_fn
        return self.hp_tp / n if n else None

    @property
    def hp_f1(self) -> float | None:
        p, r = self.hp_precision, self.hp_recall
        if p is None and r is None:
            return None
        p, r = p or 0.0, r or 0.0
        return 2 * p * r / (p + r) if p + r else 0.0

    def passes_gate(self) -> bool:
        return (
            self.precision >= GATE["precision"]
            and self.recall >= GATE["recall"]
            and self.f1 >= GATE["f1"]
            and self.octave_rate <= GATE["octave_rate_max"]
        )

    def summary(self) -> dict:
        return {
            **asdict(self),
            "precision": round(self.precision, 4),
            "recall": round(self.recall, 4),
            "f1": round(self.f1, 4),
            "octave_rate": round(self.octave_rate, 4),
            "ner": round(self.ner, 4),
            "tag_accuracy": None if self.tag_accuracy is None else round(self.tag_accuracy, 4),
            "hp_precision": _round_or_none(self.hp_precision),
            "hp_recall": _round_or_none(self.hp_recall),
            "hp_f1": _round_or_none(self.hp_f1),
            "pass": self.passes_gate(),
        }


@dataclass
class ClipScore:
    clip_id: str
    instrument: str
    mode: str  # timed | sequence
    counts: Counts
    shift: int  # MIDI pitch of ด used to compare (tonic if known, else best fit)
    key_ok: bool | None  # system's detected root vs truth tonic (pitch class)
    rows: list[Row] = field(default_factory=list)


# ---------------------------------------------------------------- sequence mode


def _candidate_shifts(truth_rel: list[int], pred_midi: list[int], k: int = 6) -> list[int]:
    if not truth_rel or not pred_midi:
        return [60]
    diffs = np.subtract.outer(np.array(pred_midi), np.array(truth_rel)).ravel()
    values, counts = np.unique(diffs, return_counts=True)
    return [int(v) for v in values[np.argsort(-counts, kind="stable")[:k]]]


def align_sequence(truth_rel: list[int], pred_midi: list[int], shift: int) -> tuple[int, list[tuple[int | None, int | None]]]:
    """Edit-distance alignment of truth (relative) against pred (absolute - shift).

    Returns (edits, pairs); pairs are (truth_idx, pred_idx) with None for gaps.
    Fewest edits wins; among equal-edit alignments the one with most exact
    matches wins, then the one that pairs octave errors rather than unrelated
    pitches. So a missing + extra pair is preferred over two wrong-pitch
    substitutions when it keeps a note correct.
    """
    EDIT, MATCH, WRONG = 1_000_000, -1000, 1  # strict priority: edits > matches > octave pairing
    n, m = len(truth_rel), len(pred_midi)
    pred = [p - shift for p in pred_midi]

    def diag(i: int, j: int) -> int:
        d = pred[j - 1] - truth_rel[i - 1]
        if d == 0:
            return MATCH
        return EDIT if d % 12 == 0 else EDIT + WRONG

    cost = np.zeros((n + 1, m + 1), dtype=np.int64)
    cost[:, 0] = np.arange(n + 1) * EDIT
    cost[0, :] = np.arange(m + 1) * EDIT
    for i in range(1, n + 1):
        row, prev = cost[i], cost[i - 1]
        for j in range(1, m + 1):
            row[j] = min(prev[j - 1] + diag(i, j), prev[j] + EDIT, row[j - 1] + EDIT)
    pairs: list[tuple[int | None, int | None]] = []
    i, j = n, m
    while i > 0 or j > 0:
        if i > 0 and j > 0 and cost[i, j] == cost[i - 1, j - 1] + diag(i, j):
            pairs.append((i - 1, j - 1))
            i, j = i - 1, j - 1
        elif i > 0 and cost[i, j] == cost[i - 1, j] + EDIT:
            pairs.append((i - 1, None))
            i -= 1
        else:
            pairs.append((None, j - 1))
            j -= 1
    pairs.reverse()
    edits = sum(1 for a, b in pairs if a is None or b is None or pred[b] != truth_rel[a])
    return edits, pairs


def best_shift(truth_rel: list[int], pred_midi: list[int]) -> tuple[int, list[tuple[int | None, int | None]]]:
    best: tuple[int, int, list] | None = None
    for s in _candidate_shifts(truth_rel, pred_midi):
        c, pairs = align_sequence(truth_rel, pred_midi, s)
        if best is None or c < best[0]:
            best = (c, s, pairs)
    assert best is not None
    return best[1], best[2]


# ------------------------------------------------------------------- scoring


def _drone_pcs(truth: TruthClip) -> set[int]:
    return {parse_note_name(x) % 12 for x in truth.meta.get("drone", "").replace(",", " ").split()}


def _classify(diff: int) -> str:
    if diff == 0:
        return "ok"
    return "octave" if diff % 12 == 0 else "wrong"


def score_clip(truth: TruthClip, result: TranscriptionResult) -> ClipScore:
    events = sorted(result.events, key=lambda e: (e.start_ms, e.midi_pitch))
    pred_midi = [e.midi_pitch for e in events]
    truth_rel = [n.rel for n in truth.notes]
    fit_shift, seq_pairs = best_shift(truth_rel, pred_midi)
    tonic = truth.tonic_midi
    shift = tonic if tonic is not None else fit_shift

    key_ok = None
    if tonic is not None and result.detected_root_midi is not None:
        key_ok = (result.detected_root_midi - tonic) % 12 == 0

    if truth.timed:
        mode = "timed"
        pairs = _timed_pairs_with_chords(truth, events, shift)
    else:
        mode = "sequence"
        # Sequence mode is key-invariant by design: always use the best-fit shift.
        shift = fit_shift
        pairs = seq_pairs

    drone = _drone_pcs(truth)
    hp_on = truth.hp_annotated
    c = Counts(n_truth=len(truth.notes), n_pred=len(events))
    rows: list[Row] = []
    for ti, pj in pairs:
        tn = truth.notes[ti] if ti is not None else None
        ev = events[pj] if pj is not None else None
        if tn and ev:
            kind = _classify(ev.midi_pitch - shift - tn.rel)
        elif tn:
            kind = "missing"
        else:
            kind = "extra"
        if kind == "ok":
            c.correct += 1
            if tn.tag or ev.legato_marker:
                c.tag_total += 1
                c.tag_correct += tn.tag == ev.legato_marker
        elif kind == "wrong":
            c.wrong_pitch += 1
        elif kind == "octave":
            c.octave += 1
        elif kind == "missing":
            c.missing += 1
        else:
            c.extra += 1
            if ev.midi_pitch % 12 in drone:
                c.drone_extra += 1
        if hp_on:
            tp, fp, fn = _hp_outcome(tn, ev, kind)
            c.hp_tp += tp
            c.hp_fp += fp
            c.hp_fn += fn
        rows.append(
            Row(
                kind=kind,
                truth=tn.token if tn else "",
                truth_s=tn.onset_s if tn else None,
                pred=rel_to_text(ev.midi_pitch - shift) if ev else "",
                pred_midi=ev.midi_pitch if ev else None,
                pred_s=ev.start_ms / 1000 if ev else None,
                pred_end_s=ev.end_ms / 1000 if ev else None,
                tag_truth=tn.tag if tn else None,
                tag_pred=ev.legato_marker if ev else None,
            )
        )
    return ClipScore(truth.clip_id, truth.instrument, mode, c, shift, key_ok, rows)


def _midi_hz(m: np.ndarray) -> np.ndarray:
    return 440.0 * 2.0 ** ((m - 69) / 12)


_HP = ("h", "p")


def _hp_outcome(tn, ev, kind: str) -> tuple[int, int, int]:
    """(tp, fp, fn) for one aligned pair. A tag only counts when the note itself is
    correct and the direction (h vs p) matches; '~' never counts as h/p."""
    truth_hp = tn is not None and tn.tag in _HP
    pred_hp = ev is not None and ev.legato_marker in _HP
    if truth_hp and pred_hp and kind == "ok" and tn.tag == ev.legato_marker:
        return 1, 0, 0
    return 0, int(pred_hp), int(truth_hp)


def _chord_pairs(truth: TruthClip, events, shift: int) -> list[tuple[int, int]]:
    """Match each truth chord's members, as a set, to unused predictions whose onset is
    within tolerance of the chord onset. Exact pitch first, then octave-equivalent."""
    tol = float(truth.meta.get("onset_tol", DEFAULT_ONSET_TOL_S))
    chords: dict[int, list[int]] = {}
    for i, n in enumerate(truth.notes):
        if n.chord_id is not None:
            chords.setdefault(n.chord_id, []).append(i)
    used: set[int] = set()
    out: list[tuple[int, int]] = []
    for members in chords.values():
        onset = truth.notes[members[0]].onset_s
        near = [j for j, e in enumerate(events) if j not in used and abs(e.start_ms / 1000 - onset) <= tol + 1e-9]
        left = list(members)
        for same_class in (lambda d: d == 0, lambda d: d % 12 == 0):
            for ti in list(left):
                pj = next((j for j in near if j not in used
                           and same_class(events[j].midi_pitch - shift - truth.notes[ti].rel)), None)
                if pj is not None:
                    used.add(pj)
                    out.append((ti, pj))
                    left.remove(ti)
    return out


def _timed_pairs_with_chords(truth: TruthClip, events, shift: int) -> list[tuple[int | None, int | None]]:
    """Like _timed_pairs, but chord members are matched first and removed from the pool
    so a correct second voice is not an extra. Without chords this is _timed_pairs."""
    if not any(n.chord_id is not None for n in truth.notes):
        return _timed_pairs(truth, events, shift)
    pre = _chord_pairs(truth, events, shift)
    used_t = {t for t, _ in pre}
    used_p = {p for _, p in pre}
    rest_t = [i for i in range(len(truth.notes)) if i not in used_t]
    rest_p = [j for j in range(len(events)) if j not in used_p]
    sub = _timed_pairs(truth, [events[j] for j in rest_p], shift, [truth.notes[i] for i in rest_t])
    pairs: list[tuple[int | None, int | None]] = list(pre)
    pairs += [(None if a is None else rest_t[a], None if b is None else rest_p[b]) for a, b in sub]

    def when(p: tuple[int | None, int | None]) -> float:
        return truth.notes[p[0]].onset_s if p[0] is not None else events[p[1]].start_ms / 1000

    pairs.sort(key=when)
    return pairs


def _timed_pairs(truth: TruthClip, events, shift: int, notes=None) -> list[tuple[int | None, int | None]]:
    """Match notes with mir_eval. Pitch-correct matches first, then onset-only
    matches (wrong pitch / octave), the rest are missing / extra. Sorted by time."""
    notes = truth.notes if notes is None else notes
    tol = float(truth.meta.get("onset_tol", DEFAULT_ONSET_TOL_S))
    onsets = np.array([n.onset_s for n in notes], dtype=float)
    ends = np.append(onsets[1:], onsets[-1] + _LAST_NOTE_S) if len(onsets) else onsets
    ends = np.maximum(ends, onsets + 0.01)
    ref_int = np.stack([onsets, ends], axis=1) if len(onsets) else np.zeros((0, 2))
    ref_p = _midi_hz(np.array([shift + n.rel for n in notes], dtype=float))
    if events:
        est_int = np.array([[e.start_ms / 1000, max(e.end_ms, e.start_ms + 10) / 1000] for e in events])
        est_p = _midi_hz(np.array([e.midi_pitch for e in events], dtype=float))
    else:
        est_int, est_p = np.zeros((0, 2)), np.zeros(0)

    pairs: list[tuple[int | None, int | None]] = []
    used_t: set[int] = set()
    used_p: set[int] = set()
    if len(ref_p) and len(est_p):
        for ti, pj in mt.match_notes(ref_int, ref_p, est_int, est_p, onset_tolerance=tol, pitch_tolerance=50.0, offset_ratio=None):
            pairs.append((ti, pj))
            used_t.add(ti)
            used_p.add(pj)
        rest_t = [i for i in range(len(ref_p)) if i not in used_t]
        rest_p = [j for j in range(len(est_p)) if j not in used_p]
        if rest_t and rest_p:
            for a, b in mt.match_note_onsets(ref_int[rest_t], est_int[rest_p], onset_tolerance=tol, strict=False):
                ti, pj = rest_t[a], rest_p[b]
                pairs.append((ti, pj))
                used_t.add(ti)
                used_p.add(pj)
    pairs += [(i, None) for i in range(len(ref_p)) if i not in used_t]
    pairs += [(None, j) for j in range(len(est_p)) if j not in used_p]

    def when(p: tuple[int | None, int | None]) -> float:
        return float(onsets[p[0]]) if p[0] is not None else events[p[1]].start_ms / 1000

    pairs.sort(key=when)
    return pairs


def aggregate(scores: list[ClipScore]) -> Counts:
    total = Counts()
    for s in scores:
        total = total + s.counts
    return total


def onset_errors_ms(score: ClipScore) -> list[float]:
    """Signed onset error (pred - truth, ms) of correctly matched notes. Timed clips only."""
    if score.mode != "timed":
        return []
    return [(r.pred_s - r.truth_s) * 1000 for r in score.rows
            if r.kind == "ok" and r.pred_s is not None and r.truth_s is not None]


def median_abs_onset_ms(scores: list[ClipScore]) -> float | None:
    """Median |onset error| (ms) over matched notes of all timed clips; None if there are none."""
    errs = [abs(e) for s in scores for e in onset_errors_ms(s)]
    return float(np.median(errs)) if errs else None
