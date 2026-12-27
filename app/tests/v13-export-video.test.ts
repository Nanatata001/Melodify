import { laneSpeed, scoreAudioProject, setWebmLength, videoFormat, videoRange } from '@/lib/v13/export-video';
import { createStarterProject } from '@/state/v13-store';
import type { StudioClip } from '@/types/v13';

const loop = { loopOn: true, loopA: 4, loopB: 90 };

test('the chosen length never runs past the song', () => {
  expect(videoRange('30', 200, loop)).toEqual({ from: 0, to: 30 });
  expect(videoRange('60', 12, loop)).toEqual({ from: 0, to: 12 });
  expect(videoRange('loop', 60, loop)).toEqual({ from: 4, to: 60 });
  expect(videoRange('loop', 60, { ...loop, loopOn: false })).toEqual({ from: 0, to: 60 });
  expect(videoRange('all', 200, loop)).toEqual({ from: 0, to: 200 });
});

test('the video plays what the Score screen plays: the recording from its trimmed start, wherever Studio put the clip', () => {
  const clip = {
    id: 'c', name: 'c', startSec: 5, duration: 3, trimStart: 1, stretchRate: 2, gain: 0.5, silenced: true, uri: 'blob:a',
  } as StudioClip;
  const base = createStarterProject();
  const project = { ...base, sourceAudioUri: 'blob:a', layers: [{ ...base.layers[0], muted: true, clips: [clip] }] };
  const same = scoreAudioProject(project, 'separated');
  expect(same.layers[0]).toMatchObject({ muted: false, clips: [{ startSec: 0, trimStart: 1, duration: 6, stretchRate: 1, gain: 1, silenced: false }] });
  expect(same.sourceAudioUri).toBeNull();
  expect(scoreAudioProject({ ...project, separatedAudioUri: 'https://x.test/s.wav' }, 'separated')).toMatchObject({ sourceAudioUri: 'https://x.test/s.wav', layers: [] });
  expect(scoreAudioProject(project, 'synth')).toMatchObject({ sourceAudioUri: null, layers: [] });
});

test('fast songs scroll faster, within limits, and strums do not count as fast', () => {
  const every = (ms: number) => Array.from({ length: 20 }, (_, i) => ({ startMs: i * ms }));
  expect(laneSpeed(every(200))).toBeGreaterThan(laneSpeed(every(300)));
  expect(laneSpeed(every(40))).toBe(560);
  expect(laneSpeed(every(2000))).toBe(220);
  expect(laneSpeed([{ startMs: 0 }, { startMs: 5 }])).toBe(220);
});

test('a Firefox recording gets its length, any other file stays as it is', () => {
  const header = [0x15, 0x49, 0xa9, 0x66, 0xc9, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0, 0x4d, 0x80];
  const bytes = Uint8Array.from(header);
  setWebmLength(bytes, 30100);
  expect(new DataView(bytes.buffer).getFloat64(15)).toBe(30100);
  expect([...bytes.slice(0, 15), ...bytes.slice(23)]).toEqual([...header.slice(0, 15), ...header.slice(23)]);
  const other = Uint8Array.from([0x44, 0x89, 0x84, 1, 2, 3, 4]);
  setWebmLength(other, 30100);
  expect([...other]).toEqual([0x44, 0x89, 0x84, 1, 2, 3, 4]);
});

test('reports no video support where the browser APIs are missing', () => {
  expect(videoFormat()).toBeNull();
});
