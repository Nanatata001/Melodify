"""Separation benchmark (P6): solo phin clips with known notes + real interference stems.

The interference comes from real recordings, split with Demucs once and cached:
- drums  : drum/cymbal stem of a phin-with-band clip (eval/truth/_p6-*.txt clip)
- vocals : singing stem of a cover song
- band   : drums + bass of that cover song, plus its singing

Each solo clip is mixed with each interference at a fixed level (interference RMS relative to the phin),
every separator runs on the mix, the pipeline transcribes, and the score is compared with the same clip
played solo. Separation must (1) recover most of the solo score on mixes and (2) not hurt solo clips.

Usage (from worker/):
  python -m melodify.sepbench --interference "../พิณเทส/<cover>.mp4" [--methods none,hpss,...]
"""

from __future__ import annotations

import argparse
import csv
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from . import separate as S
from .evalrun import load_eval_set
from .pipeline import PipelineConfig, transcribe
from .scoring import aggregate, score_clip

CONDITIONS = {  # name -> list of (stem source, gain dB relative to phin RMS)
    "solo": [],
    "drums": [("drums", 0.0)],
    "vocals": [("vocals", 0.0)],
    "band+vocals": [("band", -3.0), ("vocals", -3.0)],
}


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x**2)) + 1e-9)


def _active(x: np.ndarray, sr: int, min_rms_ratio: float = 0.3) -> np.ndarray:
    """Drop silent 1 s blocks so the interference is present for the whole mix."""
    w = sr
    blocks = [x[:, i : i + w] for i in range(0, x.shape[1] - w + 1, w)]
    loud = max(_rms(b) for b in blocks)
    keep = [b for b in blocks if _rms(b) >= loud * min_rms_ratio]
    return np.concatenate(keep, axis=1)


def _fit(x: np.ndarray, n: int) -> np.ndarray:
    reps = int(np.ceil(n / x.shape[1]))
    return np.tile(x, (1, reps))[:, :n]


def load_stems(eval_dir: Path, interference: Path) -> dict[str, np.ndarray]:
    cache = eval_dir / ".cache" / "stems"
    cache.mkdir(parents=True, exist_ok=True)
    out: dict[str, np.ndarray] = {}
    band_file = cache / f"{S.sha256_file(interference)[:16]}.npz"
    if not band_file.exists():
        st = S.demucs_stems(S._decode_stereo(interference, None, None), "htdemucs")
        np.savez(band_file, vocals=_active(st["vocals"], S.DEMUCS_SR), band=_active(st["drums"] + st["bass"], S.DEMUCS_SR))
    with np.load(band_file) as z:
        out["vocals"], out["band"] = z["vocals"], z["band"]
    drum_clips = sorted((eval_dir / "truth").glob("_p6-*.txt"))
    if drum_clips:
        from .truth import load_truth

        clip = load_truth(drum_clips[0])
        src = next((eval_dir / "clips").glob(Path(clip.audio_name).stem + ".*"))
        drum_file = cache / f"{S.sha256_file(src)[:16]}_drums.npy"
        if not drum_file.exists():
            st = S.demucs_stems(S._decode_stereo(src, None, None), "htdemucs")
            np.save(drum_file, _active(st["drums"], S.DEMUCS_SR))
        out["drums"] = np.load(drum_file)
    return out


