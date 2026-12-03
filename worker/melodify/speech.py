"""Pre-processing for noisy recordings (W2-2): loudness normalization and a speech mask.

Both are off by default (PipelineConfig.normalize_audio / speech_mask). Earlier
experiments showed HPSS and spectral subtraction cost 5-6 F1 and speech
denoisers smear plucks, so nothing here changes the waveform's spectrum:
normalization is a single gain, and the speech mask only re-weights notes.

Speech detection uses Silero VAD (MIT) through onnxruntime, without torch. The
ONNX file is found, in order, at $MELODIFY_SILERO_VAD, inside the installed
`silero-vad` pip package (located without importing it, since its __init__
imports torch), or at worker/models/silero_vad.onnx. When none is found, or
onnxruntime is missing, speech_intervals() logs a warning and returns None.
"""

from __future__ import annotations

import importlib.util
import logging
import os
from dataclasses import replace
from functools import lru_cache
from pathlib import Path

import numpy as np

log = logging.getLogger(__name__)

VAD_SR = 16000  # Silero accepts 8 or 16 kHz only
VAD_CHUNK = 512  # samples per inference step at 16 kHz (32 ms)
VAD_CONTEXT = 64  # samples of the previous chunk prepended to each step
VAD_STATE_SHAPE = (2, 1, 128)
MODEL_ENV = "MELODIFY_SILERO_VAD"
SILENT_RMS = 1e-6  # below this the clip is treated as silence and left alone


# ------------------------------------------------------------------ normalization


def normalize_loudness(y: np.ndarray, rms_db: float = -20.0, peak_db: float = -1.0) -> np.ndarray:
    """Return y scaled so its RMS is `rms_db` dBFS, with the gain capped so the peak stays <= `peak_db`."""
    y = np.asarray(y, dtype=np.float32)
    rms = float(np.sqrt(np.mean(np.square(y, dtype=np.float64)))) if y.size else 0.0
    if rms < SILENT_RMS:
        return y.copy()
    peak = float(np.max(np.abs(y)))
    gain = min(10 ** (rms_db / 20) / rms, 10 ** (peak_db / 20) / peak)
    return (y * gain).astype(np.float32)


# ------------------------------------------------------------------ VAD model


def model_path() -> Path | None:
    """First existing Silero VAD ONNX file (see module docstring for the search order)."""
    candidates: list[Path] = []
    if os.environ.get(MODEL_ENV):
        candidates.append(Path(os.environ[MODEL_ENV]))
    try:
        spec = importlib.util.find_spec("silero_vad")
    except (ImportError, ValueError):
        spec = None
    for loc in (spec.submodule_search_locations or []) if spec else []:
        candidates.append(Path(loc) / "data" / "silero_vad.onnx")
    candidates.append(Path(__file__).resolve().parent.parent / "models" / "silero_vad.onnx")
    return next((p for p in candidates if p.is_file()), None)


@lru_cache(maxsize=1)
def _session():
    path = model_path()
    if path is None:
        log.warning("speech_mask: Silero VAD model not found (pip install silero-vad, or set %s); skipping", MODEL_ENV)
        return None
    try:
        import onnxruntime as ort
    except ImportError:
        log.warning("speech_mask: onnxruntime is not installed; skipping")
        return None
    opts = ort.SessionOptions()
    opts.inter_op_num_threads = 1
    opts.intra_op_num_threads = 1
    try:
        return ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])
    except Exception as exc:  # corrupt or incompatible model file
        log.warning("speech_mask: could not load %s (%s); skipping", path, exc)
        return None


def vad_available() -> bool:
    return _session() is not None


def speech_probs(y16: np.ndarray) -> np.ndarray:
    """Per-chunk (32 ms) speech probability of 16 kHz mono audio. Same stepping as silero's OnnxWrapper."""
    sess = _session()
    if sess is None:
        raise RuntimeError("Silero VAD is not available")
    n = int(np.ceil(len(y16) / VAD_CHUNK))
    padded = np.zeros(n * VAD_CHUNK, dtype=np.float32)
    padded[: len(y16)] = y16
    state = np.zeros(VAD_STATE_SHAPE, dtype=np.float32)
    context = np.zeros(VAD_CONTEXT, dtype=np.float32)
    sr = np.array(VAD_SR, dtype=np.int64)
    probs = np.empty(n, dtype=np.float32)
    for i in range(n):
        chunk = padded[i * VAD_CHUNK:(i + 1) * VAD_CHUNK]
        x = np.concatenate([context, chunk])[None, :]
        out, state = sess.run(None, {"input": x, "state": state, "sr": sr})
        probs[i] = out[0, 0]
        context = chunk[-VAD_CONTEXT:]
    return probs


def probs_to_intervals(probs: np.ndarray, hop_s: float = VAD_CHUNK / VAD_SR, threshold: float = 0.5,
                       min_speech_s: float = 0.25, min_silence_s: float = 0.1,
                       pad_s: float = 0.03) -> list[tuple[float, float]]:
    """Speech segments (seconds) with silero's hysteresis: enter at `threshold`, leave below threshold-0.15
    for `min_silence_s`. Segments shorter than `min_speech_s` are dropped; the rest padded and merged."""
    leave = max(threshold - 0.15, 0.01)
    segs: list[tuple[float, float]] = []
    start = silence = None
    for i, p in enumerate(probs):
        t = i * hop_s
        if p >= threshold:
            silence = None
            if start is None:
                start = t
        elif start is not None and p < leave:
            silence = t if silence is None else silence
            if t + hop_s - silence >= min_silence_s:
                segs.append((start, silence))
                start = silence = None
    duration = len(probs) * hop_s
    if start is not None:
        segs.append((start, silence if silence is not None else duration))
    merged: list[tuple[float, float]] = []
    for s, e in segs:
        if e - s < min_speech_s:
            continue
        s, e = max(0.0, s - pad_s), min(duration, e + pad_s)
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged


def speech_intervals(y: np.ndarray, sr: int) -> list[tuple[float, float]] | None:
    """Speech segments (seconds) in y, or None when the VAD is unavailable."""
    if _session() is None:
        return None
    import librosa

    y16 = librosa.resample(np.asarray(y, dtype=np.float32), orig_sr=sr, target_sr=VAD_SR, res_type="soxr_hq") if sr != VAD_SR else y
    return probs_to_intervals(speech_probs(np.asarray(y16, dtype=np.float32)))


# ------------------------------------------------------------------ masking


def _overlap_s(a: float, b: float, intervals: list[tuple[float, float]]) -> float:
    return sum(max(0.0, min(b, e) - max(a, s)) for s, e in intervals)


def mask_speech(notes: list, intervals: list[tuple[float, float]], times: np.ndarray,
                amp_scale: float = 0.6, min_ms: float = 120.0) -> list:
    """Notes (frame-indexed, with .amp) re-weighted for speech: any overlap scales amp by `amp_scale`;
    a note shorter than `min_ms` with at least half its length inside speech is dropped. Returns new notes."""
    if not intervals or not notes:
        return list(notes)
    last = len(times) - 1
    out = []
    for n in notes:
        a = float(times[min(n.start, last)])
        b = float(max(times[min(n.end, last)], a + 1e-3))
        ov = _overlap_s(a, b, intervals)
        if ov <= 0:
            out.append(n)
        elif (b - a) * 1000 < min_ms and ov >= 0.5 * (b - a):
            continue
        else:
            out.append(replace(n, amp=n.amp * amp_scale))
    return out
