"""P2 transcription pipeline for one solo instrument (phin or guitar).

Every step can be switched off through PipelineConfig so eval/run.py can measure
what each one adds (`--set drone_filter=false`). Steps, in order:

  model       basic-pitch posteriorgrams (ONNX)
  tuning      estimate how far the instrument is from A440 and pitch-shift to fix it
  notes       posteriorgram -> note events
  range       fold notes into the instrument's playable range
  drone       drop open-string drone notes that ring under the melody
  melody      keep one note at a time (Viterbi over simultaneous candidates)
  octave      move harmonics (octave-too-high) down to the fundamental
  scale       snap low-confidence out-of-scale notes onto the lai's scale
  vibrato     merge +-1 semitone wobble into one note tagged (~)
  legato      tag (h)/(p) on pitch changes without a new pluck, only when one string can play both
  onset       move each start to the strongest pluck within +-40 ms (sub-frame)
  bpm / key   tempo and ด estimate
"""

from __future__ import annotations

import logging
import os
import tempfile
import time
from dataclasses import dataclass, fields, replace
from functools import lru_cache
from pathlib import Path

import numpy as np

from .legato import (
    TransientFeatures,
    band_energy,
    drum_gate,
    energy_envelope,
    extract_transient_features,
    find_octave_partner,
    hfc_hit,
    highpass,
    is_slide_transition,
    is_trill,
    note_gate,
    pick_attack_probability,
    reattack_frames,
    valid_chain_strings,
)
from .events import PhinLai, PitchContourEvent, TranscriptionResult
from .speech import mask_speech, normalize_loudness, speech_intervals
from .profiles import load_profile, resolve
from .tremolo import collapse_tremolo, group_legato_chains

log = logging.getLogger(__name__)
FPS = 22050 / 256  # basic-pitch frames per second
MIDI_OFFSET = 21  # basic-pitch bin 0 = A0
CONTOUR_BIAS_CENTS = 33.3


@dataclass
class PipelineConfig:
    # step switches
    tuning: bool = True
    drone_filter: bool = True
    melody_line: bool = True
    octave_fix: bool = True
    scale_snap: bool = True
    vibrato: bool = True
    legato: bool = True
    tremolo: bool = True
    range_fold: bool = True
    check_phin_lai: bool = False
    capo: int = 0
    # tremolo ('กรอปิ๊ก') & legato v2 thresholds
    tremolo_min_notes: int = 4
    legato_sure_conf: float = 0.70
    legato_min_conf: float = 0.55
    legato_subnote_recovery: bool = False  # opt-in gated
    # basic-pitch note creation
    onset_threshold: float = 0.5
    frame_threshold: float = 0.3
    min_note_ms: float = 60.0
    # tuning: only correct when off by more than this
    tuning_min_cents: float = 15.0
    key_offset: bool = True  # phin tuned whole semitones away from the profile: write it as if tuned to the profile
    # drone
    drone_together_ms: float = 60.0  # drone re-plucked with a melody note within this window
    drone_long_ms: float = 1200.0  # a drone-pitch note longer than this under other notes is drone
    # melody line
    cluster_ms: float = 50.0
    jump_cost: float = 0.04  # per semitone between consecutive melody notes
    in_scale_bonus: float = 0.3
    top_voice_bonus: float = 0.15
    open_string_penalty: float = 0.3  # an open string sounding with a fretted note is ringing along, not the melody
    struck_bonus: float = 0.3  # x the model's onset activation: prefer the pitch struck now over one still ringing
    # octave fix
    octave_ratio: float = 0.5  # energy at pitch-12 must be at least this x energy at pitch
    # scale snap
    snap_max_conf: float = 0.4  # only snap notes with confidence below this
    # vibrato
    vibrato_max_ms: float = 140.0
    # legato / onsets (spectral flux, high band)
    flux_fmin: float = 1200.0
    flux_delta: float = 0.22
    flux_wait: int = 4
    legato_window_ms: float = 40.0
    legato_gap_ms: float = 40.0
    model_onset_thresh: float = 0.3
    legato_envelope: bool = True  # also require no RMS re-attack; flux/envelope disagreement -> conf 0.35
    legato_hfc: bool = False  # experimental extra 2–8 kHz re-attack cue
    legato_hfc_db: float = 3.0
    legato_model: bool = False  # experimental synthetic-trained model; requires explicit local artifact
    legato_model_path: str = ""
    reattack_db: float = 2.0  # re-attack: mean energy 30 ms after t exceeds the 30 ms before by this many dB
    legato_max_step_same_string: int = 5  # semitones; the general limit stays 4 when no single string fits
    protect_trills: bool = True  # do not merge 2-pitch alternation (1-2 semitones) of notes >= trill_min_note_ms
    trill_min_note_ms: int = 60
    legato_same_string: bool = True  # h/p only when one string of the tuning can play both pitches
    # onset refinement: snap starts to the strongest high-band flux peak nearby
    onset_refine: bool = True
    onset_refine_ms: float = 40.0
    # The flux envelope peaks this long after the pluck (librosa's centring pad of
    # n_fft=2048 on a 1024-point STFT plus the flux rise). Measured on synthetic plucks.
    onset_refine_lag_ms: float = 38.0
    # noise. Suggested highpass_hz when enabling: phin 70, guitar 50.
    highpass_hz: float = 0.0  # 0 = off
    note_gate: bool = False  # drop notes with amp < note_gate_amp AND shorter than note_gate_min_ms
    note_gate_amp: float = 0.35
    note_gate_min_ms: int = 80
    drum_gate: bool = True  # phin: drop notes made by drums (legato.drum_gate)
    drum_max_conf: float = 0.46  # a note on a drum hit needs at least this
    drum_low_share: float = 0.03  # share of the energy below 130 Hz; solo phin stays under 0.01, drum hits start at 0.04
    # W2-2 noise robustness pre-processing (both off by default; no denoiser, no HPSS)
    normalize_audio: bool = False  # scale decoded audio to normalize_rms_db, capped so the peak stays <= normalize_peak_db
    normalize_rms_db: float = -20.0
    normalize_peak_db: float = -1.0
    speech_mask: bool = False  # Silero VAD (melodify/speech.py): damp notes under speech, drop short ones
    speech_amp_scale: float = 0.6
    speech_min_ms: float = 120.0
    # phin octave double-stops (melody_line keeps an octave partner, voice_role "pair")
    octave_pairs: bool = False
    pair_min_amp_ratio: float = 0.6
    pair_min_frame: float = 0.3
    # W2-4: octave-pair harmonic check (legato.harmonic_check); only used with octave_pairs
    pair_harmonic_check: bool = True
    pair_salience_ms: float = 70.0  # salience = mean posteriorgram over this much of the attack
    pair_low_salience_ratio: float = 0.5  # salience(low) >= this x salience(high), else sub-harmonic ghost
    pair_high_salience_ratio: float = 0.5  # high partner: salience(high) >= this x salience(low), else 2nd harmonic
    pair_min_onset: float = 0.5  # high partner needs its own model onset activation of at least this
    pair_max_onset_ms: float = 30.0  # partner must start within this of the melody note
    # performance
    gpu: bool = False

    @classmethod
    def from_overrides(cls, overrides: dict | None) -> PipelineConfig:
        cfg = cls()
        for f in fields(cls):
            if overrides and f.name in overrides:
                v = overrides[f.name]
                if f.type in ("bool", bool) and isinstance(v, str):
                    v = v.lower() in ("1", "true", "yes", "on")
                elif f.type in ("float", float):
                    v = float(v)
                elif f.type in ("int", int):
                    v = int(v)
                setattr(cfg, f.name, v)
        unknown = set(overrides or {}) - {f.name for f in fields(cls)}
        if unknown:
            raise KeyError(f"unknown pipeline settings: {sorted(unknown)}")
        return cfg


