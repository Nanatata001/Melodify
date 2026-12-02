/**
 * The two librosa features the pipeline uses, ported from librosa 0.11:
 *  - fluxOnsets: high-band spectral-flux onsets (pipeline.flux_onsets)
 *  - beatTempo: librosa.beat.beat_track's tempo (pipeline.estimate_bpm)
 */
import { fft, hann, nextPow2, stftMag, type Mat } from "./dsp";

/** onset_strength_multi on a (frames x bins) dB matrix: mean/median of positive differences, centred. */
function onsetEnvelope(db: Mat, nFft: number, hop: number, agg: "mean" | "median"): Float64Array {
  const T = db.rows;
  const F = db.cols;
  const env = new Float64Array(T);
  const pad = 1 + Math.floor(nFft / (2 * hop));
  const tmp = new Float64Array(F);
  for (let t = 0; t + 1 < T; t++) {
    const out = t + pad;
    if (out >= T) break;
    for (let f = 0; f < F; f++) tmp[f] = Math.max(0, db.data[(t + 1) * F + f] - db.data[t * F + f]);
    if (agg === "mean") {
      let s = 0;
      for (let f = 0; f < F; f++) s += tmp[f];
      env[out] = s / F;
    } else {
      const s = Array.from(tmp).sort((a, b) => a - b);
      env[out] = F % 2 ? s[(F - 1) / 2] : (s[F / 2 - 1] + s[F / 2]) / 2;
    }
  }
  return env;
}

/** dB with librosa's top_db=80 clamp. `power` true for power_to_db, false for amplitude_to_db. */
function toDb(m: Mat, power: boolean): Mat {
  const out = { data: new Float32Array(m.data.length), rows: m.rows, cols: m.cols };
  let max = -Infinity;
  for (let i = 0; i < m.data.length; i++) {
    const p = power ? m.data[i] : m.data[i] * m.data[i];
    const v = 10 * Math.log10(Math.max(1e-10, p));
    out.data[i] = v;
    if (v > max) max = v;
  }
  for (let i = 0; i < out.data.length; i++) out.data[i] = Math.max(out.data[i], max - 80);
  return out;
}

/** librosa.util.peak_pick (the sequential numba version). */
export function peakPick(x: Float64Array, preMax: number, postMax: number, preAvg: number, postAvg: number, delta: number, wait: number): number[] {
  const n = x.length;
  const peaks: number[] = [];
  const maxOf = (a: number, b: number) => {
    let m = -Infinity;
    for (let i = a; i < b; i++) m = Math.max(m, x[i]);
    return m;
  };
  const meanOf = (a: number, b: number) => {
    let s = 0;
    for (let i = a; i < b; i++) s += x[i];
    return s / (b - a);
  };
  if (!n) return peaks;
  let i = 1;
  if (x[0] >= maxOf(0, Math.min(postMax, n)) && x[0] >= meanOf(0, Math.min(postAvg, n)) + delta) {
    peaks.push(0);
    i = wait + 1;
  }
  while (i < n) {
    if (x[i] !== maxOf(Math.max(0, i - preMax), Math.min(i + postMax, n))) {
      i++;
      continue;
    }
    if (!(x[i] >= meanOf(Math.max(0, i - preAvg), Math.min(i + postAvg, n)) + delta)) {
      i++;
      continue;
    }
    peaks.push(i);
    i += wait + 1;
  }
  return peaks;
}

/** Onset frames (hop 256 at sr) from high-band spectral flux; see pipeline.flux_onsets. */
export function fluxOnsets(y: Float32Array, sr: number, fmin: number, delta: number, wait: number): number[] {
  return fluxOnsetsWithEnv(y, sr, fmin, delta, wait).peaks;
}

/** fluxOnsets plus the (unnormalised) envelope it peak-picked, for onset refinement. */
export function fluxOnsetsWithEnv(y: Float32Array, sr: number, fmin: number, delta: number, wait: number): { peaks: number[]; env: Float64Array } {
  const nFft = 1024;
  const hop = 256;
  const S = stftMag(y, nFft, hop, 1);
  const k0 = Math.ceil((fmin * nFft) / sr - 1e-9);
  const cols = S.cols - k0;
  const hi: Mat = { data: new Float32Array(S.rows * cols), rows: S.rows, cols };
  for (let t = 0; t < S.rows; t++) hi.data.set(S.data.subarray(t * S.cols + k0, (t + 1) * S.cols), t * cols);
  const env = onsetEnvelope(toDb(hi, false), 2048, hop, "mean");
  let min = Infinity;
  let max = -Infinity;
  for (const v of env) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  if (!(max > min) || !Number.isFinite(max)) return { peaks: [], env };
  const norm = env.map((v) => (v - min) / (max - min + 1.1754943508222875e-38));
  const f = (s: number) => Math.floor((s * sr) / hop);
  return { peaks: peakPick(norm, Math.ceil(f(0.03)), 1, Math.ceil(f(0.1)), Math.ceil(f(0.1)) + 1, delta, wait), env };
}

