"""Helpers for hammer-on/pull-off analysis, noise removal and phin octave double-stops.

Pure functions on frame indexes (basic-pitch frames, FPS = 22050/256) or plain arrays, so the
same cases can be ported to TypeScript (see eval/fixtures/stages). No import of pipeline.py.
"""

from __future__ import annotations

from dataclasses import dataclass
import math

import numpy as np

HOP = 256
SHORT_HOP = 128
SHORT_N_FFT = 512
MIDI_OFFSET = 21
CONTOUR_BINS_PER_SEMITONE = 3
CONTOUR_BIAS_BINS = 1.0  # ~33.3 cents bias measured on exact harmonic tones


def energy_envelope(y: np.ndarray, sr: int, n_fft: int = 1024) -> np.ndarray:
    """Broadband power per librosa frame (hop 256, centred): sum of squared STFT magnitudes."""
    import librosa

    return (np.abs(librosa.stft(y, n_fft=n_fft, hop_length=HOP)) ** 2).sum(axis=0)


def rise_db(energy: np.ndarray, frame: float, sr: int, window_ms: float = 30.0) -> float:
    """dB rise of mean energy in the window after `frame` vs the window before it (envelope frames)."""
    n = max(1, round(window_ms / 1000 * sr / HOP))
    f = int(round(frame))
    if f < 1 or f >= len(energy):
        return 0.0
    cs = np.concatenate([[0.0], np.cumsum(energy)])
    lo, hi = max(0, f - n), min(len(energy), f + n)
    before = (cs[f] - cs[lo]) / (f - lo)
    after = (cs[hi] - cs[f]) / (hi - f)
    eps = 1e-8 * float(energy.max(initial=0.0)) + 1e-20
    return float(10 * np.log10((after + eps) / (before + eps)))


def band_energy(y: np.ndarray, sr: int, fmin: float = 2000.0, fmax: float = 8000.0, n_fft: int = 1024) -> np.ndarray:
    """Power in [fmin, fmax] Hz per librosa frame (hop 256, centred). Default band is the HFC band."""
    import librosa

    power = np.abs(librosa.stft(y, n_fft=n_fft, hop_length=HOP)) ** 2
    freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)
    return power[(freqs >= fmin) & (freqs <= fmax)].sum(axis=0)


def hfc_ratio_db(band: np.ndarray, frame: float, sr: int, window_ms: float = 30.0) -> float:
    """HFC cue: dB ratio of 2-8 kHz energy (`band_energy`) in the window after `frame` vs before.
    A pluck's broadband noise burst lifts it sharply; a hammer-on/pull-off only moves partials."""
    return rise_db(band, frame, sr, window_ms)


def hfc_hit(band: np.ndarray, times: np.ndarray, frame: int, sr: int, db: float, reach: float) -> bool:
    """Any basic-pitch frame within +-`reach` frames of `frame` has an HFC ratio above `db`."""
    lo, hi = max(0, int(np.floor(frame - reach))), min(len(times) - 1, int(np.ceil(frame + reach)))
    return any(hfc_ratio_db(band, times[k] * sr / HOP, sr) > db for k in range(lo, hi + 1))


def reattack_frames(energy: np.ndarray, times: np.ndarray, sr: int, db: float, window_ms: float = 30.0) -> np.ndarray:
    """basic-pitch frame indexes whose time shows a re-attack (energy rise > `db`)."""
    # rise_db for every frame at once: calling it per frame redid the prefix sum of the whole clip each time
    n = max(1, round(window_ms / 1000 * sr / HOP))
    f = np.rint(np.asarray(times) * sr / HOP).astype(int)
    keep = np.flatnonzero((f >= 1) & (f < len(energy)))
    f = f[keep]
    cs = np.concatenate([[0.0], np.cumsum(energy, dtype=float)])
    lo, hi = np.maximum(0, f - n), np.minimum(len(energy), f + n)
    eps = 1e-8 * float(energy.max(initial=0.0)) + 1e-20
    rise = 10 * np.log10(((cs[hi] - cs[f]) / (hi - f) + eps) / ((cs[f] - cs[lo]) / (f - lo) + eps))
    return keep[rise > db]


def highpass(y: np.ndarray, sr: int, hz: float) -> np.ndarray:
    """4th-order Butterworth high-pass, zero phase. Suggested: phin 70 Hz, guitar 50 Hz."""
    from scipy.signal import butter, sosfiltfilt

    sos = butter(4, hz, btype="highpass", fs=sr, output="sos")
    return sosfiltfilt(sos, y)


