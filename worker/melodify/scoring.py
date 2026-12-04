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
LEGATO_SURE_CONF = 0.70
HOLD_SLOT_WEIGHT = 0.5
SIMULTANEOUS_SLOT_MS = 40
_LAST_NOTE_S = 0.3
_MAX_COUNT_FIELDS = frozenset({"max_weighted_slots_per_bar", "max_beat_slots"})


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
    tremolo_truth: bool = False
    tremolo_pred: bool = False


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
    hp_tn: int = 0  # matched (ok) non-h/p truth notes without predicted h/p (hp_annotated clips only)
    hp_fp_neg: int = 0  # predicted h/p on matched (ok) non-h/p truth notes (hp_fp_rate numerator)
    hp_fp_extra: int = 0  # predicted h/p on extra events with no truth note (in hp_fp, not in hp_fp_rate)
    hp_sure_tp: int = 0  # sure (legato_confidence >= LEGATO_SURE_CONF) h/p true positives
    hp_sure_fp: int = 0  # sure h/p false positives
    hp_sure_fn: int = 0  # truth h/p missed by sure predictions
    hp_sure_tn: int = 0  # matched (ok) non-h/p truth notes without sure h/p prediction
    hp_sure_fp_neg: int = 0  # sure h/p on matched (ok) non-h/p truth notes (hp_sure_fp_rate numerator)
    hp_sure_fp_extra: int = 0  # sure h/p on extra events with no truth note
    chain_tp: int = 0  # exact-match contiguous legato chains (hp_annotated clips only)
    chain_fp: int = 0  # predicted legato chains not matching truth
    chain_fn: int = 0  # truth legato chains not matched by prediction
    chain34_tp: int = 0  # exact-match 3-4 note truth legato chains
    chain34_fn: int = 0  # missed 3-4 note truth legato chains
    # Tremolo: full metrics on tremolo_annotated clips; on unannotated clips that still
    # carry (tr) marks only tp/fn are counted (unmarked notes are not known negatives).
    tremolo_tp: int = 0  # tremolo true positives
    tremolo_fp: int = 0  # tremolo false positives (tremolo_annotated clips only)
    tremolo_fn: int = 0  # tremolo false negatives
    tremolo_tn: int = 0  # matched (ok) non-tremolo truth notes not predicted as tremolo
    tremolo_false_collapse: int = 0  # matched (ok) non-tremolo truth notes predicted as tremolo
    tremolo_fp_extra: int = 0  # tremolo predicted on extra events with no truth note
    max_weighted_slots_per_bar: float = 0.0  # peak weighted slots in any 4-beat bar
    max_beat_slots: int = 0  # peak slots in any single beat

    def __add__(self, other: Counts) -> Counts:
        return Counts(**{
            k: (max(getattr(self, k), getattr(other, k)) if k in _MAX_COUNT_FIELDS
                else getattr(self, k) + getattr(other, k))
            for k in asdict(self)
        })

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

    @property
    def hp_fp_rate(self) -> float | None:
        """FP rate over truth-matched negatives; spurious extras are in hp_fp_extra."""
        n = self.hp_fp_neg + self.hp_tn
        return self.hp_fp_neg / n if n else None

    @property
    def hp_sure_precision(self) -> float | None:
        n = self.hp_sure_tp + self.hp_sure_fp
        return self.hp_sure_tp / n if n else None

    @property
    def hp_sure_recall(self) -> float | None:
        n = self.hp_sure_tp + self.hp_sure_fn
        return self.hp_sure_tp / n if n else None

    @property
    def hp_sure_fp_rate(self) -> float | None:
        n = self.hp_sure_fp_neg + self.hp_sure_tn
        return self.hp_sure_fp_neg / n if n else None

    @property
    def chain_exact_f1(self) -> float | None:
        denom = 2 * self.chain_tp + self.chain_fp + self.chain_fn
        return (2 * self.chain_tp / denom) if denom else None

    @property
    def chain_len3_4_recall(self) -> float | None:
        n = self.chain34_tp + self.chain34_fn
        return self.chain34_tp / n if n else None

    @property
    def tremolo_precision(self) -> float | None:
        n = self.tremolo_tp + self.tremolo_fp
        return self.tremolo_tp / n if n else None

    @property
    def tremolo_recall(self) -> float | None:
        n = self.tremolo_tp + self.tremolo_fn
        return self.tremolo_tp / n if n else None

    @property
    def tremolo_f1(self) -> float | None:
        p, r = self.tremolo_precision, self.tremolo_recall
        if p is None and r is None:
            return None
        p, r = p or 0.0, r or 0.0
        return 2 * p * r / (p + r) if p + r else 0.0

    @property
    def tremolo_false_collapse_rate(self) -> float | None:
        n = self.tremolo_false_collapse + self.tremolo_tn
        return self.tremolo_false_collapse / n if n else None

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
            "hp_fp_rate": _round_or_none(self.hp_fp_rate),
            "hp_sure_precision": _round_or_none(self.hp_sure_precision),
            "hp_sure_recall": _round_or_none(self.hp_sure_recall),
            "hp_sure_fp_rate": _round_or_none(self.hp_sure_fp_rate),
            "chain_exact_f1": _round_or_none(self.chain_exact_f1),
            "chain_len3_4_recall": _round_or_none(self.chain_len3_4_recall),
            "tremolo_precision": _round_or_none(self.tremolo_precision),
            "tremolo_recall": _round_or_none(self.tremolo_recall),
            "tremolo_f1": _round_or_none(self.tremolo_f1),
            "tremolo_false_collapse_rate": _round_or_none(self.tremolo_false_collapse_rate),
            "max_weighted_slots_per_bar": round(self.max_weighted_slots_per_bar, 4),
            "max_beat_slots": self.max_beat_slots,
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
    tremolo_full = truth.tremolo_annotated
    tremolo_on = tremolo_full or any(n.tremolo for n in truth.notes)
    c = Counts(n_truth=len(truth.notes), n_pred=len(events))
    t_to_p: dict[int, int] = {}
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
            if ti is not None and pj is not None:
                t_to_p[ti] = pj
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
            neg_fp, neg_tn, extra_fp = _negative_outcome(tn, ev, kind, tn is not None and tn.tag in _HP,
                                                         ev is not None and ev.legato_marker in _HP)
            c.hp_fp_neg += neg_fp
            c.hp_tn += neg_tn
            c.hp_fp_extra += extra_fp
            s_tp, s_fp, s_fn, s_neg_fp, s_tn, s_extra = _hp_sure_outcome(tn, ev, kind)
            c.hp_sure_tp += s_tp
            c.hp_sure_fp += s_fp
            c.hp_sure_fn += s_fn
            c.hp_sure_fp_neg += s_neg_fp
            c.hp_sure_tn += s_tn
            c.hp_sure_fp_extra += s_extra
        if tremolo_on:
            t_tp, t_fp, t_fn, t_tn, t_fc, t_extra = _tremolo_outcome(tn, ev, kind)
            c.tremolo_tp += t_tp
            c.tremolo_fn += t_fn
            if tremolo_full:
                c.tremolo_fp += t_fp
                c.tremolo_tn += t_tn
                c.tremolo_false_collapse += t_fc
                c.tremolo_fp_extra += t_extra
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
                tremolo_truth=bool(tn.tremolo) if tn else False,
                tremolo_pred=_is_pred_tremolo(ev),
            )
        )
    if hp_on:
        ch_tp, ch_fp, ch_fn, ch34_tp, ch34_fn = _score_chains(truth, events, t_to_p)
        c.chain_tp += ch_tp
        c.chain_fp += ch_fp
        c.chain_fn += ch_fn
        c.chain34_tp += ch34_tp
        c.chain34_fn += ch34_fn
    max_w, max_b = bar_density(events, _resolve_bpm(truth, result))
    c.max_weighted_slots_per_bar = max_w
    c.max_beat_slots = max_b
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


