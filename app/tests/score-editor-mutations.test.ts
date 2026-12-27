import { renderHook } from '@testing-library/react-native';
import { insertNoteAfter, insertNoteAt, withNoteLength, withTempo, type NoteItem } from '@/components/v13/score/editor-items';
import { moveNoteItem, nearestPitchForPc, nudgeNoteItem, useNoteMutations } from '@/components/v13/score/score-editor-panel';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import { createStarterProject, createV13Project, getActiveV13Project, getV13State } from '@/state/v13-store';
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

test('a note added without a time still trades places with a timed one', async () => {
  createV13Project({ ...createStarterProject(), id: 'mixed', bpm: 120, compositionItems: [timed('a', 60, 0, 500), timed('b', 62, 500, 1000), plain('c', 64)] });
  const project = getActiveV13Project()!;
  const { result } = await renderHook(() => useNoteMutations(project, 2, compositionItemsToSheet(project.compositionItems, project)));
  result.current.move(-1);
  expect(getActiveV13Project()!.compositionItems.map((item) => [item.id, 'startMs' in item && item.startMs])).toEqual([['a', 0], ['c', 500], ['b', 1000]]);
});

test('audio kept next to written notes does not hold them to their times', () => {
  const project = { ...createStarterProject(), bpm: 120, sourceAudioUri: 'blob:a', lastJobId: null, compositionItems: [timed('a', 60, 0, 500), timed('b', 62, 500, 1000)] };
  expect(withTempo(project, 60).compositionItems[1]).toMatchObject({ startMs: 1000, endMs: 2000 });
});

test('a note put into a recording leaves the others at their times', () => {
  const at = (items: CompositionItem[]) => items.map((item) => 'startMs' in item && [item.id, item.startMs, item.endMs]);
  const items = [timed('a', 60, 0, 400), timed('b', 62, 1000, 1500), timed('c', 64, 1500, 2000)];
  expect(at(insertNoteAfter(items, 120, 0, 'new', true))).toEqual([['a', 0, 400], ['new', 400, 900], ['b', 1000, 1500], ['c', 1500, 2000]]);
  expect(at(insertNoteAfter(items, 120, 1, 'new', true))).toEqual([['a', 0, 400], ['b', 1000, 1250], ['new', 1250, 1500], ['c', 1500, 2000]]);
  expect(at(insertNoteAfter(items, 120, 1, 'new'))).toEqual([['a', 0, 400], ['b', 1000, 1500], ['new', 1500, 2000], ['c', 2000, 2500]]);
});

test('notes struck together have no places to trade', () => {
  const items = [timed('a', 60, 0, 500), timed('b', 64, 0, 500), timed('c', 62, 500, 1000)];
  expect(moveNoteItem(items, [0, 1, 2], 0, 1)).toBe(items);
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

// 120 BPM: a beat (four 16th-note slots) is 500 ms.
const times = (items: CompositionItem[]) => items.map((i) => (i.type === 'chord' ? [i.id] : [i.id, i.startMs, i.endMs]));
const added = (dur: number) => ({ id: 'new', type: 'note', midi: 67, dur }) as NoteItem;

test('a note placed on the staff joins the strum there and moves nothing else', () => {
  const items: CompositionItem[] = [timed('a', 60, 0, 480), timed('b', 64, 12, 470), { id: 'x', type: 'chord', chord: 'C', dur: 1 }, plain('c', 62)];
  expect(times(insertNoteAt(items, 120, added(1), 0))).toEqual([['a', 0, 480], ['b', 12, 470], ['x'], ['new', 0, 480], ['c', 480, 980]]);
});

test('a note placed in a gap keeps its beat, replaces a rest and stops at the next note', () => {
  const items: CompositionItem[] = [plain('a', 60), { id: 'r', type: 'rest', dur: 2 }, plain('b', 62)];
  expect(times(insertNoteAt(items, 120, added(1), 4))).toEqual([['a', 0, 500], ['new', 500, 1000], ['b', 1500, 2000]]);
  const offBeat = insertNoteAt([plain('a', 60), plain('b', 62)], 120, added(2), 2);
  expect(times(offBeat)).toEqual([['a', 0, 500], ['new', 250, 500], ['b', 500, 1000]]);
  expect(offBeat[1].dur).toBe(0.5);
  expect(times(insertNoteAt([], 120, added(1), 8))).toEqual([['new', 1000, 1500]]);
});

test('a new tempo keeps written notes on their beats but not notes that go with a recording', () => {
  const written = { ...createStarterProject(), bpm: 120, compositionItems: [timed('a', 60, 0, 500), timed('b', 62, 500, 1000), plain('c', 64)] };
  expect(times(withTempo(written, 60).compositionItems)).toEqual([['a', 0, 1000], ['b', 1000, 2000], ['c', undefined, undefined]]);
  expect(withTempo({ ...written, lastJobId: 7 }, 60).compositionItems).toBe(written.compositionItems);
});

test('duration edits change the end of a timed note without moving its onset', async () => {
  const project = createV13Project({ bpm: 120, compositionItems: [timed('a', 60, 125, 625)] });
  const sheet = compositionItemsToSheet(project.compositionItems, project);
  const { result } = await renderHook(() => useNoteMutations(project, 0, sheet));
  result.current.mutate({ dur: 4 });
  const edited = getActiveV13Project()!;
  expect(compositionItemsToSheet(edited.compositionItems, edited).notes[0]).toMatchObject({ start_ms: 125, end_ms: 2125 });
});

test('a new length moves what follows a written note once per strum, and nothing in a recorded song', () => {
  const written = { ...createStarterProject(), bpm: 120, compositionItems: [
    timed('a', 60, 0, 500), timed('b', 64, 0, 500), timed('c', 62, 500, 1000), plain('d', 64)] };
  const longer = withNoteLength(written, 0, 2);
  expect(times(longer)).toEqual([['a', 0, 1000], ['b', 0, 500], ['c', 1000, 1500], ['d', undefined, undefined]]);
  expect(times(withNoteLength({ ...written, compositionItems: longer }, 1, 2))).toEqual([['a', 0, 1000], ['b', 0, 1000], ['c', 1000, 1500], ['d', undefined, undefined]]);
  expect(times(withNoteLength(written, 2, 0.5))).toEqual([['a', 0, 500], ['b', 0, 500], ['c', 500, 750], ['d', undefined, undefined]]);
  expect(times(withNoteLength({ ...written, lastJobId: 7 }, 0, 2)).slice(0, 3)).toEqual([['a', 0, 1000], ['b', 0, 500], ['c', 500, 1000]]);
});

test('a pitch the locked string cannot play releases the lock; a string that cannot play the pitch changes nothing', async () => {
  // C4 is fret 3 of the phin's second string (A3): below string 1, and C#4 falls between two frets.
  const project = createV13Project({ bpm: 120, instrument: 'phin', tuning: 'Am',
    compositionItems: [{ id: 'a', type: 'note', midi: 60, dur: 1, stringIdx: 1, fret: 3, fingerLocked: true }] });
  const sheet = compositionItemsToSheet(project.compositionItems, project);
  const { result } = await renderHook(() => useNoteMutations(project, 0, sheet));
  const steps = getV13State().undoStack.length;
  result.current.mutate({ stringIdx: 0 });
  result.current.mutate({ midi: 61 });
  expect(getActiveV13Project()!.compositionItems[0]).toMatchObject({ midi: 61, stringIdx: undefined, fret: undefined, fingerLocked: undefined });
  expect(getV13State().undoStack).toHaveLength(steps + 1);
});
