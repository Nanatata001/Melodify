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


def _check_start(start_s: float, total_s: float | None) -> None:
    """Reject a start time that is negative or not inside the output buffer."""
    if start_s < 0:
        raise ValueError("start_s must be non-negative")
    if total_s is not None and start_s >= total_s:
        raise ValueError(f"start_s ({start_s}) must be less than total_s ({total_s})")


def render_legato_chain(
    pitches: list[float],
    step_s: float = 0.14,
    start_s: float = 0.0,
    tail_s: float = 0.35,
    total_s: float | None = None,
    decay: float = 0.997,
    seed: int = 0,
) -> np.ndarray:
    """Render a 2-4 note single-pluck legato chain (1 initial pluck + 1-3 rapid pitch-stepped
    legato followers without pick noise) for synthetic H/P chain testing."""
    if not (2 <= len(pitches) <= 4):
        raise ValueError(f"legato chain needs 2-4 pitches, got {len(pitches)}")
    if step_s <= 0 or tail_s <= 0:
        raise ValueError("step_s and tail_s must be positive")
    _check_start(start_s, total_s)
    chain_dur = step_s * (len(pitches) - 1) + tail_s
    out_s = start_s + chain_dur if total_s is None else total_s
    segments = [(i * step_s, float(m)) for i, m in enumerate(pitches)]
    seg = render_legato(segments, chain_dur, decay=decay, seed=seed)
    y = np.zeros(int(out_s * SR))
    i = int(start_s * SR)
    k = min(len(seg), len(y) - i)
    if k > 0:
        y[i : i + k] = seg[:k]
    return 0.9 * y / (np.abs(y).max() or 1)


def render_tremolo(
    midi: float,
    dur_s: float,
    rate_hz: float = 12.0,
    total_s: float | None = None,
    start_s: float = 0.0,
    decay: float = 0.994,
    pick_transient: float = 0.35,
    seed: int = 0,
) -> np.ndarray:
    """Karplus-Strong rapid alternate-pick burst ('กรอปิ๊ก') at `rate_hz` (typically 8-16 Hz)
    with realistic broadband pick transient energy on each stroke."""
    if dur_s <= 0 or rate_hz <= 0:
        raise ValueError("dur_s and rate_hz must be positive")
    _check_start(start_s, total_s)
    out_s = start_s + dur_s if total_s is None else total_s
    sr = SR * OVERSAMPLE
    n_total = int(out_s * sr)
    if n_total <= 0:
        return np.zeros(0)

    period = _period(midi, sr)
    d = decay ** (1 / OVERSAMPLE)
    rng = np.random.default_rng(seed + int(midi * 100) + int(round(rate_hz * 10)))

    stroke_samples = max(period, int(round(sr / rate_hz)))
    start_sample = int(start_s * sr)
    end_sample = min(n_total, int((start_s + dur_s) * sr))
    click_len = max(4, int(0.003 * sr))  # ~3 ms broadband pick click
    click_env = np.exp(-np.linspace(0.0, 5.0, click_len))

    stroke_onsets = list(range(start_sample, max(start_sample + 1, end_sample), stroke_samples))
    y_hi = np.zeros(n_total)
    buf = np.zeros(period)
    started = False
    next_stroke = 0
    pos = 0
    while pos < n_total:
        while next_stroke < len(stroke_onsets) and pos >= stroke_onsets[next_stroke]:
            gain = 1.0 if next_stroke % 2 == 0 else 0.85  # down-up alternate picking
            excite = gain * rng.uniform(-1.0, 1.0, period)
            buf = (0.35 * buf + excite) if started else excite
            started = True
            if pick_transient > 0:
                click = pick_transient * gain * rng.uniform(-1.0, 1.0, click_len) * click_env
                c_end = min(n_total, pos + click_len)
                y_hi[pos:c_end] += click[: c_end - pos]
            next_stroke += 1
        if not started:
            pos = stroke_onsets[0] if stroke_onsets else n_total
            continue
        step = min(period, n_total - pos)
        if next_stroke < len(stroke_onsets):
            step = min(step, max(1, stroke_onsets[next_stroke] - pos))
        y_hi[pos : pos + step] += buf[:step]
        pos += step
        if step == period:
            buf = d * 0.5 * (buf + np.roll(buf, -1))
        else:
            # Advance delay line partially when interrupted mid-period by the next pick stroke
            buf = np.roll(buf, -step)
            buf[-step:] = d * 0.5 * (buf[-step:] + np.roll(buf, -1)[-step:])

    y = resample_poly(y_hi, 1, OVERSAMPLE)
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