def note_gate(notes: list, min_amp: float, min_ms: float, fps: float) -> list:
    """Drop notes that are both quiet (amp < min_amp) and short (< min_ms)."""
    min_frames = min_ms / 1000 * fps
    return [n for n in notes if not (n.amp < min_amp and n.end - n.start < min_frames)]


def rings_like_string(y: np.ndarray, sr: int, start_s: float, hz: float) -> bool:
    """A plucked string has overtones at whole multiples of its pitch; a drum skin has them in between, or none."""
    part = y[int((start_s + 0.03) * sr) : int((start_s + 0.15) * sr)]
    if len(part) < 0.05 * sr:
        return True  # too close to the end to tell
    spectrum = np.abs(np.fft.rfft(part * np.hanning(len(part)), 16384))

    def peak(f: float) -> float:
        half = max(14.0, 0.02 * f)
        return float(spectrum[int((f - half) * 16384 / sr) : int((f + half) * 16384 / sr) + 2].max(initial=0.0))

    overtones = sum(peak(hz * k) for k in range(2, 7))
    between = sum(peak(hz * (k + 0.5)) for k in range(1, 6))
    return overtones >= 0.4 * peak(hz) or overtones >= 0.7 * between


def drum_gate(notes: list, y: np.ndarray, sr: int, times: np.ndarray, max_amp: float, low_share: float,
              stretch: float = 1.0) -> list:
    """Drop notes that do not ring like a string, and unsure ones that start on a drum hit: a burst below 130 Hz,
    where a phin (lowest string about 147 Hz) has almost no energy. `times` = seconds of each model frame,
    `stretch` = how much higher than standard pitch the recording is."""
    low = band_energy(y, sr, 30.0, 130.0)
    share = low / (band_energy(y, sr, 0.0, sr / 2) + 1e-12)
    steady = np.percentile(low, 20)  # mains hum or rumble under the whole clip is not a hit

    def on_hit(n) -> bool:
        at = min(int(times[n.start] * sr / HOP), len(low) - 1)
        near = slice(max(0, at - 4), at + 6)  # about 50 ms either way
        return share[near].max() >= low_share and low[near].max() > 4 * steady

    return [n for n in notes if (n.amp >= max_amp or not on_hit(n))
            and rings_like_string(y, sr, times[n.start], 440 * 2 ** ((n.pitch - 69) / 12) * stretch)]


def is_trill(run: list, min_frames: float) -> bool:
    """Run alternates between exactly two pitches 1-2 semitones apart, every note >= min_frames."""
    pitches = [n.pitch for n in run]
    if len(set(pitches)) != 2 or abs(pitches[0] - next(p for p in pitches if p != pitches[0])) not in (1, 2):
        return False
    if any(pitches[k] != pitches[k - 2] for k in range(2, len(pitches))):
        return False
    return all(n.end - n.start >= min_frames for n in run)


def two_strings(p1: int, p2: int, strings: list[int], max_fret: int) -> bool:
    """p1 and p2 can sound together: two different strings each reach one pitch within max_fret."""
    for i, a in enumerate(strings):
        for j, b in enumerate(strings):
            if i != j and a <= p1 <= a + max_fret and b <= p2 <= b + max_fret:
                return True
    return False


def find_octave_partner(n, group: list, cfg, frames: np.ndarray | None, prof: dict | None,
                        onset_strength) -> object | None:
    """Best same-cluster note exactly an octave from `n` that is a real second voice, else None.

    Activation test: mean posteriorgram value at the partner's pitch over its span; when no
    posteriorgram is supplied the partner's `amp` stands in for it. `onset_strength(note)` is the
    model onset activation (None = no onset posteriorgram), needed (>= 0.5) when the partner sits
    on a drone pitch.
    With `cfg.pair_harmonic_check` the partner must also pass `harmonic_check` (W2-4)."""
    best = None
    for m in group:
        if m is n or abs(m.pitch - n.pitch) != 12 or m.amp < cfg.pair_min_amp_ratio * n.amp:
            continue
        if _activation(m, frames) < cfg.pair_min_frame:
            continue
        if prof is not None:
            if not two_strings(n.pitch, m.pitch, prof["strings"], prof["max_fret"]):
                continue
            if m.pitch in prof["drone_pitches"] and (onset_strength is None or onset_strength(m) < 0.5):
                continue
        if cfg.pair_harmonic_check and not harmonic_check(n, m, cfg, frames, onset_strength):
            continue
        if best is None or m.amp > best.amp:
            best = m
    return best


