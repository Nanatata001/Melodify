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

Optional backend ``roformer_guitar`` (``separator="roformer_guitar"`` / method ``roformer_guitar:guitar``):
becruily's Mel-Band RoFormer guitar-vs-other model (stems ``guitar``, ``other``) run through the
``audio-separator`` package (MIT, https://pypi.org/project/audio-separator/). EVALUATION ONLY: the weights
(https://huggingface.co/becruily/mel-band-roformer-guitar, files ``becruily_guitar.ckpt`` +
``config_guitar_becruily.yaml``, pinned to commit ``e9624f56``) carry NO license and NO model card
(checked 2026-12-02: HF API ``tags`` has no ``license:*``, README absent), so redistribution or commercial
use is not permitted until the author clarifies. It is never the default. Install without letting pip move
torch: ``pip install --no-deps audio-separator`` plus ``beartype<0.19 ml_collections pydub
rotary-embedding-torch<0.7``. Weights are fetched on first use into ``$MELODIFY_SEP_MODELS`` (default
``~/.cache/melodify/audio-separator``).
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import subprocess
import sys
import tempfile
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

ROFORMER_GUITAR = "roformer_guitar"
ROFORMER_METHOD = f"{ROFORMER_GUITAR}:guitar"  # opt-in, evaluation-only weights (see module docstring)
BACKENDS = ("htdemucs", ROFORMER_GUITAR)
_ROFORMER_REVISION = "e9624f565871f933ac48b7b2af3fbadf763bf438"
_ROFORMER_BASE_URL = f"https://huggingface.co/becruily/mel-band-roformer-guitar/resolve/{_ROFORMER_REVISION}"
_ROFORMER_FILES = {"becruily_guitar.ckpt": 45142183, "config_guitar_becruily.yaml": 1411}  # name -> exact bytes
_ROFORMER_DIM_T = 1101  # model default segment (about 11 s); OOM retry halves it
_MIN_ROFORMER_DIM_T = 128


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
    raw = subprocess.run(cmd, check=True, capture_output=True, timeout=300).stdout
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
    """Device/segment actually used by the most recent ``demucs_stems``/``roformer_stems`` call on this thread (None before any)."""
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


def roformer_available() -> bool:
    try:
        import audio_separator  # noqa: F401
        import torch  # noqa: F401
    except ImportError:
        return False
    return True


def _roformer_model_dir() -> Path:
    return Path(os.environ.get("MELODIFY_SEP_MODELS") or Path.home() / ".cache" / "melodify" / "audio-separator")


def _ensure_roformer_files(model_dir: Path) -> tuple[Path, Path]:
    """Download the pinned checkpoint + config if missing; verify size so a truncated file is never used."""
    import urllib.request

    model_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, size in _ROFORMER_FILES.items():
        dst = model_dir / name
        if not dst.exists() or dst.stat().st_size != size:
            tmp = dst.with_suffix(dst.suffix + ".part")
            urllib.request.urlretrieve(f"{_ROFORMER_BASE_URL}/{name}", tmp)  # noqa: S310 - fixed https URL
            if tmp.stat().st_size != size:
                tmp.unlink(missing_ok=True)
                raise RuntimeError(f"downloaded {name} has unexpected size; expected {size} bytes")
            tmp.replace(dst)
        paths.append(dst)
    return paths[0], paths[1]


@lru_cache(maxsize=4)
def _roformer_separator(device: str, dim_t: int):
    """audio-separator ``Separator`` with the guitar model loaded. The model is not in audio-separator's
    catalogue, so its file lookup is pointed at our pinned local files."""
    try:
        from audio_separator.separator import Separator
    except ImportError as exc:
        raise RuntimeError(
            "the roformer_guitar backend needs audio-separator: "
            "pip install --no-deps audio-separator && pip install 'beartype<0.19' ml_collections pydub "
            "'rotary-embedding-torch<0.7' (do not let pip change torch)") from exc
    import logging

    model_dir = _roformer_model_dir()
    ckpt, config = _ensure_roformer_files(model_dir)
    sep = Separator(model_file_dir=str(model_dir), log_level=logging.WARNING, output_dir=str(model_dir),
                    mdxc_params={"segment_size": dim_t, "override_model_segment_size": True, "batch_size": 1,
                                 "overlap": None, "pitch_shift": 0})
    if device == "cpu":
        sep.torch_device = sep.torch_device_cpu
    sep.download_model_files = lambda _name: (ckpt.name, "MDXC", "becruily guitar", str(ckpt), str(config))
    with _mask_estimator_expansion(1):
        sep.load_model(ckpt.name)
    return sep


@contextlib.contextmanager
def _mask_estimator_expansion(factor: int):
    """audio-separator 0.49 builds MelBandRoformer's mask estimator without forwarding the config's
    ``mlp_expansion_factor`` (always 4), but this checkpoint was trained with 1 and fails to load otherwise.
    Patch the class for the duration of model construction only."""
    from audio_separator.separator.uvr_lib_v5.roformer import mel_band_roformer as mbr

    original = mbr.MaskEstimator

    class _MaskEstimator(original):
        def __init__(self, dim, dim_inputs, depth, mlp_expansion_factor=factor):
            super().__init__(dim, dim_inputs, depth, mlp_expansion_factor)

    mbr.MaskEstimator = _MaskEstimator
    try:
        yield
    finally:
        mbr.MaskEstimator = original


def roformer_stems(audio: np.ndarray, device: str = "auto") -> dict[str, np.ndarray]:
    """Separate a (2, n) 44.1 kHz mix with the guitar Mel-Band RoFormer. Returns {"guitar", "other"}: (2, n).

    Same device policy as ``demucs_stems``: on CUDA out-of-memory retry with half the segment, then on CPU.
    Evaluation only - see the module docstring for the weight license status.
    """
    import torch

    if device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    attempts: list[tuple[str, int]] = [(device, _ROFORMER_DIM_T)]
    if device != "cpu":
        attempts += [(device, max(_MIN_ROFORMER_DIM_T, _ROFORMER_DIM_T // 2)), ("cpu", _ROFORMER_DIM_T)]
    out = None
    for i, (dev, dim_t) in enumerate(attempts):
        try:
            sep = _roformer_separator(dev, dim_t)
            out = sep._separate_file(np.ascontiguousarray(audio.T), return_numpy=True)
        except Exception as exc:  # noqa: BLE001 - only OOM is handled; everything else is re-raised
            if i == len(attempts) - 1 or not _is_oom(exc):
                raise
            _roformer_separator.cache_clear()
            _free_cuda()
            continue
        _last.info = {"device": dev, "segment": dim_t, "retries": i, "separator": ROFORMER_GUITAR}
        break
    stems = {str(k).lower(): np.asarray(v, dtype=np.float32).T for k, v in out.items()}
    if "guitar" not in stems:
        raise RuntimeError(f"roformer returned stems {sorted(stems)}, expected 'guitar'")
    n = audio.shape[1]
    stems = {k: v[:, :n] for k, v in stems.items()}
    if "other" not in stems:
        stems["other"] = audio - stems["guitar"]
    return stems


def demucs_stems(audio: np.ndarray, model_name: str, device: str = "cpu",
                 separator: str = "htdemucs") -> dict[str, np.ndarray]:
    """Separate a (2, n) 44.1 kHz mix. Returns {stem: (2, n)}.

    ``separator`` selects the backend: ``htdemucs`` (default, uses ``model_name``) or ``roformer_guitar``
    (evaluation-only guitar RoFormer, ``model_name`` ignored, stems ``guitar``/``other``).

    ``device`` is ``cpu``, ``cuda`` or ``auto`` (cuda when available). On a CUDA out-of-memory error the run is
    retried once with half the segment length, then on CPU; other errors propagate. What was actually used is
    available from ``last_run_info()``.
    """
    if separator == ROFORMER_GUITAR:
        return roformer_stems(audio, device)
    if separator != "htdemucs":
        raise ValueError(f"unknown separator backend {separator!r}; one of {BACKENDS}")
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
            backend = ROFORMER_GUITAR if model_name == ROFORMER_GUITAR else "htdemucs"
            parts = demucs_stems(_decode_stereo(src, start_s, end_s), model_name, device, separator=backend)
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


def isolate_with_timeout(src: Path, cache_dir: Path, method: str, start_s: float | None,
                         end_s: float | None, device: str, timeout_s: float) -> tuple[Path, dict | None]:
    """Run inference in a killable child, publishing cache files only after success."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    seg = f"_{start_s or 0:.2f}_{end_s:.2f}" if end_s is not None else ""
    tag = hashlib.sha1(method.encode()).hexdigest()[:8]
    cached = cache_dir / f"{sha256_file(src)}{seg}_sep{tag}.wav"
    if cached.is_file():
        return cached, None
    with tempfile.TemporaryDirectory(prefix="separation-", dir=cache_dir) as directory:
        work = Path(directory)
        result_file = work / "result.json"
        args = [sys.executable, "-m", "melodify.separate_worker", str(src.resolve()), str(work.resolve()),
                method, str(start_s) if start_s is not None else "", str(end_s) if end_s is not None else "",
                device, str(result_file.resolve())]
        try:
            subprocess.run(args, check=True, capture_output=True, timeout=timeout_s if timeout_s > 0 else 1800)
        except subprocess.TimeoutExpired as exc:
            raise TimeoutError("การแยกเสียงใช้เวลานานเกินกำหนด") from exc
        except subprocess.CalledProcessError as exc:
            raise RuntimeError("การแยกเสียงไม่สำเร็จ") from exc
        data = json.loads(result_file.read_text(encoding="utf-8"))
        result = work / Path(data["output"]).name
        if not result.is_file() or result.name != cached.name:
            raise RuntimeError("การแยกเสียงไม่ส่งไฟล์ผลลัพธ์")
        # Move the completed WAV only; intermediate files stay private to this invocation.
        result.replace(cached)
        return cached, data.get("info")
