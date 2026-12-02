/**
 * Small DSP kit for on-device transcription: FFT, STFT magnitude and a windowed-sinc resampler.
 * Mirrors what the Python worker gets from numpy/librosa/soxr closely enough that the eval
 * harness scores both the same (see worker/melodify/systems/web.py).
 */

/** Row-major matrix: data[r * cols + c]. Rows are time frames. */
export interface Mat {
  data: Float32Array;
  rows: number;
  cols: number;
}

export const mat = (rows: number, cols: number): Mat => ({ data: new Float32Array(rows * cols), rows, cols });

/** In-place radix-2 complex FFT. n = re.length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/** Periodic Hann window (scipy get_window("hann", n, fftbins=True)). */
export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/**
 * |STFT| like librosa.stft(center=True, pad_mode="constant", window="hann").
 * Returns frames x (nFft/2 + 1), raised to `power` (1 = magnitude, 2 = power).
 */
export function stftMag(y: Float32Array, nFft: number, hop: number, power = 1): Mat {
  const pad = nFft >> 1;
  const frames = 1 + Math.floor((y.length + 2 * pad - nFft) / hop);
  const bins = (nFft >> 1) + 1;
  const out = mat(frames, bins);
  const w = hann(nFft);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  for (let f = 0; f < frames; f++) {
    const s0 = f * hop - pad;
    for (let i = 0; i < nFft; i++) {
      const s = s0 + i;
      re[i] = s >= 0 && s < y.length ? y[s] * w[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    const row = f * bins;
    for (let k = 0; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      out.data[row + k] = power === 2 ? p : power === 1 ? Math.sqrt(p) : p ** (power / 2);
    }
  }
  return out;
}

/** Zeroth-order modified Bessel function (for the Kaiser window). */
function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 40; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

/**
 * Band-limited resampling by `ratio` = outRate / inRate (windowed sinc, Kaiser beta 8.6,
 * 48 zero crossings: close to soxr "HQ" for our purpose). Output length ceil(n * ratio),
 * like librosa.resample.
 */
export function resample(y: Float32Array, ratio: number): Float32Array {
  if (Math.abs(ratio - 1) < 1e-12) return y.slice();
  const outLen = Math.ceil(y.length * ratio);
  const out = new Float32Array(outLen);
  const cutoff = Math.min(1, ratio) * 0.97; // fraction of the input Nyquist, small guard band
  const zc = 48;
  const halfW = zc / cutoff; // filter half-width in input samples
  const beta = 8.6;
  const i0b = bessel0(beta);
  // Tabulate the kernel for speed: TABLE points per input sample.
  const TABLE = 512;
  const tlen = Math.ceil(halfW * TABLE) + 2;
  const kern = new Float64Array(tlen);
  for (let i = 0; i < tlen; i++) {
    const t = i / TABLE;
    const r = t / halfW;
    if (r >= 1) break;
    const x = Math.PI * cutoff * t;
    const sinc = t === 0 ? 1 : Math.sin(x) / x;
    kern[i] = cutoff * sinc * (bessel0(beta * Math.sqrt(1 - r * r)) / i0b);
  }
  for (let o = 0; o < outLen; o++) {
    const c = o / ratio; // position in input samples
    const lo = Math.max(0, Math.ceil(c - halfW));
    const hi = Math.min(y.length - 1, Math.floor(c + halfW));
    let acc = 0;
    for (let i = lo; i <= hi; i++) {
      const p = Math.abs(i - c) * TABLE;
      const k = p | 0;
      if (k + 1 >= tlen) continue;
      const fr = p - k;
      acc += y[i] * (kern[k] + (kern[k + 1] - kern[k]) * fr);
    }
    out[o] = acc;
  }
  return out;
}