def harmonic_check(n, m, cfg, frames: np.ndarray | None, onset_strength, fps: float = 22050 / HOP) -> bool:
    """True when octave partner `m` of melody note `n` looks like a second plucked string rather
    than an overtone artefact of basic-pitch. All of:

    1. struck together: |m.start - n.start| <= cfg.pair_max_onset_ms;
    2. the low note is not a sub-harmonic ghost: salience(low) >= cfg.pair_low_salience_ratio
       x salience(high);
    3. a HIGH partner is not just the low note's 2nd harmonic: salience(high) >=
       cfg.pair_high_salience_ratio x salience(low), and (when `onset_strength` is given) the
       model onset head fires at its own pitch (>= cfg.pair_min_onset). A harmonic rides on the
       low note's attack, so it has no onset of its own.

    Salience = mean posteriorgram value at the pitch over the first cfg.pair_salience_ms from the
    melody note's start (both notes' attack). Without a posteriorgram, `amp` stands in for it.
    When the check fails the melody note stays unpaired, so octave_fix still applies to it."""
    if abs(m.start - n.start) > cfg.pair_max_onset_ms / 1000 * fps:
        return False
    lo, hi = (n, m) if n.pitch < m.pitch else (m, n)
    win = max(1, round(cfg.pair_salience_ms / 1000 * fps))
    s_lo, s_hi = _salience(lo, n.start, win, frames), _salience(hi, n.start, win, frames)
    if s_lo < cfg.pair_low_salience_ratio * s_hi:
        return False
    if m is hi:
        if s_hi < cfg.pair_high_salience_ratio * s_lo:
            return False
        if onset_strength is not None and onset_strength(m) < cfg.pair_min_onset:
            return False
    return True


def _salience(note, start: int, win: int, frames: np.ndarray | None) -> float:
    if frames is None:
        return float(note.amp)
    b = note.pitch - MIDI_OFFSET
    if not 0 <= b < frames.shape[1]:
        return 0.0
    seg = frames[start : start + win, b]
    return float(seg.mean()) if len(seg) else 0.0


def _activation(m, frames: np.ndarray | None) -> float:
    if frames is None:
        return m.amp
    b = m.pitch - MIDI_OFFSET
    if not 0 <= b < frames.shape[1]:
        return 0.0
    seg = frames[m.start : max(m.end, m.start + 1), b]
    return float(seg.mean()) if len(seg) else 0.0


# ------------------------------------------------------------------ v2 short-hop transients & geometry


@dataclass
class TransientFeatures:
    """Lag-compensated short-hop (hop=128, n_fft=512 -> 5.8 ms at 22050 Hz) transient features.

    Shared between legato v2 pick-attack scoring and pick-tremolo ('กรอปิ๊ก') detection.
    """

    sr: int
    hop: int
    n_fft: int
    frame_times_ms: np.ndarray
    hf_power: np.ndarray       # 3.0-9.0 kHz power per frame
    low_power: np.ndarray      # 200-1500 Hz power per frame
    broadband_rms: np.ndarray  # broadband STFT RMS per frame
    hf_sfm: np.ndarray         # 2.5-9.0 kHz spectral flatness (0..1)
    high_flux: np.ndarray      # onset strength (> flux_fmin, center=False -> zero padding lag)
    flux_peaks: np.ndarray     # detected peak frame indexes in `high_flux`
    flux_peak_times_ms: np.ndarray  # lag-compensated peak times in ms
    lag_ms: float = 0.0


