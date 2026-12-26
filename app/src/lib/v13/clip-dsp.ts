/** The heavy sound maths behind the Studio effects. Pure and self-contained, so it runs in `clip-dsp.worker.ts`. */
const WAV_SAMPLE_RATE = 44100; // same as export-wav.ts, whose imports would pull the app into the worker

const hann = (size: number) => Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));

/** Change pitch, keep length: WSOLA time-stretch by the pitch ratio, then resample back to the old length. */
export function shiftPitch(channels: readonly Float32Array[], semitones: number): Float32Array[] {
  const ratio = 2 ** (semitones / 12);
  const size = 2048;
  const hop = size / 2;
  const reach = 512; // ±11.6 ms: a full period of the lowest guitar string
  const window = hann(size);
  const length = channels[0].length;
  const input = channels.map((channel) => {
    const padded = new Float32Array(length + size * 4);
    padded.set(channel, size);
    return padded;
  });
  const total = input[0].length;
  const mono = input.length > 1 ? input[0].map((v, i) => v + input[1][i]) : input[0];
  const stretched = input.map(() => new Float32Array(Math.ceil(total * ratio) + size * 2));

  let previous = 0;
  for (let frame = 0; ; frame++) {
    const center = Math.round(frame * hop / ratio);
    if (center + reach + size > total) break;
    let from = center;
    if (frame) {
      // Take the slice that best continues the previous one, so waveforms line up in the cross-fade.
      const target = previous + hop;
      const score = (at: number) => {
        let dot = 0;
        let energy = 1e-9;
        for (let i = 0; i < hop; i += 4) {
          dot += mono[target + i] * mono[at + i];
          energy += mono[at + i] * mono[at + i];
        }
        return dot / Math.sqrt(energy);
      };
      let best = -Infinity;
      const scan = (low: number, high: number, step: number) => {
        for (let at = Math.max(0, low); at <= high; at += step) {
          const value = score(at);
          if (value > best) { best = value; from = at; }
        }
      };
      if (target + hop <= total) {
        scan(center - reach, center + reach, 4);
        scan(from - 3, from + 3, 1);
      }
    }
    for (let c = 0; c < input.length; c++) {
      const out = stretched[c];
      for (let i = 0; i < size; i++) out[frame * hop + i] += input[c][from + i] * window[i];
    }
    previous = from;
  }

  return stretched.map((source) => {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const at = (i + size) * ratio;
      const k = Math.floor(at);
      const x = at - k;
      const [a, b, c, d] = [source[k - 1], source[k], source[k + 1] ?? 0, source[k + 2] ?? 0];
      // 4-point cubic (Catmull-Rom)
      out[i] = b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)));
    }
    return out;
  });
}

/** In-place radix-2 FFT. */
function createFft(size: number) {
  const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
  const sin = Float32Array.from({ length: size / 2 }, (_, i) => Math.sin(2 * Math.PI * i / size));
  return (re: Float32Array, im: Float32Array) => {
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * stride];
          const s = -sin[k * stride];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * c - im[b] * s;
          const ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}

/** Reduce steady noise using a half-second sample at timeline speed. */
export function reduceNoise(channels: readonly Float32Array[], sampleOffset: number, strength = 20): Float32Array[] {
  const size = 2048;
  const hop = size / 4;
  const half = size / 2;
  const window = hann(size);
  const fft = createFft(size);
  const length = channels[0].length;
  const [left, right = left] = channels;
  const frames = Math.ceil((length + size) / hop);
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const power = new Float32Array(half + 1);
  // Left and right travel as one complex signal: one FFT per frame, and an equal gain on bins k and -k keeps them apart.
  const analyse = (start: number) => {
    for (let i = 0; i < size; i++) {
      re[i] = (left[start + i] ?? 0) * window[i];
      im[i] = (right[start + i] ?? 0) * window[i];
    }
    fft(re, im);
    let sum = 0;
    for (let k = 0; k <= half; k++) {
      const mirror = (size - k) % size;
      power[k] = re[k] ** 2 + im[k] ** 2 + re[mirror] ** 2 + im[mirror] ** 2;
      sum += power[k];
    }
    return sum;
  };

  const sampleStart = Math.round(sampleOffset * WAV_SAMPLE_RATE);
  const sampleEnd = sampleStart + Math.round(0.5 * WAV_SAMPLE_RATE);
  if (sampleStart < 0 || sampleEnd > length) throw new Error('Noise sample is outside the clip');
  const noise = new Float32Array(half + 1);
  let count = 0;
  for (let start = sampleStart; start + size <= sampleEnd; start += hop) {
    analyse(start);
    for (let k = 0; k <= half; k++) noise[k] += power[k];
    count++;
  }
  if (!count) throw new Error('Noise sample is too short');
  for (let k = 0; k <= half; k++) noise[k] /= count;
  const floor = 10 ** (-strength / 20);

  const gains = new Float32Array(half + 1).fill(1);
  const outLeft = new Float32Array(length);
  const outRight = new Float32Array(length);
  for (let frame = 0; frame < frames; frame++) {
    analyse(frame * hop - size + hop);
    for (let k = 0; k <= half; k++) {
      const wanted = power[k] > 0 ? Math.max(floor, 1 - 3 * noise[k] / power[k]) : 1;
      // Open at once for a new note, close slowly so the hiss does not twitter.
      gains[k] = Math.max(wanted, gains[k] * 0.8);
      const mirror = (size - k) % size;
      re[k] *= gains[k];
      im[k] *= gains[k];
      if (mirror !== k) {
        re[mirror] *= gains[k];
        im[mirror] *= gains[k];
      }
    }
    // Inverse FFT = forward FFT with real and imaginary parts swapped.
    fft(im, re);
    const start = frame * hop - size + hop;
    for (let i = Math.max(0, -start); i < size && start + i < length; i++) {
      const scale = window[i] / (size * 1.5); // squared Hann windows at 75% overlap add up to 1.5
      outLeft[start + i] += re[i] * scale;
      outRight[start + i] += im[i] * scale;
    }
  }
  return channels.length > 1 ? [outLeft, outRight] : [outLeft];
}
