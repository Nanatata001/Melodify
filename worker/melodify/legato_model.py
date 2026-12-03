"""Experimental legato classifier utilities; synthetic data is never a release gate.

The portable JSON format contains only numeric decision trees, not executable pickle.
Callers must explicitly opt in and supply a trained model. Scores are not calibrated
probabilities for real instruments until validated against human-labelled recordings.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

FEATURES = ("pitch_delta", "pitch_distance", "ioi_s", "previous_duration_s",
            "previous_amp", "current_amp", "amp_delta", "rms_before", "rms_after",
            "rms_ratio_db", "hfc_ratio_db", "spectral_flux", "onset_strength",
            "decay_slope_db", "peak_ratio", "zero_crossing_change")


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x * x))) if len(x) else 0.0


def features(y: np.ndarray, sr: int, onset_s: float, previous_pitch: int,
             current_pitch: int, ioi_s: float, previous_duration_s: float,
             previous_amp: float, current_amp: float, onset_strength: float = 0.0) -> np.ndarray:
    """Extract the same ordered features during training and inference.

    Uses fixed 30 ms windows and relative energy so volume differences alone do not
    dominate the attack cues. Empty or out-of-range windows yield finite values.
    Synthetic training uses exact boundaries, constant note amplitudes and an onset
    head value of zero. Those features therefore do not model basic-pitch uncertainty.
    """
    x = np.asarray(y, dtype=np.float64).reshape(-1)
    if sr <= 0 or not np.isfinite(x).all():
        raise ValueError("audio must be finite and sample rate positive")
    n = max(8, round(sr * 0.03))
    center = round(onset_s * sr)

    def window(start: int) -> np.ndarray:
        result = np.zeros(n)
        lo, hi = max(0, start), min(len(x), start + n)
        if hi > lo:
            result[lo - start:hi - start] = x[lo:hi]
        return result

    pre, post, earlier = window(center - n), window(center), window(center - 2*n)
    rp, rq = _rms(pre), _rms(post)
    eps = 1e-10
    spectrum_pre = np.abs(np.fft.rfft(pre * np.hanning(n)))
    spectrum_post = np.abs(np.fft.rfft(post * np.hanning(n)))
    freq = np.fft.rfftfreq(n, 1 / sr)
    band = (freq >= 2000) & (freq <= 8000)
    hfc = 10 * np.log10((np.sum(spectrum_post[band]**2) + eps) /
                        (np.sum(spectrum_pre[band]**2) + eps))
    flux = np.maximum(spectrum_post - spectrum_pre, 0).sum() / (spectrum_pre.sum() + spectrum_post.sum() + eps)
    crossing = lambda a: float(np.mean(np.signbit(a[1:]) != np.signbit(a[:-1])))
    delta = current_pitch - previous_pitch
    result = np.array([delta, abs(delta), ioi_s, previous_duration_s, previous_amp,
                       current_amp, current_amp - previous_amp, rp, rq,
                       20*np.log10((rq + eps)/(rp + eps)), hfc, flux, onset_strength,
                       20*np.log10((rp + eps)/(_rms(earlier) + eps)),
                       np.max(np.abs(post))/(np.max(np.abs(pre)) + eps),
                       crossing(post)-crossing(pre)], dtype=np.float64)
    if not np.isfinite(result).all():
        raise ValueError("non-finite feature")
    return result


def synthetic_examples(count: int = 2000, seed: int = 0):
    """Generate labelled examples with randomized notes, noise, EQ, drone and reverb.

    Labels describe the synthesis process, not human performance annotations.
    """
    from .synth import SR, pluck, render_legato

    if count < 2:
        raise ValueError("count must be at least two")
    rng = np.random.default_rng(seed)
    for i in range(count):
        first = int(rng.integers(52, 76))
        step = int(rng.integers(1, 6)) * int(rng.choice([-1, 1]))
        second = first + step
        change = float(rng.uniform(0.25, 0.65))
        duration = change + 0.2
        decay = float(rng.uniform(0.993, 0.999))
        legato = i % 2 == 0
        if legato:
            y = render_legato([(0, first), (change, second)], duration, decay, seed + i)
        else:
            y = np.zeros(int(duration * SR))
            k = round(change * SR)
            a = pluck(first, change, decay, seed + i)
            b = pluck(second, duration - change, decay, seed + i + count)
            y[:min(k, len(a))] = a[:k]
            y[k:k + min(len(y)-k, len(b))] += b[:len(y)-k] * rng.uniform(0.5, 1.2)
            y *= 0.9 / (np.max(np.abs(y)) or 1.0)
        if rng.random() < 0.6:
            drone = pluck(first - 12, duration, decay, seed + i + 2 * count)
            k = min(len(y), len(drone))
            y[:k] += drone[:k] * rng.uniform(0.02, 0.3)
        y += rng.normal(0, rng.uniform(0, 0.006), len(y))
        # Random low-pass EQ and short, low-gain reflection shared by both classes.
        sos = butter(1, rng.uniform(2500, 9000), fs=SR, output="sos")
        y = sosfilt(sos, y)
        delay = round(rng.uniform(0.015, 0.06) * SR)
        y[delay:] += y[:-delay] * rng.uniform(0, 0.25)
        y *= rng.uniform(0.4, 1.4)
        yield features(y, SR, change, first, second, change, change, 0.8, 0.8), int(legato)


def export_model(model, path: str | Path) -> None:
    """Export a binary sklearn GradientBoostingClassifier to bounded-size JSON."""
    if list(model.classes_) != [0, 1]:
        raise ValueError("expected binary classes 0 and 1")
    trees = []
    for estimator in model.estimators_[:, 0]:
        t = estimator.tree_
        trees.append({"left": t.children_left.tolist(), "right": t.children_right.tolist(),
                      "feature": t.feature.tolist(), "threshold": t.threshold.tolist(),
                      "value": t.value[:, 0, 0].tolist()})
    prior = float(model.init_.class_prior_[1])
    doc = {"version": 1, "features": FEATURES, "base": math.log(prior/(1-prior)),
           "learning_rate": model.learning_rate, "trees": trees}
    data = json.dumps(doc, separators=(",", ":"), allow_nan=False)
    if len(data.encode("utf-8")) > 100_000:
        raise ValueError("model exceeds 100 KB")
    Path(path).write_text(data, encoding="utf-8")


def predict(model: dict, values: np.ndarray) -> float:
    """Predict legato probability using portable JSON, without importing sklearn."""
    if model.get("version") != 1 or tuple(model.get("features", ())) != FEATURES:
        raise ValueError("unsupported legato model format")
    values = np.asarray(values, dtype=float)
    if values.shape != (len(FEATURES),) or not np.isfinite(values).all():
        raise ValueError("invalid legato feature vector")
    score = float(model["base"])
    for tree in model["trees"]:
        node = 0
        for _ in range(len(tree["left"])):
            if tree["left"][node] == -1:
                break
            node = (tree["left"][node] if values[tree["feature"][node]] <= tree["threshold"][node]
                    else tree["right"][node])
        else:
            raise ValueError("cyclic legato model tree")
        score += model["learning_rate"] * tree["value"][node]
    return 1.0 / (1.0 + math.exp(-max(-700.0, min(700.0, score))))


def validate_model(model: dict) -> None:
    """Validate every branch before use, including branches a probe may not visit."""
    def number(value):
        return type(value) in (int, float) and math.isfinite(value)

    if model.get("version") != 1 or tuple(model.get("features", ())) != FEATURES:
        raise ValueError("unsupported legato model format")
    if not all(number(model[k]) for k in ("base", "learning_rate")):
        raise ValueError("non-finite model parameter")
    if not isinstance(model["trees"], list) or len(model["trees"]) > 100:
        raise ValueError("invalid tree count")
    for tree in model["trees"]:
        size = len(tree["left"])
        if not 1 <= size <= 1023 or any(len(tree[k]) != size for k in ("right", "feature", "threshold", "value")):
            raise ValueError("invalid tree arrays")
        seen, stack = set(), [0]
        while stack:
            node = stack.pop()
            if type(node) is not int or not 0 <= node < size or node in seen:
                raise ValueError("invalid tree structure")
            seen.add(node)
            if not all(number(tree[k][node]) for k in ("threshold", "value")):
                raise ValueError("non-finite tree value")
            left, right = tree["left"][node], tree["right"][node]
            if left == -1 and right == -1:
                continue
            feature = tree["feature"][node]
            if type(feature) is not int or not 0 <= feature < len(FEATURES):
                raise ValueError("invalid feature index")
            stack.extend([left, right])
        if len(seen) != size:
            raise ValueError("unreachable tree node")


def train(path: str | Path, count: int = 2000, seed: int = 0) -> None:
    from sklearn.ensemble import GradientBoostingClassifier

    rows = list(synthetic_examples(count, seed))
    model = GradientBoostingClassifier(n_estimators=50, max_depth=2, random_state=seed)
    model.fit(np.stack([x for x, _ in rows]), [label for _, label in rows])
    export_model(model, path)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Train experimental legato model from synthetic audio")
    parser.add_argument("output", type=Path)
    parser.add_argument("--count", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    train(args.output, args.count, args.seed)
