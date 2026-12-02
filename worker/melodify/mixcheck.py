"""Fast pre-transcription check: is this a solo phin/guitar or is a band mixed in? (P6)

The server runs ``check_mix`` before transcription; verdict "mixed" switches Demucs separation on
(``separate.py``: separation costs ~2 F1 points on solo playing but gains 10-20 on mixes), so a false
"mixed" on solo clips is costly and a missed band is costly too.

Features are cheap and explainable (numpy/scipy/librosa STFT only, no models):
- perc_ratio    : HPSS median-filter on the STFT magnitude (0-5 kHz), percussive / (harmonic + percussive)
- bb_onset      : 90th percentile over frames of the fraction of 2-9 kHz bins whose log-magnitude rises
                  together (a drum/cymbal hit lights most bins; a pluck only a few harmonic ones)
- low_share     : energy share between 30 Hz and a cutoff below the instrument's lowest note (phin 110 Hz,
                  guitar 60 Hz) -> kick drum / bass
- flatness      : energy-weighted spectral flatness of 1-8 kHz (noise-like = cymbals/drums)
- polyphony     : mean number of spectral peaks (>10% of the frame max, 150-3000 Hz) per frame; one plucked
                  melody + drone gives few, singing / extra instruments add many. This is the only
                  "voice or other instrument" indicator, so its reason text is generic.

WARNING: thresholds are PROVISIONAL. They were tuned on a tiny set: 3 solo phin clips (sliced
into windows), 3 sepbench mixtures of them (drums / singing / band) and 1 real phin+band clip
(phin-mahori-01) -- 4 real clips in total. Re-tune with ``python -m melodify.mixbench`` whenever the
eval set grows, and expect different mics / guitar to move the numbers.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import numpy as np
import scipy.ndimage as ndi
import scipy.signal as sig

SR = 22050
N_FFT = 2048
HOP = 512

# Lowest-note-derived cutoffs (Hz) for the "deep energy" feature.
LOW_CUTOFF_HZ = {"phin": 110.0, "guitar": 60.0}
LOW_FLOOR_HZ = 30.0

# --- thresholds (PROVISIONAL; tuned on 3 solo phin clips + sepbench-style mixes of them + phin-mahori-01) ---
# Observed solo max / mixed min on that data are noted; thresholds sit between them.
T_LOW_SHARE = 0.015   # solo 0.000; mixes >= 0.047
T_FLATNESS = 0.45     # solo <= 0.36; drum mixes >= 0.50, mahori >= 0.64
T_BB_ONSET = 0.025    # solo <= 0.01; drums@0 up to 0.03, mahori 0.05
T_PERC_RATIO = 0.30   # solo <= 0.22; only a supporting drum cue
T_POLYPHONY = 7.2     # solo <= 6.8; singing / band mixes >= 7.5, mahori >= 10

REASON_DRUMS = "มีเสียงกลอง/ฉาบ"
REASON_LOW = "มีเสียงทุ้ม (เบส/กลองใหญ่)"
REASON_OTHER = "มีเสียงร้องหรือเครื่องดนตรีอื่นเล่นพร้อมกัน"


@dataclass
class MixReport:
    verdict: Literal["solo", "mixed"]
    confidence: float
    reasons: list[str] = field(default_factory=list)
    features: dict[str, float] = field(default_factory=dict)
    ms: float = 0.0


def _stft_mag(y: np.ndarray) -> np.ndarray:
    _, _, Z = sig.stft(y, nperseg=N_FFT, noverlap=N_FFT - HOP, window="hann", boundary=None, padded=False)
    return np.abs(Z).astype(np.float32)  # (bins, frames)


def compute_features(y: np.ndarray, sr: int = SR, instrument: str = "phin") -> dict[str, float]:
    y = np.asarray(y, dtype=np.float32)
    if instrument not in LOW_CUTOFF_HZ:
        raise ValueError(f"unknown instrument {instrument!r}; expected one of {sorted(LOW_CUTOFF_HZ)}")
    if y.ndim != 1:
        raise ValueError("mixcheck expects mono audio; convert multichannel audio to mono first")
    if sr <= 0:
        raise ValueError("sample rate must be positive")
    if not np.isfinite(y).all():
        raise ValueError("audio contains NaN or infinite samples")
    if sr != SR:
        import librosa

        y = librosa.resample(y, orig_sr=sr, target_sr=SR)
    y = y[: SR * 60]
    peak = float(np.max(np.abs(y))) if y.size else 0.0
    if y.size < N_FFT * 4 or peak < 1e-4:
        return {"silent": 1.0}
    y = y / peak
    S = _stft_mag(y)
    freqs = np.linspace(0, SR / 2, S.shape[0])
    P2 = S**2
    # keep only frames that carry sound (ignore leading/trailing silence)
    fr_e = P2.sum(0)
    live = fr_e > fr_e.max() * 1e-4
    S, P2, fr_e = S[:, live], P2[:, live], fr_e[live]
    feats: dict[str, float] = {"silent": 0.0}

    kmax = int(5000 / (SR / N_FFT))
    Sd = S[:kmax, ::2]
    mh = ndi.median_filter(Sd, size=(1, 17), mode="nearest") ** 2
    mp = ndi.median_filter(Sd, size=(17, 1), mode="nearest") ** 2
    feats["perc_ratio"] = float(mp.sum() / (mp.sum() + mh.sum() + 1e-12))

    cut = LOW_CUTOFF_HZ.get(instrument, 110.0)
    band = (freqs >= LOW_FLOOR_HZ) & (freqs < cut)
    feats["low_share"] = float(P2[band].sum() / (P2.sum() + 1e-12))

    flux = np.maximum(np.diff(np.log1p(30.0 * S), axis=1), 0.0)
    hi = (freqs > 2000) & (freqs < 9000)
    feats["bb_onset"] = float(np.percentile((flux[hi] > 0.05).mean(0), 90))

    fb = (freqs >= 1000) & (freqs < 8000)
    sb = S[fb] + 1e-9
    flat = np.exp(np.mean(np.log(sb), 0)) / np.mean(sb, 0)
    feats["flatness"] = float(np.sum(flat * (fr_e / fr_e.sum())))

    sub = S[(freqs > 150) & (freqs < 3000)][:, ::2]
    pk = (sub[1:-1] > sub[:-2]) & (sub[1:-1] >= sub[2:]) & (sub[1:-1] > 0.1 * sub.max(0))
    feats["polyphony"] = float(pk.sum(0).mean())
    return feats


def check_mix(y: np.ndarray, sr: int = SR, instrument: str = "phin") -> MixReport:
    """Verdict for one clip segment. ``instrument`` ("phin" | "guitar") sets the bass cutoff."""
    t0 = time.perf_counter()
    f = compute_features(y, sr, instrument)
    if f.get("silent", 0.0):
        return MixReport("solo", 0.5, [], f, (time.perf_counter() - t0) * 1000)
    # evidence = feature / threshold; > 1 means that cue fires
    ev = {
        "low": f["low_share"] / T_LOW_SHARE,
        "drums": max(f["flatness"] / T_FLATNESS, f["bb_onset"] / T_BB_ONSET, f["perc_ratio"] / T_PERC_RATIO),
        "other": f["polyphony"] / T_POLYPHONY,
    }
    reasons = []
    if ev["drums"] > 1:
        reasons.append(REASON_DRUMS)
    if ev["low"] > 1:
        reasons.append(REASON_LOW)
    if ev["other"] > 1:
        reasons.append(REASON_OTHER)
    top = max(ev.values())
    if reasons:
        conf = min(1.0, 0.5 + 0.5 * (top - 1.0))  # 2x over the threshold -> full confidence
        verdict = "mixed"
    else:
        conf = min(1.0, 0.5 + 0.5 * (1.0 - top))  # far under every threshold -> confident solo
        verdict = "solo"
    f = {**f, **{f"ev_{k}": v for k, v in ev.items()}}
    return MixReport(verdict, float(conf), reasons, f, (time.perf_counter() - t0) * 1000)


def check_file(path: Path, start_s: float | None = None, end_s: float | None = None, instrument: str = "phin") -> MixReport:
    import tempfile

    import soundfile as sf

    from .audio import to_wav

    with tempfile.TemporaryDirectory() as tmp:
        wav = to_wav(Path(path), Path(tmp), start_s, end_s)
        y, sr = sf.read(wav, dtype="float32", always_2d=True)
    return check_mix(y.mean(axis=1), sr, instrument)
