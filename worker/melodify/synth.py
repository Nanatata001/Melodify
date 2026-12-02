"""Karplus-Strong plucked-string synth for tests (never used to pass the accuracy gate)."""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

SR = 22050
OVERSAMPLE = 4  # finer delay-line length -> pitch accurate to a few cents


def pluck(midi: float, dur_s: float, decay: float = 0.996, seed: int = 0) -> np.ndarray:
    """One plucked note at SR. `midi` may be fractional (detuned strings)."""
    sr = SR * OVERSAMPLE
    freq = 440.0 * 2 ** ((midi - 69) / 12)
    period = max(2, int(round(sr / freq)))
    rng = np.random.default_rng(seed + int(midi * 100))
    buf = rng.uniform(-1, 1, period)
    n = int(dur_s * sr)
    blocks = []
    d = decay ** (1 / OVERSAMPLE)
    for _ in range(n // period + 1):
        blocks.append(buf)
        buf = d * 0.5 * (buf + np.roll(buf, -1))
    y = np.concatenate(blocks)[:n]
    return resample_poly(y, 1, OVERSAMPLE)


def render(notes: list[tuple[float, float]], total_s: float, drone: list[float] | None = None,
           drone_gain: float = 0.25, drone_every_s: float = 2.0) -> np.ndarray:
    """notes: (onset_s, midi). Each note rings until the next one. drone: MIDI pitches re-plucked every drone_every_s."""
    y = np.zeros(int(total_s * SR))

    def add(seg: np.ndarray, t: float) -> None:
        i = int(t * SR)
        k = min(len(seg), len(y) - i)
        if k > 0:
            y[i : i + k] += seg[:k]

    for k, (onset, midi) in enumerate(notes):
        end = notes[k + 1][0] if k + 1 < len(notes) else total_s
        add(pluck(midi, end - onset), onset)
    for d in drone or []:
        for t in np.arange(0, total_s, drone_every_s):
            add(pluck(d, min(drone_every_s, total_s - t), decay=0.999) * drone_gain, t)
    return 0.9 * y / (np.abs(y).max() or 1)


def _period(midi: float, sr: int) -> int:
    return max(2, int(round(sr / (440.0 * 2 ** ((midi - 69) / 12)))))


def render_legato(segments: list[tuple[float, float]], total_s: float, decay: float = 0.996,
                  seed: int = 0) -> np.ndarray:
    """One string, one pluck: segments are (start_s, midi), the first excites the string, every
    later one changes the delay-line length at its start WITHOUT re-exciting it (a true
    hammer-on / pull-off). The loop contents are resampled to the new length, so energy and
    phase carry over and no new attack is added."""
    sr = SR * OVERSAMPLE
    d = decay ** (1 / OVERSAMPLE)
    period = _period(segments[0][1], sr)
    buf = np.random.default_rng(seed + int(segments[0][1] * 100)).uniform(-1, 1, period)
    n_total = int(total_s * sr)
    changes = [(int(t * sr), _period(m, sr)) for t, m in segments[1:]]
    blocks: list[np.ndarray] = []
    done = 0
    while done < n_total:
        while changes and done >= changes[0][0]:
            new = changes.pop(0)[1]
            buf = np.interp(np.linspace(0, period, new, endpoint=False), np.arange(period + 1),
                            np.append(buf, buf[0]))
            period = new
        blocks.append(buf)
        done += period
        buf = d * 0.5 * (buf + np.roll(buf, -1))
    y = resample_poly(np.concatenate(blocks)[:n_total], 1, OVERSAMPLE)
    return 0.9 * y / (np.abs(y).max() or 1)


def render_double_stop(onset_s: float, low_midi: float, dur_s: float, total_s: float, interval: int = 12,
                       upper_gain: float = 0.8) -> np.ndarray:
    """Two strings plucked together an octave (`interval` semitones) apart, as a phin double-stop."""
    y = np.zeros(int(total_s * SR))
    i = int(onset_s * SR)
    for midi, gain in ((low_midi, 1.0), (low_midi + interval, upper_gain)):
        seg = pluck(midi, dur_s) * gain
        k = min(len(seg), len(y) - i)
        if k > 0:
            y[i : i + k] += seg[:k]
    return 0.9 * y / (np.abs(y).max() or 1)


def write_wav(path: Path, y: np.ndarray, sr: int = SR) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
