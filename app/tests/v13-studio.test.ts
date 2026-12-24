import { clipFromMedia, dragStudioClip, reusableMedia, splitStudioClip, studioEdges, studioMediaList, timecode } from '@/components/v13/studio/studio-math';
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
