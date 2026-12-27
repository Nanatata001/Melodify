import { crossfadeStudioClips, clipFromMedia, dragStudioClip, pushStudioClips, resizeStudioClip, reusableMedia, splitStudioClip, studioEdges, studioMediaList, timecode } from '@/components/v13/studio/studio-math';
import { connectClip, fadeLevel } from '@/lib/v13/audio-engine';
import type { StudioClip, StudioProject } from '@/types/v13';

const clip: StudioClip = {
  id: 'take', name: 'Lead take', startSec: 3, duration: 4, trimStart: 1, gain: 0.8,
  stretchRate: 1.25, fadeIn: true, fadeOut: true, mediaId: 'media', peaks: [0.2, 0.7, 0.3, 0.6],
  synthNotes: null,
};

test('keeps the cassette timecode stable at a minute boundary', () => {
  expect(timecode(0)).toBe('00:00.0');
  expect(timecode(59.99)).toBe('00:59.9');
  expect(timecode(60)).toBe('01:00.0');
});

test('splits a stretched clip at the timeline playhead without changing the source span', () => {
  expect(splitStudioClip(clip, 3, 'tail')).toBeNull();
  expect(splitStudioClip(clip, 7, 'tail')).toBeNull();
  const parts = splitStudioClip(clip, 5, 'tail');
  expect(parts).toMatchObject([
    { id: 'take', startSec: 3, duration: 2, trimStart: 1, peaks: [0.2, 0.7], fadeIn: true, fadeOut: false },
    { id: 'tail', startSec: 5, duration: 2, trimStart: 3.5, peaks: [0.3, 0.6], fadeIn: false, fadeOut: true },
  ]);
});

test('moves starting at zero and distinguishes edge trimming from stretching', () => {
  expect(dragStudioClip(clip, 'trim', 'move', -5)).toMatchObject({ startSec: 0, duration: 4, trimStart: 1 });
  expect(dragStudioClip(clip, 'trim', 'left', 2)).toMatchObject({
    startSec: 5, duration: 2, trimStart: 3.5, peaks: [0.3, 0.6], stretchRate: 1.25,
  });
  expect(dragStudioClip(clip, 'stretch', 'right', 1)).toMatchObject({
    startSec: 3, duration: 5, trimStart: 1, peaks: clip.peaks, stretchRate: 1,
  });
});

test('lists every clip edge once, in order, for the up/down transport keys', () => {
  const project = { layers: [
    { clips: [clip, { ...clip, id: 'b', startSec: 7, duration: 2 }] },
    { clips: [{ ...clip, id: 'c', startSec: 0.5, duration: 2.5 }] },
  ] } as unknown as StudioProject;
  expect(studioEdges(project)).toEqual([0, 0.5, 3, 7, 9]);
});

test('the Files panel lists imported files first, then files only known from clips, each once', () => {
  const project = {
    media: [{ id: 'imported', name: 'Intro.wav', uri: 'blob:a', duration: 12, peaks: [0.5] }],
    layers: [{ clips: [clip, { ...clip, id: 'again' }, { ...clip, id: 'synth', mediaId: null }] }],
  } as unknown as StudioProject;
  expect(studioMediaList(project).map((m) => m.id)).toEqual(['imported', 'media']);
  expect(clipFromMedia(studioMediaList(project)[0], -3, 'new')).toMatchObject({
    id: 'new', name: 'Intro.wav', startSec: 0, duration: 12, mediaId: 'imported', uri: 'blob:a', trimStart: 0,
  });
});

test('offers files of other projects once, newest project first, without missing or already imported ones', () => {
  const file = (id: string, uri: string | null = `blob:${id}`) => ({ id, name: id, uri, duration: 1, peaks: [] });
  const project = (id: string, updatedAt: number, media: object[]) => ({ id, updatedAt, media, layers: [] }) as unknown as StudioProject;
  const current = project('now', 9, [file('mine')]);
  const groups = reusableMedia([
    current, project('old', 1, [file('shared'), file('solo')]), project('new', 5, [file('shared'), file('mine')]),
    project('lost', 7, [file('gone', null)]),
  ], current);
  expect(groups.map(({ from, items }) => [from.id, items.map((m) => m.id)])).toEqual([['new', ['shared']], ['old', ['solo']]]);
});

