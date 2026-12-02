"""Isolate the phin/guitar line from a mix (drums, bass, singing, speech) before transcription (P6).

Every method returns a mono 22.05 kHz WAV path that ``pipeline.transcribe`` reads like any other clip,
so separation can be switched on/off and measured with the eval set.

Methods (``SEPARATORS``):
- ``none``           : the plain decoded audio
- ``<model>:<stems>``: Demucs source separation, keep the named stems summed, e.g.
                       ``htdemucs:other`` or ``htdemucs_6s:guitar+other``

Benchmark (``python -m melodify.sepbench``, 2026-11-19, 3 solo phin clips mixed with real stems), F1:

                     none   htdemucs:other   htdemucs_6s:guitar+other (DEFAULT)
  solo               84.3        83.5              82.5
  + drums            70.2        80.9              82.5
  + singing          57.5        75.2              76.1
  + band + singing   57.2        76.0              78.5

Tried and dropped (worse): librosa HPSS (-5 to -6 everywhere), htdemucs_6s guitar stem alone (phin is
split between guitar and other), htdemucs_ft (4x slower, not better), averaging two models, and a
sharper soft mask over the stems. Separation costs ~2 points on solo playing, so it stays opt-in.

Demucs (torch) is an optional dependency: ``pip install -e ".[sep]"``.
"""

from __future__ import annotations

import hashlib
import subprocess
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np
import soundfile as sf

from .audio import SAMPLE_RATE, sha256_file, to_wav
from .tools import find_ffmpeg

DEFAULT_SEPARATOR = "htdemucs_6s:guitar+other"
SEPARATORS = ["none", "htdemucs:other", DEFAULT_SEPARATOR]
DEMUCS_SR = 44100


def available() -> bool:
    try:
        import demucs  # noqa: F401
        import torch  # noqa: F401
    except ImportError:
        return False
    return True


def _decode_stereo(src: Path, start_s: float | None, end_s: float | None) -> np.ndarray:
    """Return float32 array (2, n) at 44.1 kHz."""
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found")
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error"]
    if start_s:
        cmd += ["-ss", str(start_s)]
    if end_s is not None:
        cmd += ["-to", str(end_s)]
    cmd += ["-i", str(src), "-vn", "-ac", "2", "-ar", str(DEMUCS_SR), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy()


@lru_cache(maxsize=2)
def _demucs_model(name: str):
    from demucs.pretrained import get_model

    model = get_model(name)
    model.eval()
    return model


_last = threading.local()
MIN_SEGMENT_S = 3.0


def last_run_info() -> dict | None:
    """Device/segment actually used by the most recent ``demucs_stems`` call on this thread (None before any)."""
    return getattr(_last, "info", None)


def _is_oom(exc: BaseException) -> bool:
    import torch

    oom = getattr(torch.cuda, "OutOfMemoryError", ())
    return isinstance(exc, oom) or (isinstance(exc, RuntimeError) and "out of memory" in str(exc).lower())


def _free_cuda() -> None:
    import torch

    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def _run_demucs(model, mix, device: str, segment: float | None, split: bool = True):
    from demucs.apply import apply_model

    return apply_model(model, mix, device=device, shifts=1, split=split, overlap=0.25, progress=False,
                       segment=segment)[0]


def demucs_stems(audio: np.ndarray, model_name: str, device: str = "cpu") -> dict[str, np.ndarray]:
    """Separate a (2, n) 44.1 kHz mix. Returns {stem: (2, n)}.

    ``device`` is ``cpu``, ``cuda`` or ``auto`` (cuda when available). On a CUDA out-of-memory error the run is
    retried once with half the segment length, then on CPU; other errors propagate. What was actually used is
    available from ``last_run_info()``.
    """
    import torch

    if device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    model = _demucs_model(model_name)
    mix = torch.from_numpy(audio)
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    batch = ((mix - mean) / std)[None]
    max_seg = float(getattr(model, "max_allowed_segment", None) or getattr(model, "segment", 7.8))
    attempts: list[tuple[str, float]] = [(device, max_seg)]
    if device != "cpu":
        attempts += [(device, max(MIN_SEGMENT_S, max_seg / 2)), ("cpu", max_seg)]
    out = None
    with torch.inference_mode():
        for i, (dev, seg) in enumerate(attempts):
            try:
                out = _run_demucs(model, batch, dev, seg)
            except Exception as exc:  # noqa: BLE001 - only OOM is handled; everything else is re-raised
                if i == len(attempts) - 1 or not _is_oom(exc):
                    raise
                _free_cuda()
                continue
            _last.info = {"device": dev, "segment": seg, "retries": i}
            break
    out = out * std + mean
    return {name: out[i].numpy() for i, name in enumerate(model.sources)}


def _to_mono22(audio: np.ndarray) -> np.ndarray:
    import librosa

    return librosa.resample(audio.mean(0), orig_sr=DEMUCS_SR, target_sr=SAMPLE_RATE, res_type="soxr_hq")


def isolate(src: Path, cache_dir: Path, method: str = "none", start_s: float | None = None,
            end_s: float | None = None, device: str = "cpu") -> Path:
    """Decode ``src`` (segment optional) and apply ``method``. Cached by content hash + method."""
    if method == "none":
        return to_wav(src, cache_dir, start_s, end_s)
    cache_dir.mkdir(parents=True, exist_ok=True)
    seg = f"_{start_s or 0:.2f}_{end_s:.2f}" if end_s is not None else ""
    tag = hashlib.sha1(method.encode()).hexdigest()[:8]
    dst = cache_dir / f"{sha256_file(src)}{seg}_sep{tag}.wav"
    if dst.exists():
        return dst

    if ":" in method:
        model_name, stems = method.split(":", 1)
        stem_file = cache_dir / f"{sha256_file(src)}{seg}_{model_name}.npz"  # all stems, mono 22.05 kHz
        if not stem_file.exists():
            parts = demucs_stems(_decode_stereo(src, start_s, end_s), model_name, device)
            np.savez(stem_file, **{k: _to_mono22(v).astype(np.float32) for k, v in parts.items()})
        with np.load(stem_file) as z:
            missing = [s for s in stems.split("+") if s not in z.files]
            if missing:
                raise ValueError(f"{model_name} has no stem {missing}; has {sorted(z.files)}")
            out = sum(z[s] for s in stems.split("+"))
    else:
        raise ValueError(f"unknown separation method {method!r}; one of {SEPARATORS}")

    peak = float(np.max(np.abs(out))) or 1.0
    tmp = dst.with_suffix(".tmp.wav")
    sf.write(tmp, (out / max(peak, 1.0)).astype(np.float32), SAMPLE_RATE, subtype="PCM_16")
    tmp.replace(dst)
    return dst