@dataclass
class Note:
    """Times are basic-pitch frame indexes; convert with frame_times() (not a fixed FPS:
    basic-pitch windows shift the grid slightly every 2 s)."""

    start: int  # frame
    end: int  # frame (exclusive)
    pitch: int  # MIDI
    amp: float
    bends: list[int] | None = None
    tag: str | None = None
    legato_conf: float | None = None
    pair: bool = False  # octave double-stop partner (kept out of melodic sequence logic)
    paired: bool = False  # melody note that has a partner
    tremolo: bool = False  # rapid alternate-pick burst ('กรอปิ๊ก')
    tremolo_conf: float | None = None
    tremolo_source: str | None = None
    tremolo_rate_hz: float | None = None
    tremolo_strokes: int | None = None
    legato_group_id: int | None = None
    legato_cluster: bool | None = None


def frame_times(n_frames: int) -> np.ndarray:
    from basic_pitch.note_creation import model_frames_to_time

    return model_frames_to_time(n_frames + 1)


# ------------------------------------------------------------------ model


def quiet_tf_logs() -> None:
    """Hide TensorFlow and basic-pitch start-up warnings. Only these loggers change; the root logger stays as set."""
    for name in ("absl", "tensorflow", "basic_pitch"):
        logging.getLogger(name).setLevel(logging.ERROR)


@lru_cache(maxsize=2)
def _model(gpu: bool):
    quiet_tf_logs()
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import Model

    model = Model(ICASSP_2022_MODEL_PATH)
    onnx_path = Path(ICASSP_2022_MODEL_PATH).with_suffix(".onnx") if not str(ICASSP_2022_MODEL_PATH).endswith(".onnx") else Path(ICASSP_2022_MODEL_PATH)
    if gpu:
        import onnxruntime as ort

        if "DmlExecutionProvider" in ort.get_available_providers():
            model.model = ort.InferenceSession(str(onnx_path), providers=["DmlExecutionProvider", "CPUExecutionProvider"])
    elif onnx_path.exists() and (os.environ.get("RENDER") or os.environ.get("MELODIFY_ORT_THREADS")):
        import onnxruntime as ort

        threads = max(1, int(os.environ.get("MELODIFY_ORT_THREADS", "1")))
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        model.model = ort.InferenceSession(str(onnx_path), sess_options=opts, providers=["CPUExecutionProvider"])
    return model


def run_model(wav: Path, gpu: bool) -> dict[str, np.ndarray]:
    model = _model(gpu)  # first: silences basic-pitch's "tensorflow not installed" warnings
    from basic_pitch.inference import run_inference

    return run_inference(str(wav), model)


# ------------------------------------------------------------------ steps


def estimate_tuning_cents(contour: np.ndarray) -> float:
    """Circular mean of contour peak positions within a semitone, in cents (-50..50)."""
    if contour.size == 0:
        return 0.0
    peak = contour.max(axis=1)
    frames = np.where(peak > 0.5)[0]
    if len(frames) < 20:
        return 0.0
    idx = contour[frames].argmax(axis=1)
    # parabolic refinement
    left = contour[frames, np.clip(idx - 1, 0, contour.shape[1] - 1)]
    mid = contour[frames, idx]
    right = contour[frames, np.clip(idx + 1, 0, contour.shape[1] - 1)]
    denom = left - 2 * mid + right
    delta = np.where(np.abs(denom) > 1e-9, 0.5 * (left - right) / denom, 0.0)
    semis = (idx + np.clip(delta, -0.5, 0.5)) / 3.0  # 3 contour bins per semitone
    # Measured on exact harmonic tones: contour peaks sit ~1 bin (33 cents) above
    # the documented A0 grid, so remove that bias (worker/tests/test_pipeline.py).
    semis -= CONTOUR_BIAS_CENTS / 100
    angles = 2 * np.pi * (semis - np.round(semis))
    w = peak[frames]
    mean = np.angle(np.sum(w * np.exp(1j * angles)))
    return float(mean / (2 * np.pi) * 100)


def notes_from_output(out: dict[str, np.ndarray], cfg: PipelineConfig) -> list[Note]:
    from basic_pitch.note_creation import get_pitch_bends, output_to_notes_polyphonic

    raw = output_to_notes_polyphonic(
        out["note"], out["onset"],
        onset_thresh=cfg.onset_threshold, frame_thresh=cfg.frame_threshold,
        infer_onsets=True, min_note_len=max(1, round(cfg.min_note_ms / 1000 * FPS)),
        min_freq=None, max_freq=None, melodia_trick=True,
    )
    with_bends = get_pitch_bends(out["contour"], raw)
    notes = [Note(int(s), int(e), int(p), float(a), b) for s, e, p, a, b in with_bends]
    notes.sort(key=lambda n: (n.start, n.pitch))
    return notes


def semitone_offset(notes: list[Note], prof: dict, reach: int = 3) -> int:
    """Semitones the phin is tuned away from the profile, 0 when unclear. The scale must fit clearly better
    AND the open strings must have moved too: a standard phin played in another key keeps its open strings."""
    reliable = [n for n in notes if n.amp >= 0.3 and n.end - n.start >= 8]
    if len(reliable) < 12 or reliable[-1].start - reliable[0].start < 2 * FPS:
        return 0  # too little played to tell (same bar as detect_phin_lai)
    weight = [min(n.end - n.start, 30) * n.amp for n in reliable]

    def fit(k: int) -> float:
        return sum(w for n, w in zip(reliable, weight) if (n.pitch - k) % 12 in prof["scale_pcs"])

    def open_strings(k: int) -> float:
        return sum(w for n, w in zip(reliable, weight) if n.pitch - k in prof["strings"])

    best = max(range(-reach, reach + 1), key=lambda k: (fit(k), -abs(k)))
    clear = fit(best) - fit(0) > 0.15 * sum(weight) and open_strings(best) > open_strings(0)
    return best if clear else 0