def _is_sure_hp(ev) -> bool:
    """True when an event carries an H/P tag at or above LEGATO_SURE_CONF (or user-confirmed)."""
    if ev is None or ev.legato_marker not in _HP:
        return False
    if ev.legato_source == "user":
        return True
    if ev.legato_confidence is None:
        return True
    return ev.legato_confidence >= LEGATO_SURE_CONF


def _negative_outcome(tn, ev, kind: str, truth_pos: bool, pred_pos: bool) -> tuple[int, int, int]:
    """(fp_on_negative, tn, fp_extra) for one aligned pair.

    A truth negative only counts when it was matched to a correct predicted note
    (kind == "ok"); missing or mis-pitched notes are neither tn nor fp_on_negative,
    so an empty prediction cannot produce a flattering 0% FP rate. A positive on an
    extra event (no truth note) is reported separately as fp_extra."""
    if tn is None:
        return 0, 0, int(pred_pos)
    if kind != "ok" or truth_pos:
        return 0, 0, 0
    return int(pred_pos), int(not pred_pos), 0


def _hp_sure_outcome(tn, ev, kind: str) -> tuple[int, int, int, int, int, int]:
    """(tp, fp, fn, fp_on_negative, tn, fp_extra) for sure H/P predictions."""
    truth_hp = tn is not None and tn.tag in _HP
    pred_sure = _is_sure_hp(ev)
    neg_fp, is_tn, extra = _negative_outcome(tn, ev, kind, truth_hp, pred_sure)
    if truth_hp and pred_sure and kind == "ok" and tn.tag == ev.legato_marker:
        return 1, 0, 0, 0, 0, 0
    return 0, int(pred_sure), int(truth_hp), neg_fp, is_tn, extra


