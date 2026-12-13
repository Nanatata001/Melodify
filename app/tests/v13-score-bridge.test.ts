/// <reference types="jest" />
/**
 * Melody Studio v1.3 Score Bridge — parity port of `web/src/v13/score-bridge.test.ts`.
 *
 * The bridge is pure TypeScript (no DOM, no Expo), so these tests run in the
 * plain jest-expo environment with the app's own `@/lib/music` tuning tables.
 * The Em tuning case comes from the Studio's 3rd tuning (E4–B3–E3) which only
 * the bridge owns, plus the Home screen depends on the chord/rest round-trip.
 */
import {
  buildThai8RoomGrid,
  compositionItemsToSheet,
  doMidiForKey,
  mod12,
  noteToThai,
  resolveTuning,
  sheetToCompositionItems,
  syncProjectSheet,
  THAI_ROOMS_PER_ROW,
  THAI_SUBBEATS_PER_ROOM,
  type BridgeMappedNote,
} from '../src/lib/v13/score-bridge';
import type { CompositionItem, StudioProject } from '../src/types/v13';

type NoteItem = Extract<CompositionItem, { type: 'note' }>;

const note = (id: string, midi: number, extra: Partial<NoteItem> = {}): CompositionItem => ({
  id,
  type: 'note',
  midi,
  dur: 1,
  ...extra,
});

const rest = (id: string, dur = 1): CompositionItem => ({ id, type: 'rest', dur });

const projectWith = (compositionItems: CompositionItem[], bpm = 120): StudioProject => ({
  id: 'p1',
  title: 'test',
  composer: '',
  lyrics: '',
  bpm,
  musicalKey: 'phin_pentatonic',
  instrument: 'phin',
  refVideo: null,
  updatedAt: 0,
  layers: [],
  compositionItems,
});

const notesOf = (items: CompositionItem[]) =>
  items.filter((i): i is NoteItem => i.type === 'note');

describe('mod12 / noteToThai', () => {
  test('wraps semitone arithmetic into 0–11', () => {
    expect(mod12(-1)).toBe(11);
    expect(mod12(12)).toBe(0);
    expect(mod12(70)).toBe(10);
  });

  test('renders Thai solfège with octave marks relative to ด', () => {
    expect(noteToThai(60)).toBe('ด');
    expect(noteToThai(62)).toBe('ร');
    expect(noteToThai(67)).toBe('ซ');
    expect(noteToThai(72)).toBe("ด'");
    expect(noteToThai(48)).toBe('ด,');
    // doMidi moves the whole scale with the key.
    expect(noteToThai(62, 62)).toBe('ด');
  });

  test('maps every Studio key to its ด pitch', () => {
    expect(doMidiForKey('phin_pentatonic')).toBe(69);
    expect(doMidiForKey('C_major')).toBe(60);
    expect(doMidiForKey('D_minor')).toBe(62);
    expect(doMidiForKey(undefined)).toBeUndefined();
  });
});