def shift_bins(m: np.ndarray, bins: int) -> np.ndarray:
    """Posteriorgram moved down by `bins` pitch bins (up when negative); vacated bins are silent."""
    out = np.zeros_like(m)
    if bins > 0:
        out[:, :-bins] = m[:, bins:]
    else:
        out[:, -bins:] = m[:, : m.shape[1] + bins]
    return out


def fold_range(notes: list[Note], lo: int, hi: int) -> list[Note]:
    out = []
    for n in notes:
        p = n.pitch
        while p < lo:
            p += 12
        while p > hi:
            p -= 12
        if lo <= p <= hi:
            n.pitch = p
            out.append(n)
    return out


def drone_filter(notes: list[Note], drone_pitches: set[int], cfg: PipelineConfig,
                 onset_gram: np.ndarray | None = None) -> list[Note]:
    """Drop drone-string notes (exact MIDI pitch of an open drone string) that ring under the melody.

    A drone-pitch note is kept only if it stands alone (the melody itself playing
    that pitch). It is dropped when another note starts within `drone_together_ms`
    (drone strummed with the melody), or when it is long and other notes start
    while it rings. Octave-pair members are never dropped; with `octave_pairs` on, a drone-pitch note
    with a clear model onset and an octave partner starting with it is kept for melody_line to judge.
    """
    if not drone_pitches:
        return notes
    together = cfg.drone_together_ms / 1000 * FPS
    long_frames = cfg.drone_long_ms / 1000 * FPS
    melody_starts = np.array(sorted(n.start for n in notes if n.pitch not in drone_pitches))
    out = []
    for n in notes:
        if n.pitch not in drone_pitches or n.pair or n.paired:
            out.append(n)
            continue
        if cfg.octave_pairs and _octave_partner_near(n, notes, together, onset_gram):
            out.append(n)
            continue
        if len(melody_starts):
            near = np.abs(melody_starts - n.start).min() <= together
            inside = np.sum((melody_starts > n.start) & (melody_starts < n.end))
            if near or (n.end - n.start > long_frames and inside >= 1):
                continue
        out.append(n)
    return out


def _octave_partner_near(n: Note, notes: list[Note], together: float, onset_gram: np.ndarray | None) -> bool:
    if _model_onset_strength(n, onset_gram) < 0.5:
        return False
    return any(abs(m.pitch - n.pitch) == 12 and abs(m.start - n.start) <= together for m in notes if m is not n)


def _attach_pairs(chosen: list[Note], groups: list[list[Note]], cfg: PipelineConfig, frames: np.ndarray | None,
                  prof: dict | None, onset_gram: np.ndarray | None) -> list[Note]:
    """Insert each melody note's octave partner (if any) right after it, flagged `pair`."""
    result: list[Note] = []
    for i, (n, group) in enumerate(zip(chosen, groups)):
        result.append(n)
        strength = None if onset_gram is None else (lambda x: _model_onset_strength(x, onset_gram))
        m = find_octave_partner(n, group, cfg, frames, prof, strength)
        if m is None:
            continue
        m.start = n.start  # struck together
        if i + 1 < len(chosen) and chosen[i + 1].start > m.start:
            m.end = min(m.end, chosen[i + 1].start)
        m.end = max(m.end, m.start + 1)
        m.pair, n.paired = True, True
        result.append(m)
    return result


def melody_line(notes: list[Note], scale_pcs: set[int] | None, cfg: PipelineConfig,
                frames: np.ndarray | None = None, prof: dict | None = None,
                onset_gram: np.ndarray | None = None) -> list[Note]:
    """Group notes starting together; choose one per group with Viterbi. With `octave_pairs`,
    also keep one octave partner per chosen note (frames/prof/onset_gram feed the partner tests)."""
    if not notes:
        return notes
    win = cfg.cluster_ms / 1000 * FPS
    simultaneous_win = 25.0 / 1000 * FPS
    groups: list[list[Note]] = []
    for n in notes:
        if groups:
            anchor = groups[-1][0]
            start_diff = n.start - anchor.start
            overlap = max(0, min(anchor.end, n.end) - max(anchor.start, n.start))
            min_dur = max(1, min(anchor.end - anchor.start, n.end - n.start))
            if start_diff <= win and (overlap >= 0.5 * min_dur or start_diff <= simultaneous_win):
                groups[-1].append(n)
                continue
        groups.append([n])

    def emit(n: Note, group: list[Note]) -> float:
        top = max(g.pitch for g in group)
        score = n.amp
        if scale_pcs is not None and n.pitch % 12 in scale_pcs:
            score += cfg.in_scale_bonus
        if n.pitch == top:
            score += cfg.top_voice_bonus
        if prof and n.pitch in prof["strings"] and any(
                g.pitch not in prof["strings"] and (g.pitch - n.pitch) % 12 for g in group):  # an octave may be its own harmonic
            score -= cfg.open_string_penalty
        if not prof or n.pitch not in prof["drone_pitches"]:  # a struck drone is still the drone
            score += cfg.struck_bonus * _model_onset_strength(n, onset_gram)
        return -score

    cost = [np.array([emit(n, groups[0]) for n in groups[0]])]
    back: list[np.ndarray] = [np.full(len(groups[0]), -1)]
    for gi in range(1, len(groups)):
        prev, cur = groups[gi - 1], groups[gi]
        trans = np.array([[cfg.jump_cost * abs(c.pitch - p.pitch) for p in prev] for c in cur])
        total = trans + cost[-1][None, :]
        back.append(total.argmin(axis=1))
        cost.append(total.min(axis=1) + np.array([emit(n, cur) for n in cur]))
    k = int(cost[-1].argmin())
    chosen = []
    for gi in range(len(groups) - 1, -1, -1):
        chosen.append(groups[gi][k])
        k = int(back[gi][k])
    chosen.reverse()
    chosen_groups = groups
    # A held note ends when the next melody note starts.
    for a, b in zip(chosen, chosen[1:]):
        a.end = min(a.end, b.start) if b.start > a.start else a.end
    if cfg.octave_pairs:
        return _attach_pairs(chosen, chosen_groups, cfg, frames, prof, onset_gram)
    return chosen


