"""Pick-tremolo ('กรอปิ๊ก') collapse and 2-4 note legato chain grouping.

Pure functions operating on Note-like dataclass objects (no import of pipeline.py) and
shared short-hop `TransientFeatures` from `legato.py`.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import replace

import numpy as np

from .legato import HOP, TransientFeatures, pick_attack_probability

DEFAULT_FPS = 22050.0 / HOP
DEFAULT_BEAT_MS = 500.0

# Pick tremolo is ~7-16 Hz. A burst counts as tremolo when its median stroke interval is
# at or faster than the clip's 16th-note grid (on phin, 4+ same-pitch 16ths are tremolo)
# and never slower than ~7.4 Hz, whatever the tempo.
TREMOLO_MAX_MEDIAN_IOI_MS = 135.0  # ~7.4 Hz: slow phin tremolo still reads as one note
TREMOLO_MIN_MEDIAN_IOI_MS = 55.0  # ~18 Hz (faster than a human pick)
TREMOLO_SIXTEENTH_FRACTION = 1.1  # 4+ same-pitch 16ths in a row are played as tremolo on phin
TREMOLO_FASTEST_MEDIAN_IOI_MS = 62.5  # 16 Hz is always accepted, even at fast tempos
TREMOLO_IOI_JITTER = 1.3  # per-stroke slack around the median bound
PASS2_MIN_RATE_HZ = 7.0
PASS2_MAX_RATE_HZ = 18.0


def tremolo_median_ioi_bound_ms(beat_ms: float) -> float:
    """Largest median stroke interval (ms) that still counts as pick tremolo at this tempo."""
    sixteenth_bound = TREMOLO_SIXTEENTH_FRACTION * beat_ms / 4.0
    return max(TREMOLO_FASTEST_MEDIAN_IOI_MS, min(TREMOLO_MAX_MEDIAN_IOI_MS, sixteenth_bound))


def _frame_to_ms(frame: int, times: np.ndarray | None, fps: float) -> float:
    if times is not None and len(times) > 0:
        idx = min(max(int(frame), 0), len(times) - 1)
        return float(times[idx]) * 1000.0
    return float(frame) * 1000.0 / fps


def _burst_is_valid(
    burst: list,
    starts_ms: list[float],
    ends_ms: list[float],
    min_notes: int,
    min_ioi_ms: float,
    max_ioi_ms: float,
    transient_feats: TransientFeatures | None,
    max_median_ioi_ms: float = TREMOLO_MAX_MEDIAN_IOI_MS,
) -> tuple[bool, int, float, float]:
    """Validate a Pass-1 tremolo burst candidate.

    Returns (valid, dominant_pitch, median_ioi_ms, confidence).
    """
    k_len = len(burst)
    if k_len < min_notes:
        return False, 0, 0.0, 0.0

    iois = [starts_ms[k] - starts_ms[k - 1] for k in range(1, k_len)]
    if any(ioi < min_ioi_ms or ioi > max_ioi_ms for ioi in iois):
        return False, 0, 0.0, 0.0

    mean_ioi = float(np.mean(iois))
    if mean_ioi <= 0.0:
        return False, 0, 0.0, 0.0
    cv = float(np.std(iois) / mean_ioi)
    if cv > 0.35:
        return False, 0, 0.0, 0.0

    # Anti-FP Melodic Guard
    counts = Counter(int(n.pitch) for n in burst)
    if sum(1 for c in counts.values() if c >= 2) >= 2:
        return False, 0, 0.0, 0.0

    p_0 = max(counts, key=lambda p: (counts[p], -p))
    purity = counts[p_0] / k_len
    if purity < 0.85:
        return False, 0, 0.0, 0.0
    if int(burst[0].pitch) != p_0 or int(burst[-1].pitch) != p_0:
        return False, 0, 0.0, 0.0

    for idx in range(1, k_len - 1):
        if int(burst[idx].pitch) != p_0:
            dur = ends_ms[idx] - starts_ms[idx]
            if (
                abs(int(burst[idx].pitch) - p_0) != 1
                or dur >= 75.0
                or int(burst[idx - 1].pitch) != p_0
                or int(burst[idx + 1].pitch) != p_0
            ):
                return False, 0, 0.0, 0.0

    # Non-decaying energy across halves (rejects decaying sympathetic ghost bounces)
    half = k_len // 2
    mean_amp_1 = float(np.mean([float(n.amp) for n in burst[:half]]))
    mean_amp_2 = float(np.mean([float(n.amp) for n in burst[half:]]))
    if mean_amp_1 <= 0.0 or mean_amp_2 < 0.45 * mean_amp_1:
        return False, 0, 0.0, 0.0

    median_ioi = float(np.median(iois))
    # Rate gate: repeated deliberate picks at the 16th grid (or slower) are not tremolo.
    if not (TREMOLO_MIN_MEDIAN_IOI_MS <= median_ioi <= max_median_ioi_ms):
        return False, 0, 0.0, 0.0

    # Interior pluck evidence: >= 75% of interior transitions show pick attack or local flux peak
    if transient_feats is not None and transient_feats.frame_times_ms.size > 0:
        peak_tol = max(20.0, 0.35 * median_ioi)
        pk_ms = transient_feats.flux_peak_times_ms
        pluck_hits = 0
        for idx in range(1, k_len):
            p_pick, _ = pick_attack_probability(transient_feats, starts_ms[idx], ends_ms[idx - 1])
            has_flux = bool(pk_ms.size > 0 and float(np.abs(pk_ms - starts_ms[idx]).min()) <= peak_tol)
            if p_pick >= 0.45 or has_flux:
                pluck_hits += 1
        pluck_ratio = pluck_hits / (k_len - 1)
        if pluck_ratio < 0.75:
            return False, 0, 0.0, 0.0
    else:
        pluck_ratio = 0.85

    reg_score = max(0.0, 1.0 - cv / 0.35)
    len_score = min(1.0, max(0.0, (k_len - (min_notes - 1)) / 4.0))
    conf = 0.55 + 0.14 * reg_score + 0.12 * len_score + 0.05 * purity + 0.10 * pluck_ratio
    conf = round(max(0.55, min(0.98, conf)), 3)
    return True, p_0, median_ioi, conf


def _detect_sustained_tremolo(
    note,
    start_ms: float,
    end_ms: float,
    transient_feats: TransientFeatures,
) -> tuple[bool, float, int, float]:
    """Pass 2: Detect super-fast (> 14 Hz) or fused tremolo inside a single >= 280 ms note.

    Returns (detected, rate_hz, strokes, confidence).
    """
    from scipy.signal import find_peaks

    dur_ms = end_ms - start_ms
    if dur_ms < 280.0:
        return False, 0.0, 0, 0.0

    ft = transient_feats.frame_times_ms
    flux = transient_feats.high_flux
    if ft.size < 8 or flux.size != ft.size:
        return False, 0.0, 0, 0.0

    lag = transient_feats.lag_ms
    lo_ms = start_ms + 25.0 + lag
    hi_ms = end_ms - 25.0 + lag
    if hi_ms - lo_ms < 150.0:
        return False, 0.0, 0, 0.0

    mask = (ft >= lo_ms) & (ft <= hi_ms)
    idx = np.flatnonzero(mask)
    if idx.size < 12:
        return False, 0.0, 0, 0.0

    seg_flux = flux[idx]
    pos_flux = seg_flux[seg_flux > 0.0]
    med_flux = float(np.median(pos_flux)) if pos_flux.size else 0.0
    baseline = max(med_flux, 0.25)

    peaks_rel, _ = find_peaks(
        seg_flux,
        distance=4,  # 4 * 5.8 ms = 23.2 ms (resolves up to > 20 Hz)
        height=max(0.8, 1.5 * baseline),
        prominence=max(0.4, 0.7 * baseline),
    )
    if peaks_rel.size < 4:
        return False, 0.0, 0, 0.0

    peak_idx = idx[peaks_rel]
    peak_times_ms = ft[peak_idx] - lag
    iois = np.diff(peak_times_ms)
    mean_ioi = float(np.mean(iois))
    if mean_ioi <= 0.0:
        return False, 0.0, 0, 0.0

    cv = float(np.std(iois) / mean_ioi)
    if cv > 0.35:
        return False, 0.0, 0, 0.0

    median_ioi = float(np.median(iois))
    rate_hz = 1000.0 / median_ioi
    if not (PASS2_MIN_RATE_HZ <= rate_hz <= PASS2_MAX_RATE_HZ):
        return False, 0.0, 0, 0.0

    # Strong HF flatness / flux / non-decaying energy verification (guards against plain sustained notes)
    peak_fluxes = flux[peak_idx]
    mean_peak_flux = float(np.mean(peak_fluxes))
    trough_indices = np.clip((peak_idx[:-1] + peak_idx[1:]) // 2, 0, len(flux) - 1)
    trough_flux = float(np.median(flux[trough_indices])) if trough_indices.size else 0.0
    if mean_peak_flux < 1.2 or mean_peak_flux < 2.0 * max(trough_flux, 0.1):
        return False, 0.0, 0, 0.0

    sfm_vals = []
    hf_peak_vals = []
    rms_vals = []
    for p in peak_idx:
        lo_p, hi_p = max(0, int(p) - 1), min(len(ft), int(p) + 2)
        sfm_vals.append(float(transient_feats.hf_sfm[lo_p:hi_p].max()))
        hf_peak_vals.append(float(transient_feats.hf_power[lo_p:hi_p].max()))
        rms_vals.append(float(transient_feats.broadband_rms[lo_p:hi_p].max()))

    mean_sfm = float(np.mean(sfm_vals))
    trough_hf = float(np.median(transient_feats.hf_power[trough_indices])) if trough_indices.size else 0.0
    hf_ratio = float(np.mean(hf_peak_vals)) / max(trough_hf, 1e-12)
    if mean_sfm < 0.05 and hf_ratio < 1.8:
        return False, 0.0, 0, 0.0

    half = len(rms_vals) // 2
    rms_1 = float(np.mean(rms_vals[:half]))
    rms_2 = float(np.mean(rms_vals[half:]))
    if rms_1 <= 0.0 or rms_2 < 0.35 * rms_1:
        return False, 0.0, 0, 0.0

    # Include initial onset stroke if aligned with the tremolo pulse
    extra_start = 1 if (peak_times_ms[0] - start_ms) <= 1.6 * median_ioi else 0
    strokes = int(peaks_rel.size + extra_start)

    reg_score = max(0.0, 1.0 - cv / 0.35)
    stroke_score = min(1.0, max(0.0, (strokes - 3) / 6.0))
    sfm_score = min(1.0, mean_sfm / 0.25)
    conf = 0.56 + 0.16 * reg_score + 0.12 * stroke_score + 0.12 * sfm_score
    conf = round(max(0.55, min(0.96, conf)), 3)
    return True, round(rate_hz, 1), strokes, conf


def collapse_tremolo(
    notes: list,
    transient_feats: TransientFeatures | None,
    beat_ms: float | None,
    cfg,
    times: np.ndarray | None = None,
    fps: float = DEFAULT_FPS,
) -> list:
    """Detect and collapse rapid alternate-pick tremolo ('กรอปิ๊ก') in two passes:

    Pass 1: Collapse consecutive >= `tremolo_min_notes` (default 4) same-pitch rapid strokes
            (with strict Anti-FP Melodic Guard against 2-3 hit figures and 16th-note runs).
    Pass 2: Inspect >= 280 ms non-tremolo sustained notes for >= 4 regular interior `high_flux`
            pick peaks (8-20 Hz) to catch fused super-fast tremolo.
    """
    if not notes:
        return notes

    b_ms = float(beat_ms) if beat_ms is not None and beat_ms > 0 else DEFAULT_BEAT_MS
    min_notes = max(4, int(getattr(cfg, "tremolo_min_notes", 4)))
    min_ioi_ms = 40.0
    max_median_ioi_ms = tremolo_median_ioi_bound_ms(b_ms)
    max_ioi_ms = TREMOLO_IOI_JITTER * max_median_ioi_ms

    # Pass 1: multi-note burst collapse
    out: list = []
    n_total = len(notes)
    i = 0
    while i < n_total:
        cur = notes[i]
        if getattr(cur, "pair", False) or getattr(cur, "paired", False):
            out.append(cur)
            i += 1
            continue

        # Collect maximal rapid window around cur.pitch (+-1 semitone tolerance for isolated glitches)
        run = [cur]
        run_starts = [_frame_to_ms(cur.start, times, fps)]
        run_ends = [_frame_to_ms(cur.end, times, fps)]
        j = i + 1
        while j < n_total:
            nxt = notes[j]
            if getattr(nxt, "pair", False) or getattr(nxt, "paired", False):
                break
            nxt_s = _frame_to_ms(nxt.start, times, fps)
            ioi = nxt_s - run_starts[-1]
            if ioi < min_ioi_ms or ioi > max_ioi_ms:
                break
            if abs(int(nxt.pitch) - int(cur.pitch)) > 1:
                break
            run.append(nxt)
            run_starts.append(nxt_s)
            run_ends.append(_frame_to_ms(nxt.end, times, fps))
            j += 1

        # Trim a trailing non-anchor note so an adjacent melodic note right after a burst isn't swallowed
        trimmed_run = list(run)
        trimmed_starts = list(run_starts)
        trimmed_ends = list(run_ends)
        if len(trimmed_run) > min_notes and int(trimmed_run[-1].pitch) != int(cur.pitch):
            # Only trim trailing different-pitch notes if the prefix is not an alternating melodic run
            prefix_counts = Counter(int(n.pitch) for n in trimmed_run)
            if sum(1 for c in prefix_counts.values() if c >= 2) < 2:
                while len(trimmed_run) >= min_notes and int(trimmed_run[-1].pitch) != int(cur.pitch):
                    trimmed_run.pop()
                    trimmed_starts.pop()
                    trimmed_ends.pop()

        ok, p_0, median_ioi, conf = _burst_is_valid(
            trimmed_run, trimmed_starts, trimmed_ends, min_notes, min_ioi_ms, max_ioi_ms, transient_feats,
            max_median_ioi_ms=max_median_ioi_ms,
        )
        if ok:
            collapsed = replace(
                trimmed_run[0],
                end=trimmed_run[-1].end,
                pitch=p_0,
                amp=float(max(n.amp for n in trimmed_run)),
                bends=None,
                tag=None,
                legato_conf=None,
                tremolo=True,
                tremolo_conf=conf,
                tremolo_source="ai",
                tremolo_rate_hz=round(1000.0 / median_ioi, 1),
                tremolo_strokes=len(trimmed_run),
            )
            out.append(collapsed)
            i += len(trimmed_run)
        else:
            out.append(cur)
            i += 1

    # Pass 2: sustained-note super-fast tremolo (> 14 Hz or fused single note)
    if transient_feats is not None and transient_feats.high_flux.size > 0:
        for k, n in enumerate(out):
            if (
                getattr(n, "tremolo", False)
                or getattr(n, "pair", False)
                or getattr(n, "paired", False)
                or getattr(n, "tag", None) == "~"
            ):
                continue
            s_ms = _frame_to_ms(n.start, times, fps)
            e_ms = _frame_to_ms(n.end, times, fps)
            detected, rate_hz, strokes, conf = _detect_sustained_tremolo(n, s_ms, e_ms, transient_feats)
            if detected:
                out[k] = replace(
                    n,
                    tag=None,
                    legato_conf=None,
                    tremolo=True,
                    tremolo_conf=conf,
                    tremolo_source="ai",
                    tremolo_rate_hz=rate_hz,
                    tremolo_strokes=strokes,
                )

    return out


def group_legato_chains(
    notes: list,
    beat_ms: float | None,
    times: np.ndarray | None = None,
    fps: float = DEFAULT_FPS,
) -> list:
    """Group contiguous single-pluck legato chains [N0, N1, ..., Nk] (2 <= len <= 4).

    N0 has `tag not in ("h", "p")` (plucked anchor) and N1..Nk have `tag in ("h", "p")`.
    Assigns sequential positive `legato_group_id = 1, 2, ...` and marks `legato_cluster = True`
    when ornament steps are rapid (`median_step_ms <= min(180, 0.45 * beat_ms)` or
    `len >= 3` within `<= 0.75 * beat_ms`).
    """
    for n in notes:
        n.legato_group_id = None
        n.legato_cluster = None

    b_ms = float(beat_ms) if beat_ms is not None and beat_ms > 0 else DEFAULT_BEAT_MS
    melodic = [n for n in notes if not getattr(n, "pair", False)]
    group_id = 0
    i = 0
    while i < len(melodic):
        anchor = melodic[i]
        if (
            anchor.tag in ("h", "p", "~")
            or getattr(anchor, "tremolo", False)
            or getattr(anchor, "paired", False)
        ):
            i += 1
            continue

        chain = [anchor]
        j = i + 1
        while (
            j < len(melodic)
            and len(chain) < 4
            and melodic[j].tag in ("h", "p")
            and not getattr(melodic[j], "tremolo", False)
            and not getattr(melodic[j], "paired", False)
        ):
            chain.append(melodic[j])
            j += 1

        # Fail closed on overflow: a 5th+ h/p follower cannot belong to a single-pluck
        # chain, so drop its tag rather than leave a tagged note with no group.
        while (
            j < len(melodic)
            and melodic[j].tag in ("h", "p")
            and not getattr(melodic[j], "tremolo", False)
            and not getattr(melodic[j], "paired", False)
        ):
            melodic[j].tag = None
            melodic[j].legato_conf = None
            j += 1

        if 2 <= len(chain) <= 4:
            group_id += 1
            starts = [_frame_to_ms(m.start, times, fps) for m in chain]
            steps = [starts[k] - starts[k - 1] for k in range(1, len(starts))]
            median_step_ms = float(np.median(steps))
            span_ms = starts[-1] - starts[0]
            is_cluster = (
                median_step_ms <= min(180.0, 0.45 * b_ms)
                or (len(chain) >= 3 and span_ms <= 0.75 * b_ms)
            )
            for m in chain:
                m.legato_group_id = group_id
                m.legato_cluster = True if is_cluster else None
            i = j
        else:
            i += 1

    return notes