describe('compositionItemsToSheet', () => {
  test('builds a renderable timed sheet with 1-based strings, frets, Thai syllables and bars', () => {
    const items: CompositionItem[] = [
      note('a', 60, { stringIdx: 0, fret: 0, tag: null }),
      note('b', 62, { stringIdx: 1, fret: 2, tag: 'h' }),
      note('c', 64, { dur: 2, stringIdx: 2, fret: 4, tag: null }),
    ];

    const sheet = compositionItemsToSheet(items, { bpm: 120 });

    expect(sheet.bpm).toBe(120);
    expect(sheet.lines).toBeNull();
    expect(sheet.notes).toHaveLength(3);
    sheet.notes.forEach((n, i) => {
      const item = items[i] as NoteItem;
      expect(n.index).toBe(i);
      expect(n.midi).toBe(item.midi);
      expect(n.string).toBe((item.stringIdx ?? 0) + 1);
      expect(n.fret).toBe(item.fret);
      expect(typeof n.syllable).toBe('string');
      expect((n as BridgeMappedNote).thai.length).toBeGreaterThan(0);
      expect((n as BridgeMappedNote).unsure).toBe(false);
    });

    // ด = C4 by default (BPM 120 -> one beat = 500 ms).
    expect(sheet.notes.map((n) => n.syllable)).toEqual(['ด', 'ร', 'ม']);
    expect(sheet.notes.map((n) => n.text)).toEqual(['ด', 'ร(h)', 'ม']);
    expect(sheet.notes.map((n) => n.start_ms)).toEqual([0, 500, 1000]);

    expect(sheet.bars).not.toBeNull();
    const cells = (sheet.bars ?? []).flatMap((bar) => bar.cells);
    expect(cells).toHaveLength(4);
    expect(cells[0]).toMatchObject({ startMs: 0, notes: [0] });
    expect(cells[1]).toMatchObject({ startMs: 500, notes: [1] });
    expect(cells[2]).toMatchObject({ startMs: 1000, notes: [2] });
    expect(cells[3].notes).toEqual([]);
  });

  test('falls back to Free-Time lines when bpm is 0', () => {
    const sheet = compositionItemsToSheet([note('a', 60), note('b', 62)], { bpm: 0 });
    expect(sheet.bpm).toBeNull();
    expect(sheet.bars).toBeNull();
    expect(sheet.lines).toEqual([[0, 1]]);
  });

  test('floats chord items above the next note without a phantom rest', () => {
    const items: CompositionItem[] = [
      { id: 'c', type: 'chord', chord: 'Am', dur: 2 },
      note('a', 60, { dur: 1 }),
    ];
    const sheet = compositionItemsToSheet(items, { bpm: 120 });
    expect(sheet.notes).toHaveLength(1);
    // The chord never advances the cursor, so the note stays on beat 1.
    expect(sheet.notes[0].start_ms).toBe(0);
    expect(sheet.chords).toHaveLength(1);
    expect(sheet.chords[0]).toMatchObject({ chord: 'Am', dur: 2, startMs: 0 });
  });

  test('honours the musical key when choosing ด (doMidi)', () => {
    const items: CompositionItem[] = [note('a', 62, { dur: 1 })];
    const cMajor = compositionItemsToSheet(items, { bpm: 120, musicalKey: 'C_major' });
    const dMinor = compositionItemsToSheet(items, { bpm: 120, musicalKey: 'D_minor' });
    // D4 is ร relative to C, but ด relative to D minor.
    expect(cMajor.notes[0].syllable).toBe('ร');
    expect(dMinor.notes[0].syllable).toBe('ด');
    expect(dMinor.doMidi).toBe(62);
  });

  test('renders the Em tuning as E4–B3–E3 instead of Gm', () => {
    const sheet = compositionItemsToSheet([note('a', 59, { dur: 1 })], {
      bpm: 120,
      instrument: 'phin',
      tuning: 'Em',
    });
    expect(resolveTuning('phin', 'Em').open).toEqual({ 1: 64, 2: 59, 3: 52 });
    expect(sheet.tuning).toBe('Em');
    // B3 is the open 2nd string in Em (it was fretted 2 in Gm).
    expect(sheet.notes[0].string).toBe(2);
    expect(sheet.notes[0].fret).toBe(0);
  });

  test('keeps the Am / Gm aliases on the shared phin tunings', () => {
    expect(resolveTuning('phin', 'Am').open).toEqual(resolveTuning('phin', 'yai').open);
    expect(resolveTuning('phin', 'Gm').open).toEqual(resolveTuning('phin', 'noi').open);
    expect(resolveTuning('guitar', undefined).id).toBe('standard');
  });
});

describe('sheetToCompositionItems', () => {
  test('preserves midi, 0-based stringIdx, fret and tag, and restores rests', () => {
    const items: CompositionItem[] = [
      note('a', 64, { stringIdx: 0, fret: 0, tag: 'h' }),
      rest('r', 1),
      note('b', 67, { stringIdx: 1, fret: 3, tag: null }),
    ];

    const sheet = compositionItemsToSheet(items, { bpm: 120 });
    const back = sheetToCompositionItems(sheet);
    const notes = notesOf(back);
    const rests = back.filter((i): i is Extract<CompositionItem, { type: 'rest' }> => i.type === 'rest');

    expect(notes.map((n) => n.midi)).toEqual([64, 67]);
    expect(notes.map((n) => n.stringIdx)).toEqual([0, 1]);
    expect(notes.map((n) => n.fret)).toEqual([0, 3]);
    expect(notes.map((n) => n.tag)).toEqual(['h', null]);
    expect(notes.map((n) => [n.startMs, n.endMs])).toEqual([
      [0, 500],
      [1000, 1500],
    ]);

    expect(rests).toHaveLength(1);
    expect(rests[0]).toMatchObject({ dur: 1, startMs: 500, endMs: 1000 });
  });

  test('uses dur 1 for every note on a Free-Time sheet', () => {
    const sheet = compositionItemsToSheet([note('a', 60, { startMs: 0, endMs: 900 })], { bpm: 0 });
    const [item] = sheetToCompositionItems(sheet);
    expect(item).toMatchObject({ type: 'note', midi: 60, dur: 1 });
  });

  test('restores chords ahead of notes at the same instant', () => {
    const items: CompositionItem[] = [
      { id: 'c', type: 'chord', chord: 'C', dur: 4 },
      note('a', 60, { dur: 1 }),
    ];
    const back = sheetToCompositionItems(compositionItemsToSheet(items, { bpm: 120 }));
    expect(back[0]).toMatchObject({ type: 'chord', chord: 'C', dur: 4 });
    expect(back[1]).toMatchObject({ type: 'note', midi: 60 });
  });
});