def octave_fix(notes: list[Note], frames: np.ndarray, lo: int, cfg: PipelineConfig) -> list[Note]:
    """Move a note down an octave only when it is a lone leap up from both neighbours
    (a harmonic picked instead of the fundamental) AND the posteriorgram has
    comparable energy an octave below. Plucked strings show energy there often,
    so the energy test alone moved real notes down. Octave-pair members are skipped and are
    never a neighbour."""
    melodic = [n for n in notes if not n.pair]
    for i, n in enumerate(melodic):
        if n.paired:
            continue
        b = n.pitch - MIDI_OFFSET
        below = b - 12
        if below < 0 or n.pitch - 12 < lo:
            continue
        neigh = [m.pitch for m in (melodic[i - 1] if i else None, melodic[i + 1] if i + 1 < len(melodic) else None) if m]
        if not neigh or min(n.pitch - p for p in neigh) < 9:
            continue
        seg = frames[n.start : max(n.end, n.start + 1)]
        e_here, e_below = seg[:, b].mean(), seg[:, below].mean()
        if e_below >= cfg.octave_ratio * e_here:
            n.pitch -= 12
    return notes


def scale_snap(notes: list[Note], frames: np.ndarray, scale_pcs: set[int] | None, cfg: PipelineConfig) -> list[Note]:
    if not scale_pcs:
        return notes
    for n in notes:
        if n.pitch % 12 in scale_pcs or n.amp >= cfg.snap_max_conf:
            continue
        seg = frames[n.start : max(n.end, n.start + 1)]
        options = [p for p in (n.pitch - 1, n.pitch + 1) if p % 12 in scale_pcs and 0 <= p - MIDI_OFFSET < frames.shape[1]]
        if options:
            n.pitch = max(options, key=lambda p: seg[:, p - MIDI_OFFSET].mean())
    return notes


def _is_square_stepped(run: list[Note], contour: np.ndarray) -> bool:
    """True when contour frames inside each note sit cleanly at discrete semitone plateaus
    (real mordent / trill) rather than continuous sinusoidal vibrato wobble."""
    if contour.size == 0 or contour.ndim != 2:
        return False
    n_frames, n_bins = contour.shape
    clean_notes = 0
    checked = 0
    for r in run:
        lo_f = max(0, r.start + 1)
        hi_f = min(n_frames, r.end - 1)
        if hi_f <= lo_f:
            lo_f = max(0, r.start)
            hi_f = min(n_frames, max(r.end, r.start + 1))
        if hi_f <= lo_f:
            continue
        b_lo = max(0, (r.pitch - 2 - MIDI_OFFSET) * 3 + 1)
        b_hi = min(n_bins, (r.pitch + 2 - MIDI_OFFSET) * 3 + 2)
        if b_hi <= b_lo:
            continue
        errs: list[float] = []
        for f in range(lo_f, hi_f):
            row = contour[f, b_lo:b_hi]
            idx = int(np.argmax(row))
            if float(row[idx]) < 0.25:
                continue
            p_f = (b_lo + idx - 1.0) / 3.0 + MIDI_OFFSET
            errs.append(abs(p_f - r.pitch))
        if errs:
            checked += 1
            if float(np.median(errs)) <= 0.30:
                clean_notes += 1
    return checked >= 2 and (clean_notes / checked) >= 0.8


def merge_vibrato(notes: list[Note], onset_frames: np.ndarray, cfg: PipelineConfig,
                  contour: np.ndarray | None = None) -> list[Note]:
    """Runs of short notes within +-1 semitone of the first, with no pluck between them -> one (~) note.

    Skips tremolo notes and protects trills plus square-stepped >= 30 ms 3-note mordents."""
    max_len = cfg.vibrato_max_ms / 1000 * FPS
    win = cfg.legato_window_ms / 1000 * FPS
    trill_min = cfg.trill_min_note_ms / 1000 * FPS
    mordent_min = 30.0 / 1000 * FPS
    out: list[Note] = []
    i = 0
    while i < len(notes):
        if notes[i].tremolo:
            out.append(notes[i])
            i += 1
            continue
        run = [notes[i]]
        j = i + 1
        while (
            not notes[i].pair and not notes[i].paired
            and j < len(notes)
            and not notes[j].pair and not notes[j].paired
            and not notes[j].tremolo
            and abs(notes[j].pitch - run[0].pitch) <= 1
            and notes[j].pitch != run[-1].pitch
            and run[-1].end - run[-1].start <= max_len
            and not _plucked(notes[j].start, onset_frames, win)
        ):
            run.append(notes[j])
            j += 1
        is_mordent = (
            cfg.protect_trills
            and len(run) == 3
            and run[0].pitch == run[2].pitch
            and abs(run[1].pitch - run[0].pitch) in (1, 2)
            and all(n.end - n.start >= mordent_min for n in run)
            and (contour is None or _is_square_stepped(run, contour))
        )
        is_square_trill = (
            cfg.protect_trills
            and contour is not None
            and len(run) >= 3
            and is_trill(run, mordent_min)
            and _is_square_stepped(run, contour)
        )
        if len(run) >= 3 and not (cfg.protect_trills and is_trill(run, trill_min)) and not is_mordent and not is_square_trill:
            counts: dict[int, int] = {}
            for r in run:
                counts[r.pitch] = counts.get(r.pitch, 0) + (r.end - r.start)
            conf = round(min(0.9, 0.55 + 0.05 * len(run)), 3)  # 3 wobbles -> 0.7
            merged = Note(run[0].start, run[-1].end, max(counts, key=counts.get), max(r.amp for r in run), None, "~", conf)
            out.append(merged)
        else:
            out.extend(run)
        i = j
    # Long notes whose pitch bends wobble around the centre are vibrato too.
    for n in out:
        if n.tag is None and not n.pair and not n.tremolo and n.bends and len(n.bends) > 20:
            b = np.array(n.bends, dtype=float)
            if 1.0 <= b.std() and np.abs(b).max() <= 3:
                n.tag = "~"
                n.legato_conf = round(float(min(0.8, 0.3 + 0.2 * b.std())), 3)  # std 1 -> 0.5
    return out


def flux_envelope(wav_y: np.ndarray, sr: int, cfg: PipelineConfig) -> np.ndarray:
    """High-band spectral flux, one value per librosa frame (hop 256, true time)."""
    import librosa

    S = np.abs(librosa.stft(wav_y, n_fft=1024, hop_length=256))
    freqs = librosa.fft_frequencies(sr=sr, n_fft=1024)
    return librosa.onset.onset_strength(S=librosa.amplitude_to_db(S[freqs >= cfg.flux_fmin]), sr=sr, hop_length=256)


