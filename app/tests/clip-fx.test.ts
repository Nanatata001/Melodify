import { reduceNoise, shiftPitch } from '@/lib/v13/clip-dsp';
import { renderFxPreview } from '@/lib/v13/clip-fx';
import { renderProjectAudio } from '@/lib/v13/export-wav';
import type { StudioClip, StudioProject } from '@/types/v13';

jest.mock('@/lib/v13/export-wav', () => ({ ...jest.requireActual('@/lib/v13/export-wav'), renderProjectAudio: jest.fn() }));

const rate = 44100;

test('shifts a 110 Hz tone up two semitones without changing length', () => {
  const input = Float32Array.from({ length: rate * 2 }, (_, i) => Math.sin(2 * Math.PI * 110 * i / rate));
  const [output] = shiftPitch([input], 2);
  const crossings: number[] = [];
  for (let i = rate / 2; i < rate * 1.5; i++) {
    if (output[i - 1] <= 0 && output[i] > 0) crossings.push(i - output[i] / (output[i] - output[i - 1]));
  }
  const frequency = (crossings.length - 1) * rate / (crossings[crossings.length - 1] - crossings[0]);
  expect(output.length).toBe(input.length);
  expect(Math.abs(1200 * Math.log2(frequency / (110 * 2 ** (2 / 12))))).toBeLessThan(2);
});

test('noise sample improves dense tones and a silent sample preserves audio', () => {
  const length = rate * 2;
  const clean = new Float32Array(length);
  const noisy = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    clean[i] = t < 0.5 ? 0 : 0.16 * (Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 660 * t));
    noisy[i] = clean[i] + 0.08 * Math.sin(2 * Math.PI * 50 * t);
  }
  const [out] = reduceNoise([noisy], 0);
  let before = 0;
  let after = 0;
  for (let i = rate; i < length; i++) {
    before += (noisy[i] - clean[i]) ** 2;
    after += (out[i] - clean[i]) ** 2;
  }
  expect(out.length).toBe(length);
  expect(after).toBeLessThan(before);
  const [unchanged] = reduceNoise([clean], 0);
  let error = 0;
  for (let i = 0; i < length; i++) error = Math.max(error, Math.abs(unchanged[i] - clean[i]));
  expect(Number.isFinite(error)).toBe(true);
  expect(error).toBeLessThan(1e-5);
  expect(unchanged.length).toBe(length);
});

test('preview renders only the part that is heard, unless the effect needs the whole clip', async () => {
  const render = jest.mocked(renderProjectAudio);
  render.mockImplementation(async (project) => {
    const data = new Float32Array(Math.ceil(project.layers[0].clips[0].duration * rate));
    return { getChannelData: () => data } as unknown as AudioBuffer;
  });
  const jobs: unknown[] = [];
  Object.assign(window, { location: { href: 'http://localhost/' } });
  globalThis.Worker = class {
    onmessage?: (event: { data: Float32Array[] }) => void;
    terminate() {}
    postMessage({ channels, ...job }: { channels: Float32Array[] }) {
      jobs.push(job);
      this.onmessage?.({ data: channels });
    }
  } as unknown as typeof Worker;
  URL.createObjectURL = jest.fn(() => 'blob:preview');
  URL.revokeObjectURL = jest.fn();
  const clip = { id: 'c', uri: 'a.wav', startSec: 5, trimStart: 1, duration: 20, stretchRate: 2, gain: 0.5, fadeIn: true } as StudioClip;
  const project = { layers: [{ id: 'other', clips: [] }, { id: 'l', volume: 0.7, muted: true, clips: [clip] }] } as unknown as StudioProject;
  const heard = () => render.mock.calls.map(([p]) => p.layers[0].clips[0]);

  // Playhead near the end: the 8 s window moves back and still holds the 0.5 s noise sample.
  await renderFxPreview(project, clip, 19.5, 'denoise', 0, 19.5);
  expect(heard()[0]).toMatchObject({ uri: 'a.wav', trimStart: 25, duration: 8 });
  expect(jobs).toEqual([{ fx: 'denoise', sampleOffset: 7.5, strength: 20 }]);
  expect(heard()[1]).toMatchObject({ uri: 'blob:preview', startSec: 0, trimStart: 0, stretchRate: 1, duration: 8, gain: 0.5, fadeIn: false });
  expect(render.mock.calls[1][0].layers[0]).toMatchObject({ id: 'l', volume: 0.7, muted: false });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');

  render.mockClear();
  await renderFxPreview(project, clip, 3, 'reverse');
  expect(heard()[0]).toMatchObject({ trimStart: 1, duration: 20 });
  expect(heard()[1]).toMatchObject({ trimStart: 3, duration: 8 });
});
