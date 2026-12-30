import { encodeWav, exportProjectToWav, measureIntegratedLufs, WAV_SAMPLE_RATE } from '@/lib/v13/export-wav';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import { createStarterProject } from '@/state/v13-store';
import type { StudioClip } from '@/types/v13';

const stereoSine = Float32Array.from({ length: WAV_SAMPLE_RATE * 3 },
  (_, i) => 0.1 * Math.sin(2 * Math.PI * 997 * i / WAV_SAMPLE_RATE));

test('measures a reference 997 Hz sine and gates quiet blocks', () => {
  expect(measureIntegratedLufs([stereoSine, stereoSine])).toBeCloseTo(-20, 1);
  const quietTail = Float32Array.from({ length: stereoSine.length * 3 },
    (_, i) => stereoSine[i % stereoSine.length] * (i < stereoSine.length ? 1 : 0.01));
  expect(measureIntegratedLufs([quietTail, quietTail])).toBeCloseTo(-20, 0);
  expect(measureIntegratedLufs([new Float32Array(WAV_SAMPLE_RATE)])).toBe(-Infinity);
});

test('encodes interleaved stereo PCM with gain and a -1 dBFS ceiling', () => {
  const right = stereoSine.slice();
  right[0] = 0.95;
  const raw = new DataView(encodeWav([stereoSine, right], 'none').buffer);
  const limited = new DataView(encodeWav([stereoSine, right], 'minus14').buffer);
  const normalized = new DataView(encodeWav([stereoSine, stereoSine], 'minus14').buffer);
  expect(raw.getUint32(0)).toBe(0x52494646);
  expect(raw.getUint32(8)).toBe(0x57415645);
  expect(raw.getUint16(20, true)).toBe(1);
  expect(raw.getUint16(22, true)).toBe(2);
  expect(raw.getUint32(24, true)).toBe(WAV_SAMPLE_RATE);
  expect(raw.getUint16(34, true)).toBe(16);
  expect(raw.getUint32(40, true)).toBe(stereoSine.length * 4);
  expect(raw.getInt16(44, true)).toBe(0);
  expect(raw.getInt16(46, true) / 32767).toBeCloseTo(0.95, 4);
  expect(limited.getInt16(46, true) / 32767).toBeCloseTo(10 ** (-1 / 20), 4);
  const channel = Float32Array.from(stereoSine, (_, i) => normalized.getInt16(44 + i * 4, true) / 32768);
  expect(measureIntegratedLufs([channel, channel])).toBeCloseTo(-14, 1);
});

test('writes every sample exactly as DataView does', () => {
  const left = Float32Array.from([0, 1, -1, 0.5, -0.5, 1e-5, -1e-5, 0.99999, 1.2, -1.2, 0.3333, -0.7071]);
  const right = left.slice().reverse();
  const encoded = encodeWav([left, right], 'none');
  const expected = new DataView(new ArrayBuffer(left.length * 4));
  const peak = 1.2000000476837158; // Float32 of 1.2
  const gain = 1 / peak;
  [left, right].forEach((channel, c) => channel.forEach((value, i) => {
    const sample = value * gain;
    expected.setInt16(i * 4 + c * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }));
  expect(Array.from(encoded.slice(44))).toEqual(Array.from(new Uint8Array(expected.buffer)));
});

test('a written song renders its chords with its notes', async () => {
  const param = () => ({ value: 0, setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn(), exponentialRampToValueAtTime: jest.fn() });
  const heard: [hz: number, at: number][] = [];
  const node = (extra: object) => ({ connect: (next: unknown) => next, ...extra });
  const oscillator = () => {
    const frequency = param();
    return node({ frequency, stop: jest.fn(), start: (at: number) => heard.push([Math.round(frequency.setValueAtTime.mock.calls[0][0]), at]) });
  };
  const offline = jest.fn(() => ({
    createOscillator: oscillator, createBiquadFilter: () => node({ frequency: param(), Q: param() }), createGain: () => node({ gain: param() }),
    startRendering: async () => ({ getChannelData: () => new Float32Array(2) }),
  }));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
  Object.defineProperty(globalThis, 'OfflineAudioContext', { value: offline, configurable: true });
  try {
    const project = { ...createStarterProject(), layers: [], sourceAudioUri: null };
    const sheet = compositionItemsToSheet([
      { id: 'n', type: 'note', midi: 69, dur: 1 }, { id: 'am', type: 'chord', chord: 'Am', dur: 2 },
    ], { bpm: 120 });
    await exportProjectToWav(project, sheet, 'none');
  } finally {
    if (original) Object.defineProperty(globalThis, 'OfflineAudioContext', original);
    else Reflect.deleteProperty(globalThis, 'OfflineAudioContext');
  }
  expect(heard).toEqual([[440, 0], [220, 0.5], [262, 0.5], [330, 0.5]]);
  expect(offline).toHaveBeenLastCalledWith(2, Math.ceil(1.52 * WAV_SAMPLE_RATE), WAV_SAMPLE_RATE);
});

test('schedules just the audible solo layer with clip gain, trim, stretch and timeline start', async () => {
  const start = jest.fn();
  const gain = { gain: { value: 0 }, connect: jest.fn() };
  const source = { buffer: undefined, playbackRate: { value: 0 }, start, connect: jest.fn(() => gain) };
  const getChannelData = jest.fn(() => new Float32Array(2));
  const offline = jest.fn(function () {
    return {
      decodeAudioData: async () => ({ duration: 10 }),
      createBufferSource: () => source,
      createGain: () => gain,
      startRendering: async () => ({ getChannelData }),
    };
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
  Object.defineProperty(globalThis, 'OfflineAudioContext', { value: offline, configurable: true });
  const fetchAudio = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(0),
  } as Response);
  const project = createStarterProject();
  const [layer] = project.layers;
  const clip: StudioClip = {
    id: '1', name: 'Clip', startSec: 2, duration: 3, trimStart: 1, stretchRate: 1.5, gain: 0.5,
    fadeIn: false, fadeOut: false, mediaId: null, peaks: [], synthNotes: null,
    uri: 'https://example.test/lead.wav',
  };
  project.layers = [
    { ...layer, solo: true, volume: 0.4, clips: [clip] },
    { ...layer, id: 'muted', solo: true, muted: true, clips: [{ ...clip, uri: 'https://example.test/muted.wav' }] },
    { ...layer, id: 'backing', clips: [{ ...clip, uri: 'https://example.test/backing.wav' }] },
  ];
  try {
    await exportProjectToWav(project, { bpm: null, notes: [], chords: [] }, 'none');
    expect(fetchAudio.mock.calls.map(([uri]) => uri)).toEqual([clip.uri]);
    expect(offline).toHaveBeenLastCalledWith(2, WAV_SAMPLE_RATE * 5, WAV_SAMPLE_RATE);
    expect(source.playbackRate.value).toBe(1.5);
    expect(gain.gain.value).toBeCloseTo(0.2);
    expect(start).toHaveBeenCalledWith(2, 1, 4.5);
  } finally {
    fetchAudio.mockRestore();
    if (original) Object.defineProperty(globalThis, 'OfflineAudioContext', original);
    else Reflect.deleteProperty(globalThis, 'OfflineAudioContext');
  }
});