def flux_onsets(wav_y: np.ndarray, sr: int, cfg: PipelineConfig, env: np.ndarray | None = None) -> np.ndarray:
    """Onset frames (librosa frames, hop 256) from high-band spectral flux."""
    import librosa

    if env is None:
        env = flux_envelope(wav_y, sr, cfg)
    on = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=256, delta=cfg.flux_delta, wait=cfg.flux_wait, units="frames")
    return np.asarray(on)


def attack_times(env: np.ndarray, peaks: np.ndarray, sr: int, lag_s: float) -> tuple[np.ndarray, np.ndarray]:
    """Pluck times (s) and strengths of flux peaks: parabolic sub-frame peak minus the envelope lag."""
    t, w = [], []
    for p in np.asarray(peaks, dtype=int):
        if not 0 <= p < len(env):
            continue
        d = 0.0
        if 0 < p < len(env) - 1:
            a, b, c = env[p - 1], env[p], env[p + 1]
            den = a - 2 * b + c
            if den < 0:
                d = float(np.clip(0.5 * (a - c) / den, -0.5, 0.5))
        t.append((p + d) * 256 / sr - lag_s)
        w.append(float(env[p]))
    return np.array(t, dtype=float), np.array(w, dtype=float)


def refine_onsets(starts: list[float], ends: list[float], attacks: np.ndarray, strength: np.ndarray,
                  max_shift_s: float) -> list[float]:
    """Move each start (s) to the strongest attack within +-max_shift_s. A start never moves to
    or before the previous note's (refined) start, nor to or past its own end."""
    attacks = np.asarray(attacks, dtype=float)
    strength = np.asarray(strength, dtype=float)
    out: list[float] = []
    for s, e in zip(starts, ends):
        prev = out[-1] if out else -np.inf
        ok = (np.abs(attacks - s) <= max_shift_s) & (attacks > prev) & (attacks < e) & (attacks >= 0)
        if ok.any():
            k = np.flatnonzero(ok)
            s = float(attacks[k[np.argmax(strength[k])]])
        out.append(s)
    return out


def _plucked(frame: int, onsets: np.ndarray, win: float) -> bool:
    return bool(len(onsets)) and bool(np.abs(onsets - frame).min() <= win)


def _model_onset_strength(n: Note, onset_gram: np.ndarray | None) -> float:
    """Peak basic-pitch onset activation around `n.start` for `n.pitch`."""
    if onset_gram is None:
        return 0.0
    b = n.pitch - MIDI_OFFSET
    if not 0 <= b < onset_gram.shape[1]:
        return 0.0
    return float(onset_gram[max(0, n.start - 2) : n.start + 3, b].max(initial=0.0))


def _model_plucked(n: Note, onset_gram: np.ndarray | None, thresh: float) -> bool:
    """basic-pitch's own onset head says this pitch was struck here."""
    return onset_gram is not None and _model_onset_strength(n, onset_gram) >= thresh


def same_string(a: int, b: int, strings: list[int], max_fret: int, fret_steps: list[int] | None = None) -> bool:
    """One string (open MIDI pitch) can play both pitches within frets 0..max_fret."""
    lo, hi = min(a, b), max(a, b)
    return any(s <= lo and hi <= s + max_fret
               and (fret_steps is None or (lo - s in fret_steps and hi - s in fret_steps)) for s in strings)


def _step_allowed(a: Note, b: Note, cfg: PipelineConfig, strings: list[int] | None, max_fret: int | None,
                  fret_steps: list[int] | None) -> bool:
    step = abs(b.pitch - a.pitch)
    one_string = bool(strings) and max_fret is not None and same_string(a.pitch, b.pitch, strings, max_fret, fret_steps)
    if strings and max_fret is not None and not one_string:
        return False
    return step <= 4 or (one_string and step <= cfg.legato_max_step_same_string)


def tag_legato(notes: list[Note], onsets: np.ndarray, cfg: PipelineConfig, onset_gram: np.ndarray | None = None,
               strings: list[int] | None = None, max_fret: int | None = None,
               reattack: np.ndarray | None = None, hfc: np.ndarray | None = None,
               times: np.ndarray | None = None, sr: int = 22050,
               transient_feats: TransientFeatures | None = None,
               contour: np.ndarray | None = None, fret_steps: list[int] | None = None) -> list[Note]:
    """Fail-closed OR-veto legato v2 tagger for 2-4 note single-pluck H/P chains.

    Any strong pick/re-attack/slide cue vetoes H/P (no 0.35 sensor-disagreement auto-tagging).
    When `transient_feats` (hop=128) is supplied, `pick_attack_probability` scores the tight
    [-12, +18] ms transition window. Verifies `valid_chain_strings` across 2-4 note chains and
    suppresses candidates below `cfg.legato_min_conf` (0.55; >= 0.70 sure, 0.55-0.69 unsure)."""
    win = cfg.legato_window_ms / 1000 * FPS
    gap = cfg.legato_gap_ms / 1000 * FPS
    use_env = cfg.legato_envelope and reattack is not None
    melodic = [n for n in notes if not n.pair]
    if len(melodic) < 2:
        return notes

    def _to_ms(frame: int) -> float:
        if times is not None and len(times) > 0:
            return float(times[min(max(frame, 0), len(times) - 1)]) * 1000.0
        return float(frame) * 1000.0 / FPS

    chain_pitches: list[int] = [melodic[0].pitch]
    for a, b in zip(melodic, melodic[1:]):
        if (
            b.tag
            or b.pitch == a.pitch
            or a.paired
            or b.paired
            or a.tremolo
            or b.tremolo
            or a.tag == "~"
            or b.tag == "~"
            or not _step_allowed(a, b, cfg, strings, max_fret, fret_steps)
            or b.start - a.end > gap
        ):
            chain_pitches = [b.pitch]
            continue

        candidate_chain = chain_pitches + [b.pitch]
        if len(candidate_chain) > 4:
            chain_pitches = [b.pitch]
            continue
        if strings and max_fret is not None:
            valid = valid_chain_strings(candidate_chain, strings, max_fret, max_reach=cfg.legato_max_step_same_string)
            if not any(fret_steps is None or all(p - strings[i] in fret_steps for p in candidate_chain) for i in valid):
                chain_pitches = [b.pitch]
                continue

        if cfg.legato_hfc and hfc is not None and times is not None and hfc_hit(hfc, times, b.start, sr, cfg.legato_hfc_db, win / 2):
            chain_pitches = [b.pitch]
            continue
        if contour is not None and is_slide_transition(contour, a.end, b.start, a.pitch, b.pitch):
            chain_pitches = [b.pitch]
            continue

        flux_hit = _plucked(b.start, onsets, win)
        env_hit = use_env and _plucked(b.start, reattack, win / 2)
        onset_val = _model_onset_strength(b, onset_gram)

        if transient_feats is not None:
            if b.amp < 0.42 or b.amp < 0.45 * a.amp:
                chain_pitches = [b.pitch]
                continue
            p_pick, cues = pick_attack_probability(transient_feats, _to_ms(b.start), _to_ms(a.end), onset_val)
            high_onset_corroborated = (
                onset_gram is not None
                and onset_val >= cfg.model_onset_thresh
                and (
                    float(cues["env_continuity_db"]) > 0.3
                    or float(cues["hf_rise_db"]) > 4.5
                    or float(cues["gap_dip_db"]) > 3.5
                )
            )
            if p_pick >= 0.55 or bool(cues["strong_hf_click"]) or env_hit or high_onset_corroborated:
                chain_pitches = [b.pitch]
                continue
            conf = (
                (1.0 - p_pick)
                - 0.08 * max(0.0, float(cues["env_continuity_db"]))
                - (0.08 if flux_hit else 0.0)
                + (0.03 if use_env and not env_hit else 0.0)
            )
            conf = max(0.0, min(0.98, conf))
        else:
            if flux_hit or env_hit:
                chain_pitches = [b.pitch]
                continue
            if onset_gram is not None and onset_val >= cfg.model_onset_thresh:
                chain_pitches = [b.pitch]
                continue
            base = max(0.6, min(0.98, 1.0 - 0.35 * (onset_val / max(cfg.model_onset_thresh, 0.01))))
            conf = min(0.98, base + 0.05) if use_env else base

        # When the independent librosa pluck detector fires, two detectors disagree:
        # only a "sure" score may still tag it (never a 0.55-0.69 "unsure" guess).
        min_conf = cfg.legato_sure_conf if flux_hit else cfg.legato_min_conf
        if conf < min_conf:
            chain_pitches = [b.pitch]
            continue

        b.tag = "h" if b.pitch > a.pitch else "p"
        b.legato_conf = round(conf, 3)
        chain_pitches = candidate_chain
    return notes


