import { applySmartFingering, compositionItemsToSheet } from '../src/lib/v13/score-bridge';
import type { CompositionItem } from '../src/types/v13';

const note = (id: string, midi: number, extra: Partial<Extract<CompositionItem, { type: 'note' }>> = {}): CompositionItem =>
  ({ id, type: 'note', midi, dur: 1, ...extra });

describe('applySmartFingering protects manual work', () => {
  test('a locked note never moves, even when its saved fret is wrong', () => {
    const items = [note('a', 64, { stringIdx: 1, fret: 8, fingerLocked: true }), note('b', 67)];
    const out = applySmartFingering(items, { instrument: 'guitar', bpm: 100 });
    expect(out[0]).toBe(items[0]);
  });

  test('an edited note with a valid position keeps it', () => {
    const items = [note('a', 64, { stringIdx: 1, fret: 5, userEdited: true }), note('b', 67)];
    const out = applySmartFingering(items, { instrument: 'guitar', bpm: 100 });
    expect(out[0]).toMatchObject({ stringIdx: 1, fret: 5 });
  });

  test('pitches outside the neck stay unresolved instead of showing fret 26 or -10', () => {
    const out = applySmartFingering([note('hi', 90), note('lo', 30)], { instrument: 'guitar', bpm: 100 });
    for (const item of out) expect(item).not.toHaveProperty('fret', expect.any(Number));
    const sheet = compositionItemsToSheet([note('hi', 90), note('lo', 30)], { instrument: 'guitar', bpm: 100 });
    for (const n of sheet.notes) expect(n.fret).toBeNull();
  });
});

describe('displayed TAB of stored placements', () => {
  const sheetOf = (items: CompositionItem[]) => compositionItemsToSheet(items, { instrument: 'guitar', bpm: 100 }).notes;

  test('open E major keeps distinct fingers on the A and D strings', () => {
    const at = { startMs: 0, endMs: 500 };
    const notes = sheetOf([
      note('a', 47, { ...at, stringIdx: 4, fret: 2 }), note('d', 52, { ...at, stringIdx: 3, fret: 2 }),
      note('g', 56, { ...at, stringIdx: 2, fret: 1 }),
    ]);
    expect(notes.map(n => n.finger)).toEqual([2, 3, 1]);
  });

  test('a stored phin pull-off 7 -> 4 on one string shares one box: fingers rise with the fret', () => {
    const notes = compositionItemsToSheet([
      note('g', 67, { startMs: 0, endMs: 250, stringIdx: 1, fret: 7 }),
      note('d', 62, { startMs: 250, endMs: 500, stringIdx: 1, fret: 4, tag: 'p' }),
    ], { instrument: 'phin', bpm: 100 }).notes;
    expect(notes.map(n => [n.string, n.fret, n.finger])).toEqual([[2, 7, 4], [2, 4, 1]]);
  });

  test('two locks on one string: the later one shows unresolved, the stored data stays', () => {
    const at = { startMs: 0, endMs: 500 };
    const items = [
      note('a', 64, { ...at, stringIdx: 0, fret: 0, fingerLocked: true }),
      note('b', 65, { ...at, stringIdx: 0, fret: 1, fingerLocked: true }),
    ];
    const notes = sheetOf(items);
    expect(notes[0]).toMatchObject({ string: 1, fret: 0 });
    expect(notes[1].fret).toBeNull();
    expect(items[1]).toMatchObject({ stringIdx: 0, fret: 1, fingerLocked: true });
  });
});