def _is_pred_tremolo(ev) -> bool:
    if ev is None:
        return False
    return bool(getattr(ev, "tremolo", False))


def _tremolo_outcome(tn, ev, kind: str) -> tuple[int, int, int, int, int, int]:
    """(tp, fp, fn, tn, false_collapse, fp_extra) for one aligned pair.

    false_collapse / tn are over truth-matched non-tremolo notes only; fp (for
    precision) still includes tremolo predicted on extra events."""
    truth_tr = tn is not None and bool(tn.tremolo)
    pred_tr = _is_pred_tremolo(ev)
    if truth_tr and pred_tr and kind == "ok":
        return 1, 0, 0, 0, 0, 0
    false_collapse, is_tn, extra = _negative_outcome(tn, ev, kind, truth_tr, pred_tr)
    return 0, int(pred_tr), int(truth_tr), is_tn, false_collapse, extra


def _extract_chains(items, *, is_truth: bool) -> list[list[int]]:
    """Extract maximal contiguous legato chains (len >= 2) from truth notes or predicted events."""
    chains: list[list[int]] = []
    current: list[int] = []
    current_gid: int | None = None
    last_idx: int | None = None
    last_gid: int | None = None

    for idx, item in enumerate(items):
        if is_truth:
            tag = item.tag
            gid = item.legato_group_id
            same_chord = (
                last_idx is not None
                and item.chord_id is not None
                and items[last_idx].chord_id == item.chord_id
            )
        else:
            tag = item.legato_marker
            gid = getattr(item, "legato_group_id", None)
            same_chord = getattr(item, "voice_role", None) == "pair"

        if same_chord and tag not in _HP:
            continue

        if tag in _HP and last_idx is not None:
            can_extend = bool(current) and current[-1] == last_idx
            if can_extend and current_gid is not None and gid is not None and gid != current_gid:
                can_extend = False
            if can_extend:
                current.append(idx)
                if current_gid is None and gid is not None:
                    current_gid = gid
            else:
                if len(current) >= 2:
                    chains.append(current)
                if last_gid is not None and gid is not None and last_gid != gid:
                    current = []
                    current_gid = None
                else:
                    current = [last_idx, idx]
                    current_gid = gid if gid is not None else last_gid
        else:
            if len(current) >= 2:
                chains.append(current)
            current = []
            current_gid = None

        last_idx = idx
        last_gid = gid

    if len(current) >= 2:
        chains.append(current)
    return chains