def _tag_legato_model(notes, cfg, strings, max_fret, y, sr, times, model, hfc=None,
                      onsets=None, reattack=None, onset_gram=None, fret_steps=None):
    """Fail-closed second opinion on rule-tagged H/P: the experimental classifier may only
    remove a tag (its scores are not calibrated, so it never adds one below legato_min_conf)."""
    from .legato_model import features, predict

    melodic = [n for n in notes if not n.pair]
    for a, b in zip(melodic, melodic[1:]):
        if b.tag not in ("h", "p") or b.pitch == a.pitch or a.paired or b.paired:
            continue
        if a.tremolo or b.tremolo or a.tag == "~":
            continue
        if not _step_allowed(a, b, cfg, strings, max_fret, fret_steps) or b.start - a.end > cfg.legato_gap_ms / 1000 * FPS:
            continue
        if min(a.start, a.end, b.start) < 0 or max(a.start, a.end, b.start) >= len(times):
            continue
        win = cfg.legato_window_ms / 1000 * FPS
        flux_hit = onsets is not None and _plucked(b.start, onsets, win)
        env_hit = cfg.legato_envelope and reattack is not None and _plucked(b.start, reattack, win / 2)
        strong_head = onset_gram is not None and _model_onset_strength(b, onset_gram) >= cfg.model_onset_thresh * 1.4
        if (flux_hit and (env_hit or not cfg.legato_envelope or reattack is None)) or strong_head:
            b.tag, b.legato_conf = None, None
            continue
        if cfg.legato_hfc and hfc is not None and hfc_hit(hfc, times, b.start, sr, cfg.legato_hfc_db,
                                                        cfg.legato_window_ms / 1000 * FPS / 2):
            b.tag, b.legato_conf = None, None
            continue
        x = features(y, sr, float(times[b.start]), a.pitch, b.pitch,
                     float(times[b.start] - times[a.start]), float(times[a.end] - times[a.start]),
                     a.amp, b.amp)
        if predict(model, x) < 0.5:
            b.tag, b.legato_conf = None, None
    return notes


def _load_legato_classifier(cfg):
    """Return an explicit, valid experimental model, otherwise keep the rules."""
    if not cfg.legato or not cfg.legato_model:
        return None
    import json
    from .legato_model import validate_model

    try:
        if not cfg.legato_model_path:
            raise ValueError("legato_model_path is empty")
        model = json.loads(Path(cfg.legato_model_path).read_text(encoding="utf-8"))
        validate_model(model)
        return model
    except (OSError, ValueError, KeyError, TypeError, IndexError, OverflowError, AttributeError) as exc:
        log.warning("legato_model unavailable (%s); using rule-based detection", exc)
        return None


MAJOR = (0, 2, 4, 5, 7, 9, 11)


def detect_do_pc(notes: list[Note]) -> int:
    hist = np.zeros(12)
    for n in notes:
        hist[n.pitch % 12] += max(4, n.end - n.start) * n.amp
    scores = [sum(hist[(d + k) % 12] for k in MAJOR) + 0.3 * hist[d] + 0.2 * hist[(d + 9) % 12] for d in range(12)]
    return int(np.argmax(scores))