// ---------------------------------------------------------------- tempo

const hzToMel = (f: number) => (f >= 1000 ? 15 + Math.log(f / 1000) / (Math.log(6.4) / 27) : f / (200 / 3));
const melToHz = (m: number) => (m >= 15 ? 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)) : (200 / 3) * m);

/** librosa.filters.mel(htk=False, norm="slaney"), fmin 0, fmax sr/2. Rows = mel bands. */
function melBasis(sr: number, nFft: number, nMels: number): Float64Array[] {
  const bins = (nFft >> 1) + 1;
  const fft = Array.from({ length: bins }, (_, k) => (k * sr) / 2 / (bins - 1));
  const mMax = hzToMel(sr / 2);
  const melF = Array.from({ length: nMels + 2 }, (_, i) => melToHz((mMax * i) / (nMels + 1)));
  const out: Float64Array[] = [];
  for (let i = 0; i < nMels; i++) {
    const w = new Float64Array(bins);
    const enorm = 2 / (melF[i + 2] - melF[i]);
    for (let k = 0; k < bins; k++) {
      const lower = (fft[k] - melF[i]) / (melF[i + 1] - melF[i]);
      const upper = (melF[i + 2] - fft[k]) / (melF[i + 2] - melF[i + 1]);
      w[k] = Math.max(0, Math.min(lower, upper)) * enorm;
    }
    out.push(w);
  }
  return out;
}

/** Static tempo like librosa.beat.beat_track(y, sr, hop_length): BPM, or 0 when there are no onsets. */
export function beatTempo(y: Float32Array, sr: number, hop: number): number {
  const nFft = 2048;
  const P = stftMag(y, nFft, hop, 2);
  const nMels = 128;
  const basis = melBasis(sr, nFft, nMels);
  const mel: Mat = { data: new Float32Array(P.rows * nMels), rows: P.rows, cols: nMels };
  // each triangle is non-zero on a short range of bins; only sum there
  const span = basis.map((w) => {
    const a = w.findIndex((v) => v !== 0);
    let b = w.length;
    while (b > 0 && w[b - 1] === 0) b--;
    return a < 0 ? [0, 0] : [a, b];
  });
  for (let t = 0; t < P.rows; t++) {
    const row = t * P.cols;
    for (let m = 0; m < nMels; m++) {
      const w = basis[m];
      const [a, b] = span[m];
      let s = 0;
      for (let k = a; k < b; k++) s += w[k] * P.data[row + k];
      mel.data[t * nMels + m] = s;
    }
  }
  const env = onsetEnvelope(toDb(mel, true), nFft, hop, "median");
  if (!env.some((v) => v !== 0)) return 0;

  // tempogram: hann-windowed local autocorrelation, centred with linear_ramp padding, max-normalized
  const win = Math.floor((8 * sr) / hop);
  const n = env.length;
  const half = Math.floor(win / 2);
  const padded = new Float64Array(n + 2 * half);
  for (let i = 0; i < half; i++) {
    padded[i] = (env[0] * i) / half; // linspace(0, edge, half, endpoint=False)
    padded[n + 2 * half - 1 - i] = (env[n - 1] * i) / half;
  }
  padded.set(env, half);
  const w = hann(win);
  const N = nextPow2(2 * win - 1);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const acc = new Float64Array(win);
  for (let t = 0; t < n; t++) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < win; i++) re[i] = padded[t + i] * w[i];
    fft(re, im);
    for (let i = 0; i < N; i++) {
      re[i] = re[i] * re[i] + im[i] * im[i];
      im[i] = 0;
    }
    fft(re, im); // power spectrum is real and even, so a forward FFT gives N x the autocorrelation
    let mx = 0;
    for (let l = 0; l < win; l++) mx = Math.max(mx, Math.abs(re[l]));
    const scale = mx > 1e-300 ? 1 / mx : 1;
    for (let l = 0; l < win; l++) acc[l] += re[l] * scale;
  }
  let best = -Infinity;
  let bestBpm = 0;
  for (let l = 1; l < win; l++) {
    const bpm = (60 * sr) / (hop * l);
    if (bpm >= 320) continue;
    const score = Math.log1p(1e6 * (acc[l] / n)) - 0.5 * (Math.log2(bpm) - Math.log2(120)) ** 2;
    if (score > best) {
      best = score;
      bestBpm = bpm;
    }
  }
  return bestBpm;
}