test('a crossfade covers exactly the overlap and keeps the power even', () => {
  const a = { ...clip, id: 'a', startSec: 0, duration: 4, fadeIn: false, fadeOut: false };
  const b = { ...a, id: 'b', startSec: 2.5, duration: 5 };
  const inside = { ...a, id: 'inside', startSec: 0.5, duration: 1 };
  expect(crossfadeStudioClips([a, inside], 'a')).toBeNull();
  expect(crossfadeStudioClips([a, { ...b, startSec: 4 }], 'a')).toBeNull();
  for (const id of ['a', 'b']) {
    const [first, , second] = crossfadeStudioClips([a, inside, b], id)!;
    expect(first).toMatchObject({ fadeIn: false, fadeOut: true, fadeOutSec: 1.5 });
    expect(second).toMatchObject({ fadeIn: true, fadeInSec: 1.5, fadeOut: false });
    for (const at of [2.5, 3, 3.25, 3.9]) {
      expect(fadeLevel(first, at) ** 2 + fadeLevel(second, at - 2.5) ** 2).toBeCloseTo(1);
    }
  }
});

test('playback started inside a long fade follows the chosen length, forward in time', () => {
  const ramps: [number, number][] = [];
  const param = { value: 1, setValueAtTime: jest.fn(), linearRampToValueAtTime: (v: number, t: number) => ramps.push([v, t]) };
  const node = { gain: param, connect: (next: unknown) => next };
  const spec = { duration: 6, gain: 1, fadeIn: true, fadeInSec: 5, fadeOut: true, fadeOutSec: 4 };
  connectClip({ createGain: () => node } as unknown as BaseAudioContext, node as unknown as AudioNode, spec,
    node as unknown as AudioNode, { when: 10, at: 1, speed: 2 });
  expect(param.setValueAtTime).toHaveBeenCalledWith(Math.sin(0.2 * Math.PI / 2), 10);
  expect(ramps.every(([, t], i) => t > 10 && (!i || t >= ramps[i - 1][1]))).toBe(true);
  expect(ramps.at(-1)).toEqual([0, 12.5]);
});

test('a clip typed to a new length stops at the end of its file and shows the wave that sounds', () => {
  const file = { id: 'med', name: 'a', uri: 'a', duration: 10, peaks: Array.from({ length: 10 }, (_, i) => i) };
  const whole = clipFromMedia(file, 0, 'c');
  expect(resizeStudioClip(whole, 3, file)).toMatchObject({ duration: 3, peaks: [0, 1, 2] });
  expect(resizeStudioClip({ ...whole, trimStart: 4, duration: 2 }, 60, file)).toMatchObject({ duration: 6, peaks: [4, 5, 6, 7, 8, 9] });
  // Both trimmed edges come back out, with their wave, and stop where the file does.
  const cut = { ...whole, startSec: 4, trimStart: 4, duration: 2 };
  expect(dragStudioClip(cut, 'trim', 'right', 99, file)).toMatchObject({ startSec: 4, duration: 6, peaks: [4, 5, 6, 7, 8, 9] });
  expect(dragStudioClip(cut, 'trim', 'left', -3, file)).toMatchObject({ startSec: 1, trimStart: 1, duration: 5, peaks: [1, 2, 3, 4, 5] });
});

test('a clip pushed against the start keeps the order of the track', () => {
  const at = (id: string, startSec: number, duration: number) => ({ ...clip, id, startSec, duration });
  const starts = (clips: StudioClip[]) => clips.map((c) => [c.id, c.startSec]);
  expect(starts(pushStudioClips([at('a', 0, 6.5), at('b', 5.5, 3), at('c', 9, 2)], 'b'))).toEqual([['a', 0], ['b', 6.5], ['c', 9.5]]);
  expect(starts(pushStudioClips([at('a', 1, 4), at('b', 4, 5)], 'b'))).toEqual([['a', 0], ['b', 4]]);
  // Only an edge moved: the order is the one from before, however long the clip became.
  expect(starts(pushStudioClips([at('a', 0, 8), at('b', 3, 1), at('c', 4, 5)], 'a', at('a', 0, 3)))).toEqual([['a', 0], ['b', 8], ['c', 9]]);
});