def estimate_bpm(y: np.ndarray, sr: int) -> float | None:
    """Tremolo-safe tempo estimate: smooth >6 Hz pick ripple from onset envelope before beat_track."""
    import librosa
    from scipy.signal import butter, sosfiltfilt

    if len(y) < sr * 3:
        return None
    # Mel spectrogram in blocks: the STFT of a whole song is what ran Render (512 MB) out of memory.
    pad, n = np.pad(y, 1024), 1 + len(y) // 256
    mel = np.concatenate([
        librosa.feature.melspectrogram(sr=sr, S=np.abs(librosa.stft(
            pad[i * 256 : (min(n, i + 2048) - 1) * 256 + 2048], n_fft=2048, hop_length=256, center=False)) ** 2)
        for i in range(0, n, 2048)], axis=1)
    oenv = librosa.onset.onset_strength(S=librosa.power_to_db(mel), sr=sr, hop_length=256)
    fps = sr / 256.0
    if len(oenv) >= 16 and fps > 12.0:
        sos = butter(2, 6.0, btype="lowpass", fs=fps, output="sos")
        oenv = np.maximum(0.0, sosfiltfilt(sos, oenv))
    if not oenv.any():
        return None
    # beat_track's tempo step, averaging the tempogram in blocks; the beats it also places are never read
    win = int(librosa.time_to_frames(8.0, sr=sr, hop_length=256))
    seg = librosa.util.frame(np.pad(oenv, win // 2, mode="linear_ramp"), frame_length=win, hop_length=1)[:, : len(oenv)]
    window = librosa.filters.get_window("hann", win)[:, None]
    tg = sum(librosa.util.normalize(librosa.autocorrelate(seg[:, i : i + 512] * window, axis=0), axis=0).sum(axis=1)
             for i in range(0, len(oenv), 512)) / len(oenv)
    t = float(np.atleast_1d(librosa.feature.tempo(tg=tg[:, None], sr=sr, hop_length=256))[0])
    return round(t, 1) if t > 0 else None


def detect_phin_lai(notes: list[Note]) -> PhinLai | None:
    """Compare both profiles before any processing that assumes the chosen lai."""
    yai, noi = resolve("phin", "yai", None), resolve("phin", "noi", None)
    reliable = [n for n in notes if 50 <= n.pitch <= 88 and n.amp >= 0.30 and n.end - n.start >= 8]
    if len(reliable) < 12 or max(n.start for n in reliable) - min(n.start for n in reliable) < 2 * FPS:
        return None

    hist = [0.0] * 12
    attacks: list[set[int]] = [set() for _ in range(12)]
    for n in reliable:
        pc = n.pitch % 12
        hist[pc] += min(n.end - n.start, 30) * n.amp
        attacks[pc].add(n.start // 8)  # nearby octave detections count as one attack
    total = sum(hist)
    for candidate, other in ((yai, noi), (noi, yai)):
        scale = candidate["scale_pcs"]
        unique = scale - other["scale_pcs"]
        support = sum(hist[pc] for pc in unique)
        contrary = sum(hist[pc] for pc in other["scale_pcs"] - scale)
        # One ringing pitch alone cannot establish a lai. Allow some passing notes and noise.
        if (all(len(attacks[pc]) >= 2 for pc in unique)
                and sum(hist[pc] for pc in scale) >= 0.82 * total
                and support >= 0.22 * total and contrary <= 0.08 * total):
            return "yai" if candidate is yai else "noi"
    return None


# ------------------------------------------------------------------ main


_HAS_VOICE_ROLE = "voice_role" in {f.name for f in fields(PitchContourEvent)}


def _refine_starts(notes: list[Note], starts: list[float], ends: list[float], attacks, cfg: PipelineConfig,
                   instrument: str) -> list[float]:
    """Onset refinement over melodic plucked notes; skip legato followers (h/p) and preserve tremolo [start, end]."""
    idx = [i for i, n in enumerate(notes) if not n.pair]
    att = np.asarray(attacks[0], dtype=float)
    strength = np.asarray(attacks[1], dtype=float)
    max_shift = cfg.onset_refine_ms / 1000.0
    out = list(starts)
    for k, i in enumerate(idx):
        n = notes[i]
        if n.tag in ("h", "p") or n.tremolo:
            if k and out[i] <= out[idx[k - 1]]:
                out[i] = out[idx[k - 1]] + 0.001
                ends[i] = max(ends[i], out[i] + 0.001)
            continue
        s = out[i]
        e = ends[i]
        prev = out[idx[k - 1]] if k else -np.inf
        ok = (np.abs(att - s) <= max_shift) & (att > prev) & (att < e) & (att >= 0)
        if ok.any():
            cand = np.flatnonzero(ok)
            s = float(att[cand[np.argmax(strength[cand])]])
        out[i] = s
        if k and not notes[idx[k - 1]].tremolo and (instrument == "phin" or notes[idx[k - 1]].pitch == n.pitch):
            pi = idx[k - 1]  # a held note ends where the next one now starts
            if ends[pi] > s and s < starts[i]:
                ends[pi] = max(s, out[pi] + 0.001)
    for i, n in enumerate(notes):
        if n.pair:
            out[i] = out[i - 1]
            ends[i] = max(min(ends[i], ends[i - 1]), out[i] + 0.001)
    return out


def transcribe(wav: Path, instrument: str = "phin", lai: str | None = None, tuning: str | None = None,
               cfg: PipelineConfig | None = None) -> TranscriptionResult:
    import librosa
    import soundfile as sf

    cfg = cfg or PipelineConfig()
    prof = resolve(instrument, lai, tuning)
    if instrument == "guitar" and cfg.capo:
        if not isinstance(cfg.capo, int) or not 0 <= cfg.capo <= 7:
            raise ValueError("capo must be between 0 and 7")
        prof["strings"] = [pitch + cfg.capo for pitch in prof["strings"]]
        prof["max_fret"] -= cfg.capo
    t: dict[str, float] = {}
    clock = time.perf_counter()

    def lap(name: str) -> None:
        nonlocal clock
        now = time.perf_counter()
        t[name] = round((now - clock) * 1000, 1)
        clock = now

    y, sr = librosa.load(str(wav), sr=22050, mono=True)
    lap("load")
    speech = None  # W2-2: speech intervals (s), None = mask off or VAD unavailable
    if cfg.speech_mask:
        speech = speech_intervals(y, sr)
        lap("vad")
    if cfg.highpass_hz > 0:
        y = highpass(y, sr, cfg.highpass_hz)
    if cfg.normalize_audio:
        y = normalize_loudness(y, cfg.normalize_rms_db, cfg.normalize_peak_db)
    if cfg.highpass_hz > 0 or cfg.normalize_audio:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "preprocessed.wav"
            sf.write(p, y, sr)
            out = run_model(p, cfg.gpu)
    else:
        out = run_model(wav, cfg.gpu)
    lap("model")

    cents = estimate_tuning_cents(out["contour"]) if cfg.tuning else 0.0
    stretch = 1.0  # model time = original time * stretch
    if cfg.tuning and abs(cents) >= cfg.tuning_min_cents:
        # Resample instead of a phase-vocoder pitch shift: playing the audio
        # `stretch` times slower lowers the pitch by exactly `cents` with no
        # artifacts; times are scaled back below.
        stretch = 2 ** (cents / 1200)
        slowed = librosa.resample(y, orig_sr=sr, target_sr=sr * stretch, res_type="soxr_hq")
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "retuned.wav"
            sf.write(p, slowed, sr)
            out = run_model(p, cfg.gpu)
        lap("tuning")

    raw_notes = notes_from_output(out, cfg)
    times = frame_times(out["contour"].shape[0]) / stretch  # back to original time
    if cfg.drum_gate and instrument == "phin":
        raw_notes = drum_gate(raw_notes, y, sr, times, cfg.drum_max_conf, cfg.drum_low_share, stretch)
    lap("notes")
    detected = detect_phin_lai(raw_notes) if cfg.check_phin_lai and instrument == "phin" else None
    offset = 0
    if cfg.key_offset and instrument == "phin" and detected in (None, prof["lai"]):
        offset = semitone_offset(raw_notes, prof)
    if offset:
        out = {k: shift_bins(v, offset * (3 if k == "contour" else 1)) for k, v in out.items()}
        raw_notes = notes_from_output(out, cfg)
        if cfg.drum_gate:  # the notes were made again; they now read `offset` semitones below the audio
            raw_notes = drum_gate(raw_notes, y, sr, times, cfg.drum_max_conf, cfg.drum_low_share,
                                  stretch * 2 ** (offset / 12))
    if speech:
        raw_notes = mask_speech(raw_notes, speech, times, cfg.speech_amp_scale, cfg.speech_min_ms)
    onsets = np.array([])
    env = peaks = None
    if cfg.vibrato or cfg.legato or cfg.onset_refine:
        env = flux_envelope(y, sr, cfg)
        peaks = flux_onsets(y, sr, cfg, env)
        # Lag-compensated librosa flux peaks (hop 256) -> basic-pitch frame indexes aligned with attack_times()
        lag_s = cfg.onset_refine_lag_ms / 1000.0
        onsets = np.searchsorted(times, np.maximum(0.0, peaks * 256 / sr - lag_s))
    reattack = None
    if cfg.legato and cfg.legato_envelope:
        reattack = reattack_frames(energy_envelope(y, sr), times, sr, cfg.reattack_db)
    hfc = band_energy(y, sr) if cfg.legato and cfg.legato_hfc else None
    transient_feats = (
        extract_transient_features(y, sr, flux_fmin=cfg.flux_fmin, flux_delta=cfg.flux_delta, flux_wait=cfg.flux_wait)
        if (cfg.legato or cfg.tremolo)
        else None
    )
    legato_classifier = _load_legato_classifier(cfg)
    attacks = attack_times(env, peaks, sr, cfg.onset_refine_lag_ms / 1000) if cfg.onset_refine and env is not None else None
    lap("onset_analysis")
    bpm = estimate_bpm(y, sr)
    beat_ms = 60000.0 / bpm if bpm and bpm > 0 else 500.0
    lap("bpm")

    def arrange(notes: list[Note], prof: dict, lap) -> TranscriptionResult:
        if cfg.range_fold and instrument == "phin":
            notes = fold_range(notes, *prof["range"])
        if cfg.note_gate:
            notes = note_gate(notes, cfg.note_gate_amp, cfg.note_gate_min_ms, FPS)
        if cfg.drone_filter and instrument == "phin":
            notes = drone_filter(notes, prof["drone_pitches"], cfg, out["onset"])
        if cfg.melody_line and instrument == "phin":
            notes = melody_line(notes, prof["scale_pcs"], cfg, out["note"], prof, out["onset"])
        if cfg.octave_fix:
            notes = octave_fix(notes, out["note"], prof["range"][0], cfg)
        if cfg.scale_snap and instrument == "phin":
            notes = scale_snap(notes, out["note"], prof["scale_pcs"], cfg)
        lap("clean")
        if cfg.tremolo:
            notes = collapse_tremolo(notes, transient_feats, beat_ms, cfg, times=times)
        if cfg.vibrato:
            notes = merge_vibrato(notes, onsets, cfg, contour=out["contour"])
        if cfg.legato:
            strings = prof["strings"] if cfg.legato_same_string else None
            fret_steps = load_profile(instrument).get("fret_steps")
            notes = tag_legato(
                notes, onsets, cfg, out["onset"], strings, prof["max_fret"], reattack, hfc, times, sr,
                transient_feats=transient_feats, contour=out["contour"], fret_steps=fret_steps,
            )
            if legato_classifier is not None:
                notes = _tag_legato_model(notes, cfg, strings, prof["max_fret"], y, sr, times,
                                          legato_classifier, hfc, onsets, reattack, out["onset"], fret_steps)
            notes = group_legato_chains(notes, beat_ms, times=times)
        lap("tags")
        last = len(times) - 1
        starts = [float(times[n.start]) for n in notes]
        ends = [float(max(times[min(n.end, last)], times[n.start] + 0.001)) for n in notes]
        if notes and attacks is not None:
            starts = _refine_starts(notes, starts, ends, attacks, cfg, instrument)
            lap("onsets")
        do_pc = prof["do_pc"] if prof["do_pc"] is not None else detect_do_pc(notes)
        lap("key")

        events = [
            PitchContourEvent(
                start_ms=round(s * 1000),
                end_ms=max(round(e * 1000), round(s * 1000)),
                midi_pitch=n.pitch,
                confidence=round(min(1.0, n.amp), 3),
                legato_marker=n.tag,
                legato_confidence=n.legato_conf,
                legato_source=("ai" if n.tag else None),
                **({"voice_role": "pair"} if n.pair and _HAS_VOICE_ROLE else {}),
                **({"tremolo": True} if n.tremolo else {}),
                **({"tremolo_confidence": n.tremolo_conf} if n.tremolo and n.tremolo_conf is not None else {}),
                **({"tremolo_source": n.tremolo_source} if n.tremolo and n.tremolo_source is not None else {}),
                **({"tremolo_rate_hz": n.tremolo_rate_hz} if n.tremolo and n.tremolo_rate_hz is not None else {}),
                **({"tremolo_strokes": n.tremolo_strokes} if n.tremolo and n.tremolo_strokes is not None else {}),
                **({"legato_group_id": n.legato_group_id} if n.legato_group_id is not None else {}),
                **({"legato_cluster": n.legato_cluster} if n.legato_cluster is not None else {}),
            )
            for n, s, e in zip(notes, starts, ends)
        ]
        return TranscriptionResult(
            events=events, instrument=instrument, estimated_bpm=bpm,
            detected_root_midi=60 + do_pc, capo=cfg.capo if instrument == "guitar" else 0,
        )

    # A deliberate tuning override needs user input. Only offer to switch a matched pair.
    alternate_profile = None
    if detected and detected != prof["lai"] and prof["tuning"] == prof["lai"]:
        alternate_profile = resolve("phin", detected, None)
    alternate_notes = [replace(n) for n in raw_notes] if alternate_profile else []
    result = arrange(raw_notes, prof, lap)
    result.detected_phin_lai = detected
    if alternate_profile:
        alternate = arrange(alternate_notes, alternate_profile, lambda _: None)
        lap("alternate_lai")
        if alternate.events:
            result.alternate_phin_result = alternate
    result.timings_ms = {**t, "tuning_cents": round(cents, 1), "semitone_offset": offset}
    return result