def extract_transient_features(
    y: np.ndarray,
    sr: int = 22050,
    hop: int = SHORT_HOP,
    n_fft: int = SHORT_N_FFT,
    flux_fmin: float = 1200.0,
    flux_delta: float = 0.22,
    flux_wait: int = 4,
    lag_ms: float = 0.0,
) -> TransientFeatures:
    """Compute short-hop lag-compensated transient features (`hop=128, n_fft=512` -> 5.8 ms at 22050 Hz).

    Using `center=False` on `onset_strength` removes librosa's default `n_fft=2048` (+38 ms) padding lag,
    and `wait=4` (23 ms at hop=128) preserves rapid 50 ms tremolo / fast-picking peaks.
    """
    import librosa

    arr = np.asarray(y, dtype=np.float32)
    if arr.size == 0:
        empty_f = np.zeros(0, dtype=np.float64)
        empty_i = np.zeros(0, dtype=int)
        return TransientFeatures(
            sr=sr, hop=hop, n_fft=n_fft, frame_times_ms=empty_f, hf_power=empty_f,
            low_power=empty_f, broadband_rms=empty_f, hf_sfm=empty_f, high_flux=empty_f,
            flux_peaks=empty_i, flux_peak_times_ms=empty_f, lag_ms=lag_ms,
        )

    S = np.abs(librosa.stft(arr, n_fft=n_fft, hop_length=hop)).astype(np.float32, copy=False)
    power = S * S
    freqs = librosa.fft_frequencies(sr=sr, n_fft=n_fft)

    hf_mask = (freqs >= 3000.0) & (freqs <= 9000.0)
    low_mask = (freqs >= 200.0) & (freqs <= 1500.0)
    sfm_mask = (freqs >= 2500.0) & (freqs <= 9000.0)
    flux_mask = freqs >= flux_fmin

    hf_power = power[hf_mask].sum(axis=0, dtype=np.float64) if hf_mask.any() else np.zeros(power.shape[1], dtype=np.float64)
    low_power = power[low_mask].sum(axis=0, dtype=np.float64) if low_mask.any() else np.zeros(power.shape[1], dtype=np.float64)
    broadband_rms = np.sqrt(power.sum(axis=0, dtype=np.float64))

    if sfm_mask.any():
        eps = np.float32(1e-12)
        sfm_band = power[sfm_mask] + eps
        hf_sfm = np.clip(
            np.exp(np.mean(np.log(sfm_band), axis=0, dtype=np.float64)) / np.mean(sfm_band, axis=0, dtype=np.float64),
            0.0,
            1.0,
        )
        del sfm_band
    else:
        hf_sfm = np.zeros(power.shape[1], dtype=np.float64)

    n_frames = power.shape[1]
    del power

    S_flux = S[flux_mask] if flux_mask.any() else S
    high_flux = librosa.onset.onset_strength(
        S=librosa.amplitude_to_db(S_flux),
        sr=sr,
        hop_length=hop,
        center=False,
    ).astype(np.float64)
    del S, S_flux
    if len(high_flux) < n_frames:
        high_flux = np.pad(high_flux, (0, n_frames - len(high_flux)))
    elif len(high_flux) > n_frames:
        high_flux = high_flux[:n_frames]

    if len(high_flux) >= max(3, flux_wait + 1) and float(high_flux.max(initial=0.0)) > 0.0:
        peaks = librosa.onset.onset_detect(
            onset_envelope=high_flux,
            sr=sr,
            hop_length=hop,
            delta=flux_delta,
            wait=flux_wait,
            units="frames",
        )
        flux_peaks = np.asarray(peaks, dtype=int)
    else:
        flux_peaks = np.zeros(0, dtype=int)

    frame_times_ms = np.arange(n_frames, dtype=np.float64) * (hop / sr * 1000.0)
    if len(flux_peaks):
        valid = flux_peaks[(flux_peaks >= 0) & (flux_peaks < n_frames)]
        flux_peaks = valid
        flux_peak_times_ms = np.maximum(0.0, frame_times_ms[valid] - lag_ms)
    else:
        flux_peak_times_ms = np.zeros(0, dtype=np.float64)

    return TransientFeatures(
        sr=sr,
        hop=hop,
        n_fft=n_fft,
        frame_times_ms=frame_times_ms,
        hf_power=hf_power,
        low_power=low_power,
        broadband_rms=broadband_rms,
        hf_sfm=hf_sfm,
        high_flux=high_flux,
        flux_peaks=flux_peaks,
        flux_peak_times_ms=flux_peak_times_ms,
        lag_ms=lag_ms,
    )


