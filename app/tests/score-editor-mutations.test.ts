import { moveNoteItem, nearestPitchForPc, nudgeNoteItem } from '@/components/v13/score/score-editor-panel';
import type { CompositionItem } from '@/types/v13';

const timed = (id: string, midi: number, startMs: number, endMs: number): CompositionItem =>
  ({ id, type: 'note', midi, dur: 1, startMs, endMs });
const plain = (id: string, midi: number): CompositionItem => ({ id, type: 'note', midi, dur: 1 });

test('moving a timed note earlier swaps it and the pair trades time slots', () => {
  const items = [timed('a', 60, 0, 400), timed('b', 62, 500, 700), timed('c', 64, 800, 1000)];
  const out = moveNoteItem(items, [0, 1, 2], 1, -1);
  expect(out.map((i) => i.id)).toEqual(['b', 'a', 'c']);
  expect(out[0]).toMatchObject({ id: 'b', startMs: 0, endMs: 200 });
  expect(out[1]).toMatchObject({ id: 'a', startMs: 300, endMs: 700 });
});

test('moving later follows play order, skipping chords in the array', () => {
  const items: CompositionItem[] = [plain('a', 60), { id: 'x', type: 'chord', chord: 'C', dur: 1 }, plain('b', 62)];
  expect(moveNoteItem(items, [0, 2], 0, 1).map((i) => i.id)).toEqual(['b', 'x', 'a']);
});

test('moving past either end leaves the items untouched', () => {
  const items = [plain('a', 60), plain('b', 62)];
  expect(moveNoteItem(items, [0, 1], 0, -1)).toBe(items);
  expect(moveNoteItem(items, [0, 1], 1, 1)).toBe(items);
});

test('a syllable picks the pitch class nearest the current pitch', () => {
  expect(nearestPitchForPc(64, 0)).toBe(60); // E4 → ด below
  expect(nearestPitchForPc(69, 0)).toBe(72); // A4 → ด above
  expect(nearestPitchForPc(60, 6)).toBe(66); // tritone goes up
  expect(nearestPitchForPc(65, 5)).toBe(65);
  expect(nearestPitchForPc(37, 11)).toBe(47); // stays inside the editor range
});

test('nudge shifts a timed note and never goes before zero', () => {
  const n = timed('a', 60, 10, 210) as Extract<CompositionItem, { type: 'note' }>;
  expect(nudgeNoteItem(n, 20)).toMatchObject({ startMs: 30, endMs: 230 });
  expect(nudgeNoteItem(n, -20)).toMatchObject({ startMs: 0, endMs: 200 });
});