def make_mix(eval_dir: Path, clip_audio: Path, cond: str, stems: dict[str, np.ndarray]) -> Path:
    dst = eval_dir / ".cache" / "mix" / f"{clip_audio.stem}__{cond}.wav"
    if dst.exists():
        return dst
    dst.parent.mkdir(parents=True, exist_ok=True)
    phin = S._decode_stereo(clip_audio, None, None)
    mix = phin.copy()
    for stem, gain_db in CONDITIONS[cond]:
        x = _fit(stems[stem], phin.shape[1])
        mix += x * (_rms(phin) / _rms(x)) * 10 ** (gain_db / 20)
    mix /= max(1.0, float(np.max(np.abs(mix))) / 0.99)
    sf.write(dst, mix.T, S.DEMUCS_SR, subtype="PCM_16")
    return dst


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="P6 separation benchmark")
    ap.add_argument("--eval-dir", type=Path, default=Path(__file__).resolve().parents[2] / "eval")
    ap.add_argument("--interference", type=Path, required=True, help="song with singing + band (source of stems)")
    ap.add_argument("--methods", default=None,
                    help="comma list; default depends on --separator")
    ap.add_argument("--separator", choices=list(S.BACKENDS), default="htdemucs",
                    help="backend for the default method list; roformer_guitar is evaluation-only (no weight license)")
    ap.add_argument("--conditions", default=",".join(CONDITIONS))
    ap.add_argument("--device", choices=["cuda", "cpu", "auto"], default="cpu")
    args = ap.parse_args(argv)
    if not S.available():
        print("ต้องลง demucs ก่อน: pip install -e \".[sep]\"")
        return 1
    if args.separator == S.ROFORMER_GUITAR and not S.roformer_available():
        print("ต้องลง audio-separator ก่อน (ดู docstring ของ separate.py: --no-deps)")
        return 1
    if args.methods is None:
        args.methods = ",".join(["none", S.ROFORMER_METHOD] if args.separator == S.ROFORMER_GUITAR else S.SEPARATORS)

    eval_dir = args.eval_dir
    items, _ = load_eval_set(eval_dir)
    clips = [(c, eval_dir / "clips") for c, _ in items if c.instrument == "phin"]
    stems = load_stems(eval_dir, args.interference)
    methods = args.methods.split(",")
    conds = args.conditions.split(",")
    # A fresh cache per run keeps cache hits from masquerading as inference speed.
    # The reusable mix and interference caches remain untouched.
    run_cache = tempfile.TemporaryDirectory(prefix="melodify-sepbench-")
    cache = Path(run_cache.name)
    rows = []
    try:
        import torch
    except ImportError:
        torch = None

    for cond_idx, cond in enumerate(conds):
        for method_idx, method in enumerate(methods):
            scores, secs, audio_s = [], 0.0, 0.0
            devices, peak_vram = set(), 0
            method_cache = cache / f"{cond_idx}-{method_idx}"
            for clip, cdir in clips:
                audio = next(cdir.glob(Path(clip.audio_name).stem + ".*"))
                mix = audio if cond == "solo" else make_mix(eval_dir, audio, cond, stems)
                if torch is not None and torch.cuda.is_available():
                    torch.cuda.reset_peak_memory_stats()
                t0 = time.perf_counter()
                wav = S.isolate(mix, method_cache, method, device=args.device)
                secs += time.perf_counter() - t0
                if method != "none":
                    devices.add((S.last_run_info() or {}).get("device", "unknown"))
                    if torch is not None and torch.cuda.is_available():
                        peak_vram = max(peak_vram, torch.cuda.max_memory_allocated())
                audio_s += sf.info(mix).duration
                res = transcribe(wav, "phin", clip.meta.get("lai"), clip.meta.get("tuning"), PipelineConfig())
                scores.append(score_clip(clip, res))
            c = aggregate(scores)
            rows.append({"condition": cond, "method": method, "f1": round(c.f1, 4), "precision": round(c.precision, 4),
                         "recall": round(c.recall, 4), "octave": round(c.octave_rate, 4), "sep_s": round(secs, 1),
                         "device": "+".join(sorted(devices)) if devices else "none",
                         "realtime_x": round(audio_s / secs, 2) if secs else 0.0,
                         "vram_peak_mb": round(peak_vram / 2**20)})
            print(f"{cond:12s} {method:32s} F1 {c.f1:6.1%}  P {c.precision:6.1%}  R {c.recall:6.1%}  "
                  f"oct {c.octave_rate:5.1%}  sep {secs:6.1f}s  "
                  f"[{rows[-1]['device']}, {rows[-1]['realtime_x']}x realtime, {rows[-1]['vram_peak_mb']} MiB peak]", flush=True)
    out = eval_dir / "reports" / f"sepbench-{time.strftime('%Y%m%d-%H%M%S')}.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(f"\nผล: {out}")
    run_cache.cleanup()
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
