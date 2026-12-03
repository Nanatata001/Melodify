/** Experimental portable format shared with worker/melodify/legato_model.py. */
import { fft, nextPow2 } from "./dsp";
export const LEGATO_FEATURES = ["pitch_delta", "pitch_distance", "ioi_s", "previous_duration_s", "previous_amp", "current_amp", "amp_delta", "rms_before", "rms_after", "rms_ratio_db", "hfc_ratio_db", "spectral_flux", "onset_strength", "decay_slope_db", "peak_ratio", "zero_crossing_change"] as const;
type Tree = { left: number[]; right: number[]; feature: number[]; threshold: number[]; value: number[] };
export type LegatoModel = { version: number; features: string[]; base: number; learning_rate: number; trees: Tree[] };

/** Fail closed on malformed/untrusted JSON, including branches not reached by a probe. */
export function validateLegatoModel(input: unknown): input is LegatoModel {
  try {
    const m = input as LegatoModel;
    const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
    if (!m || m.version !== 1 || !Array.isArray(m.features) || m.features.length !== LEGATO_FEATURES.length ||
        !m.features.every((x, i) => x === LEGATO_FEATURES[i]) || !num(m.base) || !num(m.learning_rate) ||
        !Array.isArray(m.trees) || m.trees.length > 100) return false;
    for (const t of m.trees) {
      if (!t || !Array.isArray(t.left)) return false;
      const n = t.left.length;
      if (n < 1 || n > 1023 || ![t.right, t.feature, t.threshold, t.value].every((a) => Array.isArray(a) && a.length === n)) return false;
      const seen = new Set<number>(), stack = [0];
      while (stack.length) {
        const i = stack.pop()!;
        if (!Number.isInteger(i) || i < 0 || i >= n || seen.has(i) || !num(t.threshold[i]) || !num(t.value[i])) return false;
        seen.add(i);
        if (t.left[i] === -1 && t.right[i] === -1) continue;
        if (!Number.isInteger(t.feature[i]) || t.feature[i] < 0 || t.feature[i] >= LEGATO_FEATURES.length) return false;
        stack.push(t.left[i], t.right[i]);
      }
      if (seen.size !== n) return false;
    }
    return true;
  } catch { return false; }
}

export function predictLegato(model: LegatoModel, values: number[]): number {
  if (values.length !== LEGATO_FEATURES.length || !values.every(Number.isFinite)) throw new Error("invalid legato features");
  let score = model.base;
  for (const t of model.trees) {
    let node = 0;
    for (let i = 0; ; i++) {
      if (i >= t.left.length) throw new Error("invalid legato tree");
      if (t.left[node] === -1) break;
      node = values[t.feature[node]] <= t.threshold[node] ? t.left[node] : t.right[node];
    }
    score += model.learning_rate * t.value[node];
  }
  return 1 / (1 + Math.exp(-Math.max(-700, Math.min(700, score))));
}

/** Exact-length DFT via Bluestein convolution; worker uses numpy rfft without zero-padding. */
function rfftMagnitude(input: Float64Array): Float64Array {
  const n = input.length, size = nextPow2(2 * n - 1);
  const ar = new Float64Array(size), ai = new Float64Array(size), br = new Float64Array(size), bi = new Float64Array(size);
  for (let i = 0; i < n; i++) {
    const angle = Math.PI * (i * i % (2 * n)) / n, c = Math.cos(angle), s = Math.sin(angle);
    ar[i] = input[i] * c; ai[i] = -input[i] * s;
    br[i] = c; bi[i] = s;
    if (i) { br[size - i] = c; bi[size - i] = s; }
  }
  fft(ar, ai); fft(br, bi);
  for (let i = 0; i < size; i++) {
    const re = ar[i] * br[i] - ai[i] * bi[i], im = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = re; ai[i] = -im;
  }
  fft(ar, ai);
  return Float64Array.from({ length: Math.floor(n / 2) + 1 }, (_, k) => Math.hypot(ar[k], ai[k]) / size);
}

/** Identical 30 ms windows and 16 ordered values to worker features(). */
export function legatoFeatures(y: Float32Array, sr: number, onset: number, prevPitch: number, pitch: number,
  ioi: number, prevDuration: number, prevAmp: number, amp: number, audioChecked = false): number[] {
  if (!(sr > 0) || (!audioChecked && !y.every(Number.isFinite))) throw new Error("invalid audio");
  const n = Math.max(8, Math.round(sr * .03)), center = Math.round(onset * sr);
  const window = (start: number) => Float64Array.from({ length: n }, (_, i) => y[start + i] ?? 0);
  const pre = window(center - n), post = window(center), earlier = window(center - 2 * n);
  const rms = (a: Float64Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / n);
  const [rp, rq] = [rms(pre), rms(post)], eps = 1e-10;
  let preTotal = 0, postTotal = 0, positiveFlux = 0, preBand = 0, postBand = 0;
  const preWindow = new Float64Array(n), postWindow = new Float64Array(n);
  for (let i = 0; i < n; i++) { const h = .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1)); preWindow[i] = pre[i] * h; postWindow[i] = post[i] * h; }
  const preSpectrum = rfftMagnitude(preWindow), postSpectrum = rfftMagnitude(postWindow);
  for (let k = 0; k < preSpectrum.length; k++) {
    const a = preSpectrum[k], b = postSpectrum[k], hz = k * sr / n;
    preTotal += a; postTotal += b; positiveFlux += Math.max(b - a, 0);
    if (hz >= 2000 && hz <= 8000) { preBand += a * a; postBand += b * b; }
  }
  const crossing = (a: Float64Array) => { let z = 0; for (let i = 1; i < n; i++) if ((a[i] < 0) !== (a[i - 1] < 0)) z++; return z / (n - 1); };
  const peak = (a: Float64Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  const delta = pitch - prevPitch;
  return [delta, Math.abs(delta), ioi, prevDuration, prevAmp, amp, amp - prevAmp, rp, rq,
    20 * Math.log10((rq + eps) / (rp + eps)), 10 * Math.log10((postBand + eps) / (preBand + eps)),
    positiveFlux / (preTotal + postTotal + eps), 0, 20 * Math.log10((rp + eps) / (rms(earlier) + eps)),
    peak(post) / (peak(pre) + eps), crossing(post) - crossing(pre)];
}
