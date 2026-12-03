/// <reference types="jest" />
import { buildTimeMap, headMsAt, msToBeat, noteAtMs, noteStartMs } from '../src/lib/time-map';
import type { Note } from '../src/lib/music';

const note = (id: number, beat: number, startMs?: number, endMs?: number): Note => ({
  id, beat, dur: 1, midi: 64, tag: null, tagUnsure: false, s: 1, unsure: false, startMs, endMs,
});

test('old notes without timestamps use tempo and remain playable', () => {
  const old = note(1, 2);
  const map = buildTimeMap([old], 120, 4);
  expect(noteStartMs(old, 120)).toBe(1000);
  expect(noteAtMs(map, 999)).toBeUndefined();
  expect(noteAtMs(map, 1000)?.id).toBe(1);
  expect(noteAtMs(map, 1500)).toBeUndefined();
});

test('repeated notes light up at their real onset and stop at their real end', () => {
  const map = buildTimeMap([note(1, 0, 100, 450), note(2, 1, 510, 900)], 120, 4);
  expect(noteAtMs(map, 509)).toBeUndefined();
  expect(noteAtMs(map, 510)?.id).toBe(2);
  expect(headMsAt(map, 509)).toBe(100);
  expect(headMsAt(map, 510)).toBe(510);
  expect(msToBeat(map, 510)).toBe(1);
});

test('a lead-in does not highlight a note before its recorded onset', () => {
  const map = buildTimeMap([note(1, 0, 2500, 2900), note(2, 1, 3100, 3500)], 120, 4);
  expect(noteAtMs(map, 0)).toBeUndefined();
  expect(noteAtMs(map, 2499)).toBeUndefined();
  expect(noteAtMs(map, 2500)?.id).toBe(1);
  expect(noteAtMs(map, 2900)).toBeUndefined();
  expect(noteAtMs(map, 3100)?.id).toBe(2);
});