def pick_attack_probability(
    audio_features: TransientFeatures,
    t_ms: float,
    prev_end_ms: float | None = None,
    onset_val: float = 0.0,
) -> tuple[float, dict[str, float | bool]]:
    """Estimate probability (0..1) that the transition at `t_ms` was plucked rather than legato.

    Combines tight [-12, +18] ms HF rise, HF-to-low excess tilt, spectral flatness jump,
    relative local spectral flux, broadband RMS continuity, and inter-note silence dip.
    """
    ft = audio_features.frame_times_ms
    if ft.size == 0:
        return 0.5, {
            "hf_rise_db": 0.0,
            "hf_excess_db": 0.0,
            "sfm_jump": 0.0,
            "flux_rel": 0.0,
            "env_continuity_db": 0.0,
            "gap_dip_db": 0.0,
            "onset_val": float(onset_val),
            "strong_hf_click": False,
        }

    pre_mask = (ft >= t_ms - 45.0) & (ft < t_ms - 12.0)
    att_mask = (ft >= t_ms - 12.0) & (ft <= t_ms + 18.0)
    flux_t = t_ms + audio_features.lag_ms
    flux_att_mask = (ft >= flux_t - 12.0) & (ft <= flux_t + 18.0)
    local_mask = (ft >= flux_t - 300.0) & (ft <= flux_t + 300.0)

    if not att_mask.any():
        nearest = int(np.argmin(np.abs(ft - t_ms)))
        att_mask = np.zeros(len(ft), dtype=bool)
        att_mask[nearest] = True

    eps = 1e-12
    hf_att = float(audio_features.hf_power[att_mask].max())
    low_att = float(np.mean(audio_features.low_power[att_mask]))
    rms_att = float(audio_features.broadband_rms[att_mask].max())
    sfm_att = float(audio_features.hf_sfm[att_mask].max())

    if pre_mask.any():
        hf_pre = float(np.median(audio_features.hf_power[pre_mask]))
        low_pre = float(np.mean(audio_features.low_power[pre_mask]))
        rms_pre = float(np.mean(audio_features.broadband_rms[pre_mask]))
        sfm_pre = float(np.median(audio_features.hf_sfm[pre_mask]))
        hf_rise_db = float(10.0 * np.log10((hf_att + eps) / (hf_pre + eps)))
        ratio_att = (hf_att + eps) / (low_att + eps)
        ratio_pre = (hf_pre + eps) / (low_pre + eps)
        hf_excess_db = float(10.0 * np.log10(ratio_att / ratio_pre))
        sfm_jump = float(sfm_att - sfm_pre)
        env_continuity_db = float(20.0 * np.log10((rms_att + eps) / (rms_pre + eps)))
    else:
        hf_rise_db = 0.0
        hf_excess_db = 0.0
        sfm_jump = 0.0
        env_continuity_db = 0.0

    # Local relative flux around t_ms
    if flux_att_mask.any():
        flux_peak = float(audio_features.high_flux[flux_att_mask].max())
    else:
        flux_peak = float(audio_features.high_flux[att_mask].max())
    local_vals = audio_features.high_flux[local_mask] if local_mask.any() else audio_features.high_flux
    pos_vals = local_vals[local_vals > 0.0]
    med_flux = max(float(np.median(pos_vals)) if pos_vals.size else 0.1, 0.1)
    flux_rel = float(flux_peak / med_flux)

    # Inter-note silence / damping dip before t_ms
    gap_dip_db = 0.0
    if prev_end_ms is not None:
        g_lo = min(prev_end_ms, t_ms) - 10.0
        g_hi = t_ms - 4.0
        if g_hi > g_lo:
            gap_mask = (ft >= g_lo) & (ft <= g_hi)
            sustain_mask = (ft >= t_ms - 65.0) & (ft < min(prev_end_ms, t_ms) - 10.0)
            if not sustain_mask.any():
                sustain_mask = pre_mask
            if gap_mask.any() and sustain_mask.any():
                rms_sustain = float(np.mean(audio_features.broadband_rms[sustain_mask]))
                rms_gap_min = float(audio_features.broadband_rms[gap_mask].min())
                gap_dip_db = max(0.0, float(20.0 * np.log10((rms_sustain + eps) / (rms_gap_min + eps))))

    strong_hf_click = bool(
        (hf_rise_db >= 2.5 and sfm_jump >= 0.18 and env_continuity_db >= 0.2)
        or (hf_rise_db >= 8.0 and hf_excess_db >= 5.0 and env_continuity_db >= 0.5)
    )

    # Calibrated acoustic logit: plucks inject mechanical energy (RMS + HF + broadband click or silence dip);
    # legato transitions sustain/decay continuously without a broadband pick transient.
    z = -2.6
    z += 0.90 * max(0.0, env_continuity_db - 0.4)
    if env_continuity_db < 0.0:
        z -= 0.60 * min(1.5, -env_continuity_db)

    z += 0.25 * max(0.0, hf_rise_db - 2.0)
    z += 0.15 * max(0.0, hf_excess_db - 2.5)

    if hf_rise_db > 0.5 and env_continuity_db > 0.2:
        z += 5.5 * max(0.0, sfm_jump - 0.08)
    else:
        z += 0.8 * max(0.0, sfm_jump - 0.25)

    z += 0.45 * max(0.0, gap_dip_db - 3.5)

    acoustic_reattack = (
        env_continuity_db > 0.3
        or (hf_rise_db > 2.5 and sfm_jump > 0.12)
        or hf_rise_db > 6.0
        or gap_dip_db > 3.5
    )
    if acoustic_reattack:
        z += 0.20 * min(6.0, max(0.0, flux_rel - 2.0))
        z += 1.40 * max(0.0, float(onset_val) - 0.25)
    else:
        z += 0.35 * max(0.0, float(onset_val) - 0.30)

    p_pick = float(1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, z)))))
    cues: dict[str, float | bool] = {
        "hf_rise_db": round(hf_rise_db, 3),
        "hf_excess_db": round(hf_excess_db, 3),
        "sfm_jump": round(sfm_jump, 4),
        "flux_rel": round(flux_rel, 3),
        "env_continuity_db": round(env_continuity_db, 3),
        "gap_dip_db": round(gap_dip_db, 3),
        "onset_val": round(float(onset_val), 3),
        "strong_hf_click": strong_hf_click,
    }
    return p_pick, cues


