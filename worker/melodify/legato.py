"""Helpers for hammer-on/pull-off analysis, noise removal and phin octave double-stops.

Pure functions on frame indexes (basic-pitch frames, FPS = 22050/256) or plain arrays, so the
same cases can be ported to TypeScript (see eval/fixtures/stages). No import of pipeline.py.
"""

from __future__ import annotations

import numpy as np

HOP = 256
MIDI_OFFSET = 21


def energy_envelope(y: np.ndarray, sr: int, n_fft: int = 1024) -> np.ndarray:
    """Broadband power per librosa frame (hop 256, centred): sum of squared STFT magnitudes."""
    import librosa

    return (np.abs(librosa.stft(y, n_fft=n_fft, hop_length=HOP)) ** 2).sum(axis=0)


def rise_db(energy: np.ndarray, frame: float, sr: int, window_ms: float = 30.0) -> float:
    """dB rise of mean energy in the window after `frame` vs the window before it (envelope frames)."""
    n = max(1, round(window_ms / 1000 * sr / HOP))
    f = int(round(frame))
    if f < 1 or f >= len(energy):
        return 0.0
    cs = np.concatenate([[0.0], np.cumsum(energy)])
    lo, hi = max(0, f - n), min(len(energy), f + n)
    before = (cs[f] - cs[lo]) / (f - lo)
    after = (cs[hi] - cs[f]) / (hi - f)
    eps = 1e-8 * float(energy.max(initial=0.0)) + 1e-20
    return float(10 * np.log10((after + eps) / (before + eps)))


def reattack_frames(energy: np.ndarray, times: np.ndarray, sr: int, db: float, window_ms: float = 30.0) -> np.ndarray:
    """basic-pitch frame indexes whose time shows a re-attack (energy rise > `db`)."""
    hits = [i for i, t in enumerate(times) if rise_db(energy, t * sr / HOP, sr, window_ms) > db]
    return np.array(hits, dtype=int)


def highpass(y: np.ndarray, sr: int, hz: float) -> np.ndarray:
    """4th-order Butterworth high-pass, zero phase. Suggested: phin 70 Hz, guitar 50 Hz."""
    from scipy.signal import butter, sosfiltfilt

    sos = butter(4, hz, btype="highpass", fs=sr, output="sos")
    return sosfiltfilt(sos, y)


def note_gate(notes: list, min_amp: float, min_ms: float, fps: float) -> list:
    """Drop notes that are both quiet (amp < min_amp) and short (< min_ms)."""
    min_frames = min_ms / 1000 * fps
    return [n for n in notes if not (n.amp < min_amp and n.end - n.start < min_frames)]


def is_trill(run: list, min_frames: float) -> bool:
    """Run alternates between exactly two pitches 1-2 semitones apart, every note >= min_frames."""
    pitches = [n.pitch for n in run]
    if len(set(pitches)) != 2 or abs(pitches[0] - next(p for p in pitches if p != pitches[0])) not in (1, 2):
        return False
    if any(pitches[k] != pitches[k - 2] for k in range(2, len(pitches))):
        return False
    return all(n.end - n.start >= min_frames for n in run)


def two_strings(p1: int, p2: int, strings: list[int], max_fret: int) -> bool:
    """p1 and p2 can sound together: two different strings each reach one pitch within max_fret."""
    for i, a in enumerate(strings):
        for j, b in enumerate(strings):
            if i != j and a <= p1 <= a + max_fret and b <= p2 <= b + max_fret:
                return True
    return False


def find_octave_partner(n, group: list, cfg, frames: np.ndarray | None, prof: dict | None,
                        onset_strength) -> object | None:
    """Best same-cluster note exactly an octave from `n` that is a real second voice, else None.

    Activation test: mean posteriorgram value at the partner's pitch over its span; when no
    posteriorgram is supplied the partner's `amp` stands in for it. `onset_strength(note)` is the
    model onset activation, needed (>= 0.5) only when the partner sits on a drone pitch."""
    best = None
    for m in group:
        if m is n or abs(m.pitch - n.pitch) != 12 or m.amp < cfg.pair_min_amp_ratio * n.amp:
            continue
        if _activation(m, frames) < cfg.pair_min_frame:
            continue
        if prof is not None:
            if not two_strings(n.pitch, m.pitch, prof["strings"], prof["max_fret"]):
                continue
            if m.pitch in prof["drone_pitches"] and onset_strength(m) < 0.5:
                continue
        if best is None or m.amp > best.amp:
            best = m
    return best


def _activation(m, frames: np.ndarray | None) -> float:
    if frames is None:
        return m.amp
    b = m.pitch - MIDI_OFFSET
    if not 0 <= b < frames.shape[1]:
        return 0.0
    seg = frames[m.start : max(m.end, m.start + 1), b]
    return float(seg.mean()) if len(seg) else 0.0