def _score_chains(
    truth: TruthClip,
    events,
    t_to_p: dict[int, int],
) -> tuple[int, int, int, int, int]:
    """Compare contiguous 2-4+ note truth legato chains against predicted chains.

    Returns (chain_tp, chain_fp, chain_fn, chain34_tp, chain34_fn).
    """
    t_chains = _extract_chains(truth.notes, is_truth=True)
    p_chains = _extract_chains(events, is_truth=False)
    p_keys: list[tuple[tuple[int, ...], tuple[str | None, ...]]] = [
        (tuple(ch), tuple(events[j].legato_marker for j in ch[1:]))
        for ch in p_chains
    ]
    matched_p: set[int] = set()
    tp = fn = tp34 = fn34 = 0
    for ch in t_chains:
        is_34 = len(ch) in (3, 4)
        mapped = tuple(t_to_p.get(i, -1) for i in ch)
        t_tags = tuple(truth.notes[i].tag for i in ch[1:])
        hit_idx = None
        if -1 not in mapped:
            for k, (p_idx_tuple, p_tags) in enumerate(p_keys):
                if k not in matched_p and p_idx_tuple == mapped and p_tags == t_tags:
                    hit_idx = k
                    break
        if hit_idx is not None:
            matched_p.add(hit_idx)
            tp += 1
            if is_34:
                tp34 += 1
        else:
            fn += 1
            if is_34:
                fn34 += 1
    fp = len(p_chains) - len(matched_p)
    return tp, fp, fn, tp34, fn34


def _resolve_bpm(truth: TruthClip, result: TranscriptionResult) -> float:
    if result.estimated_bpm is not None and 30.0 < result.estimated_bpm < 300.0:
        return float(result.estimated_bpm)
    raw = truth.meta.get("bpm")
    if raw is not None:
        try:
            bpm = float(raw)
            if 30.0 < bpm < 300.0:
                return bpm
        except ValueError:
            pass
    return 72.0


def bar_density(events, bpm: float) -> tuple[float, int]:
    """Return (max_weighted_slots_per_bar, max_beat_slots) over 4-beat bars."""
    if not events or bpm <= 0:
        return 0.0, 0
    beat_ms = 60000.0 / bpm
    ordered = sorted(events, key=lambda e: (e.start_ms, e.midi_pitch))
    columns: list[tuple[float, int, int]] = []  # (quantized_beat, start_ms, midi_pitch)
    for ev in ordered:
        q_beat = max(0.0, round((ev.start_ms / beat_ms) * 4.0) / 4.0)
        if columns:
            prev_q, prev_ms, prev_pitch = columns[-1]
            is_pair = getattr(ev, "voice_role", None) == "pair" and abs(q_beat - prev_q) <= 1e-6
            is_simultaneous = ev.start_ms - prev_ms <= SIMULTANEOUS_SLOT_MS and ev.midi_pitch != prev_pitch
            if is_pair or is_simultaneous:
                continue
        columns.append((q_beat, ev.start_ms, ev.midi_pitch))

    by_beat: dict[int, list[float]] = {}
    max_bar = 0
    for q_beat, _, _ in columns:
        beat_idx = int(q_beat + 1e-9)
        by_beat.setdefault(beat_idx, []).append(q_beat)
        bar_idx = beat_idx // 4
        if bar_idx > max_bar:
            max_bar = bar_idx

    max_bar_weighted = 0.0
    max_beat_slots = 0
    for b in range(max_bar + 1):
        bar_weighted = 0.0
        for k in range(4):
            beat_idx = b * 4 + k
            cols = by_beat.get(beat_idx, [])
            has_hold = (not cols) or (cols[0] > beat_idx + 1e-6)
            slots = max(1, len(cols) + (1 if has_hold else 0))
            weighted = len(cols) * 1.0 + (HOLD_SLOT_WEIGHT if has_hold else 0.0)
            if slots > max_beat_slots:
                max_beat_slots = slots
            bar_weighted += weighted
        if bar_weighted > max_bar_weighted:
            max_bar_weighted = bar_weighted
    return round(max_bar_weighted, 4), max_beat_slots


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
