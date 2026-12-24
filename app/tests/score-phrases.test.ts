import { phraseAt, phraseGuide, phraseNotes, splitPhrases } from '@/components/v13/score/phrases';
import { buildScoreItems } from '@/components/v13/score/score-model';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import type { CompositionItem } from '@/types/v13';

type Note = Extract<CompositionItem, { type: 'note' }>;
/** 120 bpm: one beat = 500 ms */
const song = (durs: number[], patch: (i: number) => Partial<Note> = () => ({})) => {
  const items: CompositionItem[] = durs.map((dur, i) => ({ id: `n${i}`, type: 'note', midi: 69 + (i % 3) * 2, dur, ...patch(i) }));
  return phraseNotes(buildScoreItems(items, compositionItemsToSheet(items, { bpm: 120, instrument: 'phin' })));
};
const starts = (notes: ReturnType<typeof song>, cuts?: string[]) => splitPhrases(notes, 120, cuts).map((p) => p.from);

test('cuts after long notes and covers every note once', () => {
  const notes = song([0.5, 0.5, 0.5, 0.5, 0.5, 2, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 2, 0.5, 0.5, 0.5, 0.5]);
  expect(starts(notes)).toEqual([0, 6, 13]);
  const phrases = splitPhrases(notes, 120);
  expect(phrases[2].to).toBe(17);
  expect(phrases[0].endSec).toBe(phrases[1].startSec);
});

test('an even run is still cut into playable lengths, and never inside a strum', () => {
  const even = splitPhrases(song(Array(64).fill(0.5)), 120);
  expect(even.every((p) => p.to - p.from >= 4 && p.to - p.from <= 16)).toBe(true);
  // pairs struck together: phrases may only start on even notes
  const pairs = song(Array(40).fill(0.5), (i) => ({ startMs: (i >> 1) * 250, endMs: (i >> 1) * 250 + 250 }));
  expect(starts(pairs).every((i) => i % 2 === 0)).toBe(true);
  expect(starts(pairs).length).toBeGreaterThan(1);
});

test('a loop does not run through a long interlude', () => {
  const notes = song(Array(10).fill(0.5), (i) => ({ startMs: i * 250 + (i > 4 ? 20000 : 0), endMs: i * 250 + 250 + (i > 4 ? 20000 : 0) }));
  const [first] = splitPhrases(notes, 120);
  expect(first).toMatchObject({ to: 5, endSec: 1.75 });
});

test('the user cuts win, one phrase stays one, and cuts of a replaced song are ignored', () => {
  const notes = song(Array(20).fill(0.5));
  expect(starts(notes, ['n3', 'n7'])).toEqual([0, 3, 7]);
  expect(starts(notes, [])).toEqual([0]);
  expect(starts(notes, ['gone'])).toEqual(starts(notes));
  expect(splitPhrases([], 120)).toEqual([]);
});

test('phraseAt finds the phrase under the playhead', () => {
  const phrases = splitPhrases(song(Array(12).fill(0.5)), 120, ['n4', 'n8']);
  expect([0, 0.99, 1, 1.5, 2, 99].map((sec) => phraseAt(phrases, sec))).toEqual([0, 0, 1, 1, 2, 2]);
});

test('the guide reports only what the notes say', () => {
  const frets = [0, 3, 4, 10, 0];
  const notes = song(Array(5).fill(0.5), (i) => ({
    midi: 64 + frets[i], stringIdx: 0, fret: frets[i], fingerLocked: true,
    ...(i === 1 ? { tag: 'h' as const } : {}), ...(i === 2 ? { unsure: 'pitch' as const } : {}),
  }));
  const placed = notes.map((n, i) => ({ ...n, note: n.note && { ...n.note, string: 1, fret: frets[i] } }));
  expect(phraseGuide(placed)).toEqual({
    frets: [3, 10], strings: [1], shift: [4, 10], motion: 'arch', techniques: [['hammerOn', 1]], unplaced: 0, unsure: 1,
  });
});
