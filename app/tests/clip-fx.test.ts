import { reduceNoise, shiftPitch } from '@/lib/v13/clip-fx';

const rate = 44100;

test('shifts a 110 Hz tone up two semitones without changing length', async () => {
  const input = Float32Array.from({ length: rate * 2 }, (_, i) => Math.sin(2 * Math.PI * 110 * i / rate));
  const [output] = await shiftPitch([input], 2);
  const crossings: number[] = [];
  for (let i = rate / 2; i < rate * 1.5; i++) {
    if (output[i - 1] <= 0 && output[i] > 0) crossings.push(i - output[i] / (output[i] - output[i - 1]));
  }
  const frequency = (crossings.length - 1) * rate / (crossings[crossings.length - 1] - crossings[0]);
  expect(output.length).toBe(input.length);
  expect(Math.abs(1200 * Math.log2(frequency / (110 * 2 ** (2 / 12))))).toBeLessThan(2);
});

test('noise sample improves dense tones and a silent sample preserves audio', async () => {
  const length = rate * 2;
  const clean = new Float32Array(length);
  const noisy = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    clean[i] = t < 0.5 ? 0 : 0.16 * (Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 660 * t));
    noisy[i] = clean[i] + 0.08 * Math.sin(2 * Math.PI * 50 * t);
  }
  const [out] = await reduceNoise([noisy], 0);
  let before = 0;
  let after = 0;
  for (let i = rate; i < length; i++) {
    before += (noisy[i] - clean[i]) ** 2;
    after += (out[i] - clean[i]) ** 2;
  }
  expect(out.length).toBe(length);
  expect(after).toBeLessThan(before);
  const [unchanged] = await reduceNoise([clean], 0);
  let error = 0;
  for (let i = 0; i < length; i++) error = Math.max(error, Math.abs(unchanged[i] - clean[i]));
  expect(Number.isFinite(error)).toBe(true);
  expect(error).toBeLessThan(1e-5);
  expect(unchanged.length).toBe(length);
});
