"""Calibrate / evaluate ``mixcheck`` (solo vs mixed) on the eval clips.

Sets: (a) the 3 solo phin clips sliced into 10/20/30 s windows -> expect solo;
(b) sepbench-style mixtures (solos + real drum / singing / band stems at a few levels) -> expect mixed;
(c) phin-mahori-01 (real phin + drums/cymbals) -> expect mixed.
Stems come from ``eval/.cache/stems`` (made by ``sepbench``); mixtures are built in memory.

Usage (from worker/):  python -m melodify.mixbench [--features] [--eval-dir ../eval]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

from . import mixcheck as M
from .audio import SAMPLE_RATE, to_wav

SOLO = ["phin-lumploen-01", "phin-teykhong-01", "phin-teykhong-02"]
MIXED_REAL = ["phin-mahori-01"]
# (condition, [(stem, gain dB relative to phin RMS)])
LEVELS = {
    "drums@-6": [("drums", -6.0)],
    "drums@0": [("drums", 0.0)],
    "vocals@-6": [("vocals", -6.0)],
    "vocals@0": [("vocals", 0.0)],
    "band+voc@-9": [("band", -9.0), ("vocals", -9.0)],
    "band+voc@-3": [("band", -3.0), ("vocals", -3.0)],
}
WINDOWS = [(10, 5), (20, 10), (30, 15)]  # (length s, hop s)


def _rms(x: np.ndarray) -> float:
    if x.size == 0:
        raise ValueError("cannot compute RMS of an empty signal")
    return float(np.sqrt(np.mean(x**2)) + 1e-9)


def _stem_mono(x: np.ndarray) -> np.ndarray:
    """44.1 kHz (2,n) or (n,) -> mono 22.05 kHz."""
    x = np.asarray(x, dtype=np.float32)
    if x.ndim not in (1, 2):
        raise ValueError(f"expected mono or channel-first stereo stem; got shape {x.shape}")
    if x.size == 0:
        raise ValueError("stem is empty")
    if not np.isfinite(x).all():
        raise ValueError("stem contains NaN or infinite samples")
    x = x.mean(0) if x.ndim == 2 else x
    import scipy.signal as sg

    return sg.resample_poly(x, 1, 2).astype(np.float32)


def load_stems(eval_dir: Path) -> dict[str, np.ndarray]:
    st = eval_dir / ".cache" / "stems"
    out: dict[str, np.ndarray] = {}
    # There may be multiple cached separation runs. Choose deterministically so
    # a benchmark does not silently change when directory iteration order does.
    for p in sorted(st.glob("*.npz")):
        with np.load(p) as z:
            if {"vocals", "band"}.issubset(z.files):
                out["vocals"], out["band"] = _stem_mono(z["vocals"]), _stem_mono(z["band"])
                break
    drum_files = sorted(st.glob("*_drums.npy"))
    if drum_files:
        out["drums"] = _stem_mono(np.load(drum_files[0], allow_pickle=False))
    return out


def _fit(x: np.ndarray, n: int, offset: int = 0) -> np.ndarray:
    if x.size == 0:
        raise ValueError("cannot tile an empty interference stem")
    if n <= 0:
        raise ValueError("requested mixture length must be positive")
    x = np.roll(x, -offset)
    return np.tile(x, int(np.ceil(n / x.size)))[:n]


def load_clip(eval_dir: Path, name: str, wav_dir: Path) -> np.ndarray:
    matches = sorted((eval_dir / "clips").glob(name + ".*"))
    if not matches:
        raise FileNotFoundError(f"missing evaluation clip {name!r} in {eval_dir / 'clips'}")
    src = matches[0]
    y, _ = sf.read(to_wav(src, wav_dir), dtype="float32")
    return y if y.ndim == 1 else y.mean(1)


def build_set(eval_dir: Path):
    wav_dir = eval_dir / ".cache" / "wav"
    stems = load_stems(eval_dir)
    items = []  # (label, group, expect, y)
    for name in SOLO:
        y = load_clip(eval_dir, name, wav_dir)
        dur = y.size / SAMPLE_RATE
        for length, hop in WINDOWS:
            if dur < length:
                continue
            for s in np.arange(0, max(dur - length, 0) + 1e-6, hop):
                seg = y[int(s * SAMPLE_RATE) : int((s + length) * SAMPLE_RATE)]
                items.append((f"{name} solo {int(s)}-{int(s)+length}s", "solo", "solo", seg))
        if len(y) > 0:
            for cond, parts in LEVELS.items():
                if any(stem not in stems for stem, _ in parts):
                    continue
                for k, (length, hop) in enumerate(WINDOWS):
                    if dur < length:
                        continue
                    seg = y[: int(length * SAMPLE_RATE)]
                    mix = seg.copy()
                    for stem, g in parts:
                        x = _fit(stems[stem], seg.size, offset=k * 3 * SAMPLE_RATE)
                        mix += x * (_rms(seg) / _rms(x)) * 10 ** (g / 20)
                    mix /= max(1.0, float(np.max(np.abs(mix))) / 0.99)
                    items.append((f"{name} {cond} {length}s", cond, "mixed", mix))
    for name in MIXED_REAL:
        y = load_clip(eval_dir, name, wav_dir)
        dur = y.size / SAMPLE_RATE
        for length, hop in WINDOWS:
            if dur < length:
                continue
            for s in np.arange(0, max(dur - length, 0) + 1e-6, hop):
                items.append((f"{name} {int(s)}-{int(s)+length}s", "real-band", "mixed", y[int(s * SAMPLE_RATE) : int((s + length) * SAMPLE_RATE)]))
    return items


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="mixcheck calibration")
    ap.add_argument("--eval-dir", type=Path, default=Path(__file__).resolve().parents[2] / "eval")
    ap.add_argument("--features", action="store_true", help="print features of every item")
    ap.add_argument("--instrument", choices=sorted(M.LOW_CUTOFF_HZ), default="phin")
    args = ap.parse_args(argv)
    try:
        items = build_set(args.eval_dir)
    except (FileNotFoundError, OSError, ValueError) as e:
        ap.error(str(e))
    if not items:
        ap.error("no complete benchmark items found; check eval clips and cached stems")
    rows = []
    for label, group, expect, y in items:
        r = M.check_mix(y, SAMPLE_RATE, args.instrument)
        rows.append((label, group, expect, r))
        if args.features:
            fs = " ".join(f"{k}={v:.3f}" for k, v in r.features.items() if k != "silent")
            print(f"{label:46s} exp={expect:5s} got={r.verdict:5s} {r.confidence:.2f} {r.ms:5.0f}ms  {fs}")
    tab = {(e, v): 0 for e in ("solo", "mixed") for v in ("solo", "mixed")}
    for _, _, e, r in rows:
        tab[(e, r.verdict)] += 1
    print("\nconfusion (rows = truth, cols = verdict)")
    print(f"{'':8s}{'solo':>8s}{'mixed':>8s}")
    for e in ("solo", "mixed"):
        print(f"{e:8s}{tab[(e, 'solo')]:8d}{tab[(e, 'mixed')]:8d}")
    print("\nper group (verdict==expected / total)")
    groups = list(dict.fromkeys(g for _, g, _, _ in rows))
    for g in groups:
        sel = [(e, r) for _, gg, e, r in rows if gg == g]
        ok = sum(r.verdict == e for e, r in sel)
        print(f"  {g:14s} {ok:3d}/{len(sel):3d}")
    ms = np.array([r.ms for *_, r in rows], dtype=np.float64)
    print(f"\nruntime ms: median {np.median(ms):.0f}  max {ms.max():.0f}  (items {len(ms)})")
    fp = [l for l, g, e, r in rows if e == "solo" and r.verdict == "mixed"]
    if fp:
        print("FALSE MIXED on solo:", *fp, sep="\n  ")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