def is_slide_transition(
    contour: np.ndarray | None,
    t_prev_end: int | float,
    t_curr_start: int | float,
    pitch_a: int,
    pitch_b: int,
) -> bool:
    """Detect pitch slides using basic-pitch's 3-bin/semitone contour.

    A hammer-on or pull-off jumps cleanly between frets in <= 2 frames; a slide glides smoothly
    through intermediate pitches over > 3 frames.
    """
    if contour is None or contour.size == 0 or contour.ndim != 2:
        return False
    step = pitch_b - pitch_a
    if abs(step) < 2:
        return False

    n_frames, n_bins = contour.shape
    lo_f = max(0, int(round(min(t_prev_end, t_curr_start))) - 4)
    hi_f = min(n_frames, int(round(max(t_prev_end, t_curr_start))) + 6)
    if hi_f - lo_f <= 3:
        return False

    lo_pitch = min(pitch_a, pitch_b)
    hi_pitch = max(pitch_a, pitch_b)
    bin_lo = max(0, int(round((lo_pitch - 1 - MIDI_OFFSET) * CONTOUR_BINS_PER_SEMITONE + CONTOUR_BIAS_BINS)))
    bin_hi = min(n_bins, int(round((hi_pitch + 1 - MIDI_OFFSET) * CONTOUR_BINS_PER_SEMITONE + CONTOUR_BIAS_BINS)) + 1)
    if bin_hi <= bin_lo:
        return False

    lo_mid = lo_pitch + 0.35
    hi_mid = hi_pitch - 0.35
    inter_pitches: list[float] = []
    for f in range(lo_f, hi_f):
        row = contour[f, bin_lo:bin_hi]
        peak_idx = int(np.argmax(row))
        if float(row[peak_idx]) < 0.25:
            continue
        abs_bin = bin_lo + peak_idx
        p_f = (abs_bin - CONTOUR_BIAS_BINS) / CONTOUR_BINS_PER_SEMITONE + MIDI_OFFSET
        if lo_mid <= p_f <= hi_mid:
            inter_pitches.append(float(p_f))

    if len(inter_pitches) <= 3:
        return False

    # Require intermediate contour frames to glide in the transition direction (not static noise)
    direction = 1.0 if step > 0 else -1.0
    deltas = [(inter_pitches[k] - inter_pitches[k - 1]) * direction for k in range(1, len(inter_pitches))]
    net_progress = (inter_pitches[-1] - inter_pitches[0]) * direction
    non_reversing = sum(1 for d in deltas if d >= -0.35) / len(deltas)
    return net_progress >= 0.6 and non_reversing >= 0.75


def valid_chain_strings(
    pitches: list[int],
    tuning: list[int],
    max_fret: int,
    max_reach: int = 5,
) -> list[int]:
    """Return string indices in `tuning` that can physically hold the entire legato chain `pitches`
    within ergonomic finger reach (`<= max_reach` frets, with open string fret 0 requiring no finger)."""
    if not pitches or not tuning:
        return []
    if any(abs(b - a) > max_reach for a, b in zip(pitches, pitches[1:])):
        return []
    valid: list[int] = []
    for idx, open_midi in enumerate(tuning):
        if any(p < open_midi or p > open_midi + max_fret for p in pitches):
            continue
        fretted = [p - open_midi for p in pitches if p > open_midi]
        if not fretted or (max(fretted) - min(fretted) <= max_reach):
            valid.append(idx)
    return valid