describe('round-trip compositionItems -> Sheet -> compositionItems', () => {
  test('keeps the pitch sequence and legato techniques', () => {
    const tags: (null | 'h' | 'p' | '~')[] = [null, 'h', 'p', '~'];
    const items: CompositionItem[] = [60, 62, 64, 65].map((midi, i) =>
      note(`n${i}`, midi, { dur: 1, stringIdx: 0, fret: i, tag: tags[i] ?? null }),
    );

    const sheet = compositionItemsToSheet(items, { bpm: 100 });
    const notes = notesOf(sheetToCompositionItems(sheet));

    expect(notes.map((n) => n.midi)).toEqual([60, 62, 64, 65]);
    expect(notes.map((n) => n.tag)).toEqual([null, 'h', 'p', '~']);
    expect(notes.map((n) => n.dur)).toEqual([1, 1, 1, 1]);
    expect(notes.map((n) => n.stringIdx)).toEqual([0, 0, 0, 0]);
    expect(notes.map((n) => n.fret)).toEqual([0, 1, 2, 3]);
  });
});

describe('syncProjectSheet', () => {
  test('rebuilds a missing sheet and reuses a matching cached one', () => {
    const project = projectWith([note('a', 60), note('b', 62)], 120);
    const built = syncProjectSheet(project);
    expect(built.notes.map((n) => n.midi)).toEqual([60, 62]);
    expect(built.bpm).toBe(120);

    const cached = syncProjectSheet(project, built);
    expect(cached).toBe(built);
  });

  test('rebuilds when the cached sheet is stale', () => {
    const project = projectWith([note('a', 60)], 120);
    const stale = compositionItemsToSheet([note('x', 72)], { bpm: 120 });
    const rebuilt = syncProjectSheet(project, stale);
    expect(rebuilt).not.toBe(stale);
    expect(rebuilt.notes.map((n) => n.midi)).toEqual([60]);
  });
});

describe('buildThai8RoomGrid', () => {
  test('pads a short timed sheet into one full row of 8 rooms', () => {
    const sheet = compositionItemsToSheet(
      [note('a', 60, { dur: 1 }), note('b', 62, { dur: 1, startMs: 500, endMs: 1000 })],
      { bpm: 120 },
    );
    const grid = buildThai8RoomGrid(sheet);

    expect(grid).toHaveLength(1);
    expect(grid[0]).toHaveLength(THAI_ROOMS_PER_ROW);
    grid[0].forEach((room) => expect(room.tokens).toHaveLength(THAI_SUBBEATS_PER_ROOM));

    // One room per beat: the on-beat notes land in the right-most subbeat.
    expect(grid[0][0].tokens[3]).toMatchObject({ text: 'ด', noteIndex: 0 });
    expect(grid[0][1].tokens[3]).toMatchObject({ text: 'ร', noteIndex: 1 });
    expect(grid[0][2].tokens.map((t) => t.text)).toEqual(['.', '.', '.', '.']);
  });

  test('buckets four notes of one beat across the four subbeats', () => {
    const items: CompositionItem[] = [60, 62, 64, 65].map((midi, i) =>
      note(`n${i}`, midi, { dur: 0.25, startMs: i * 125, endMs: (i + 1) * 125 }),
    );
    const grid = buildThai8RoomGrid(compositionItemsToSheet(items, { bpm: 120 }));
    const firstRoom = grid[0][0];
    expect(firstRoom.tokens.map((t) => t.text)).toEqual(['ด', 'ร', 'ม', 'ฟ']);
    expect(firstRoom.tokens.map((t) => t.noteIndex)).toEqual([0, 1, 2, 3]);
  });

  test('packs Free-Time notes into 4-subbeat rooms with dots', () => {
    const sheet = compositionItemsToSheet([note('a', 60, { dur: 1 }), note('b', 62, { dur: 1 })], {
      bpm: 0,
    });
    const grid = buildThai8RoomGrid(sheet);
    expect(grid).toHaveLength(1);
    // Two half-beat notes -> two dots followed by the syllable per beat.
    expect(grid[0][0].tokens.map((t) => t.text)).toEqual(['.', 'ด', '.', 'ร']);
    expect(grid[0][0].tokens[1].noteIndex).toBe(0);
    expect(grid[0][0].tokens[3].noteIndex).toBe(1);
  });

  test('marks the octave with นิคหิต and พินทุ', () => {
    const high = buildThai8RoomGrid(
      compositionItemsToSheet([note('a', 72, { dur: 1, startMs: 0, endMs: 500 })], { bpm: 120 }),
    );
    expect(high[0][0].tokens[3].text).toBe('ด\u0E4D');

    const low = buildThai8RoomGrid(
      compositionItemsToSheet([note('a', 48, { dur: 1, startMs: 0, endMs: 500 })], { bpm: 120 }),
    );
    expect(low[0][0].tokens[3].text).toBe('ด\u0E3A');
  });
});
