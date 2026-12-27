/// <reference types="jest" />
/**
 * Melody Studio v1.3 Score Bridge — parity port of `web/src/v13/score-bridge.test.ts`.
 *
 * The Em tuning case comes from the Studio's 3rd tuning (E4–B3–E3) which only
 * the bridge owns, plus the Home screen depends on the chord/rest round-trip.
 */
import { act, render } from '@testing-library/react-native';
import { createElement } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';

import { buildScoreItems, buildTextTab } from '../src/components/v13/score/score-model';
import { CassetteDeck } from '../src/components/v13/studio/cassette-deck';
import {
  buildThai8RoomGrid,
  chordNotes,
  chordPitches,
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
import {
  applySmartFingering,
} from '../src/lib/v13/score-bridge';
import {
  boxRange,
  fingerFor,
  maxSameStringJump,
  solveFingering,
  type FingeringInput,
  type FingeringPosition,
} from '../src/lib/v13/fingering';
import { semitonesForFret } from '../src/lib/music';
import { patchV13Transport, resetV13Store } from '../src/state/v13-store';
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
    expect(doMidiForKey('phin_pentatonic')).toBe(60);
    expect(doMidiForKey('C_major')).toBe(60);
    expect(doMidiForKey('D_minor')).toBe(62);
    expect(doMidiForKey(undefined)).toBeUndefined();
  });
});

describe('compositionItemsToSheet', () => {
  test('builds a renderable timed sheet with 1-based strings, frets, Thai syllables and bars', () => {
    const items: CompositionItem[] = [
      // Positions are real on phin lai yai (E4-A3-E3), whose frets follow the scale.
      note('a', 60, { stringIdx: 1, fret: 3, tag: null }),
      note('b', 62, { stringIdx: 1, fret: 4, tag: 'h' }),
      note('c', 64, { dur: 2, stringIdx: 0, fret: 0, tag: null }),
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

  test('chords written one after another follow each other in time and get bars of their own', () => {
    const chord = (id: string, name: string, dur: number): CompositionItem => ({ id, type: 'chord', chord: name, dur });
    const items = [chord('1', 'Am', 2), chord('2', 'C', 2), note('a', 60, { dur: 4 }), chord('3', 'G', 4), chord('4', 'F', 4)];
    const sheet = compositionItemsToSheet(items, { bpm: 120 });
    expect(sheet.chords.map(({ chord: name, startMs }) => [name, startMs])).toEqual([['Am', 0], ['C', 1000], ['G', 2000], ['F', 4000]]);
    expect(sheet.notes[0].start_ms).toBe(0);
    expect(sheet.bars).toHaveLength(3);
    expect(chordNotes(sheet).slice(0, 4)).toEqual([
      { midi: 57, start_ms: 0, end_ms: 1000 }, { midi: 60, start_ms: 0, end_ms: 1000 }, { midi: 64, start_ms: 0, end_ms: 1000 },
      { midi: 48, start_ms: 1000, end_ms: 2000 },
    ]);
    expect(chordPitches('Bb')).toEqual([58, 62, 65]);
    expect(chordPitches('Cmaj7')).toEqual([48, 52, 55]); // "maj" is not minor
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
      note('b', 67, { stringIdx: 1, fret: 7, tag: null }),
    ];

    const sheet = compositionItemsToSheet(items, { bpm: 120 });
    const back = sheetToCompositionItems(sheet);
    const notes = notesOf(back);
    const rests = back.filter((i): i is Extract<CompositionItem, { type: 'rest' }> => i.type === 'rest');

    expect(notes.map((n) => n.midi)).toEqual([64, 67]);
    expect(notes.map((n) => n.stringIdx)).toEqual([0, 1]);
    expect(notes.map((n) => n.fret)).toEqual([0, 7]);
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
      note(`n${i}`, midi, { dur: 1, stringIdx: 1, fret: [3, 4, 5, 6][i], tag: tags[i] ?? null }),
    );

    const sheet = compositionItemsToSheet(items, { bpm: 100 });
    const notes = notesOf(sheetToCompositionItems(sheet));

    expect(notes.map((n) => n.midi)).toEqual([60, 62, 64, 65]);
    expect(notes.map((n) => n.tag)).toEqual([null, 'h', 'p', '~']);
    expect(notes.map((n) => n.dur)).toEqual([1, 1, 1, 1]);
    expect(notes.map((n) => n.stringIdx)).toEqual([1, 1, 1, 1]);
    expect(notes.map((n) => n.fret)).toEqual([3, 4, 5, 6]);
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
    expect(grid[0][2].tokens.map((t) => t.text)).toEqual(['-', '-', '-', '-']);
  });

  test('a note a few ms early stays in the room of its beat', () => {
    // 112 BPM: beats 2 and 3 start at 1071.4 and 1607.1 ms, stored as whole ms; a recording is less exact still.
    const items = [0, 536, 1071, 1607, 2100].map((startMs, i) => note(`n${i}`, 60, { startMs, endMs: startMs + 400 }));
    const [row] = buildThai8RoomGrid(compositionItemsToSheet(items, { bpm: 112 }));
    expect(row.map((room) => room.tokens.find((token) => token.noteIndex !== null)?.noteIndex)).toEqual([0, 1, 2, 3, 4, undefined, undefined, undefined]);
  });

  const cells = (items: CompositionItem[]) =>
    buildThai8RoomGrid(compositionItemsToSheet(items, { bpm: 120 }))[0].map((room) => room.tokens.map((t) => t.text).join(''));

  test('a room closes on its beat: the note on the beat is its last cell, the ones after it open the next room', () => {
    // 120 BPM: a 16th note is 125 ms.
    const sixteenths = [60, 62, 64, 65].map((midi, i) => note(`n${i}`, midi, { dur: 0.25, startMs: i * 125, endMs: (i + 1) * 125 }));
    expect(cells(sixteenths).slice(0, 3)).toEqual(['---ด', 'รมฟ-', '----']);
    // An eighth on the "and" of beat 1, then beat 2: spacing follows time, not how many notes the beat has.
    expect(cells([note('a', 60, { dur: 0.5 }), note('b', 62, { dur: 0.5 }), note('c', 64)]).slice(0, 2)).toEqual(['---ด', '-ร-ม']);
  });

  test('notes plucked together share one cell: two with a slash, a fuller chord as its top note', () => {
    const strum = (...pitches: number[]) => pitches.map((midi, i) => note(`s${i}`, midi, { startMs: i * 5, endMs: 500 }));
    expect(cells(strum(64, 57))[0]).toBe('---ล\u0E3A/ม');
    expect(cells(strum(48, 64, 55, 60))[0]).toBe('---ม');
    expect(buildThai8RoomGrid(compositionItemsToSheet(strum(48, 64, 55), { bpm: 120 }))[0][0].tokens[3]).toMatchObject({ noteIndex: 1, notes: [0, 1, 2] });
    // Too quick for the grid but one after the other: no slash.
    expect(cells([note('a', 60, { startMs: 0, endMs: 50 }), note('b', 62, { startMs: 55, endMs: 120 })])[0]).toBe('---ดร');
  });

  test('packs Free-Time notes into 4-subbeat rooms with dots', () => {
    const sheet = compositionItemsToSheet([note('a', 60, { dur: 1 }), note('b', 62, { dur: 1 })], {
      bpm: 0,
    });
    const grid = buildThai8RoomGrid(sheet);
    expect(grid).toHaveLength(1);
    // Two half-beat notes -> two dots followed by the syllable per beat.
    expect(grid[0][0].tokens.map((t) => t.text)).toEqual(['-', 'ด', '-', 'ร']);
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

/* -------------------------------------------------------------------------- */
/* Smart Fingering: ergonomic pentatonic / Molam box solver                    */
/* -------------------------------------------------------------------------- */

const PHIN_AM = { 1: 64, 2: 57, 3: 52 }; // E4 A3 E3 (ลายใหญ่)
const PHIN_GM = { 1: 62, 2: 55, 3: 50 }; // D4 G3 D3 (ลายเล็ก)
const PHIN_EM = { 1: 64, 2: 59, 3: 52 }; // E4 B3 E3
const GUITAR_STD = { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40 };

/** The user-reported phrase: TAB `8 → 6 → 11 → 8 → 8` written on string 2. */
const reportedPhrase = (open: Record<number, number>): FingeringInput[] =>
  [8, 6, 11, 8, 8].map((fret) => ({ midi: open[2] + fret }));

const frettedSpan = (pos: (FingeringPosition | null)[]) => {
  const frets = pos.filter((p): p is FingeringPosition => !!p && p.fret > 0).map((p) => p.fret);
  return frets.length ? Math.max(...frets) - Math.min(...frets) : 0;
};

const pitchOf = (open: Record<number, number>, p: FingeringPosition | null) => (p ? open[p.string] + p.fret : null);

describe('solveFingering (Smart Fingering)', () => {
  test('guitar: 8 → 6 → 11 → 8 → 8 stays in the 5–8 pentatonic box by crossing to string 1', () => {
    const notes = reportedPhrase(GUITAR_STD);
    const pos = solveFingering(notes, { open: GUITAR_STD, maxFret: 19 });

    expect(pos.map((p) => pitchOf(GUITAR_STD, p))).toEqual(notes.map((n) => n.midi));
    expect(pos.map((p) => p && [p.string, p.fret])).toEqual([
      [2, 8],
      [2, 6],
      [1, 6],
      [2, 8],
      [2, 8],
    ]);
    // One hand position for the whole phrase, inside Box 1 (frets 5–8).
    expect(new Set(pos.map((p) => p?.box)).size).toBe(1);
    expect(pos[0]?.box).toBe(5);
    expect(frettedSpan(pos)).toBeLessThanOrEqual(3);
    expect(maxSameStringJump(notes, pos)).toBeLessThanOrEqual(4);
  });

  test('phin Am: the same phrase never stretches 5 frets on one string', () => {
    const notes = reportedPhrase(PHIN_AM);
    const pos = solveFingering(notes, { open: PHIN_AM, maxFret: 17 });

    expect(pos.map((p) => pitchOf(PHIN_AM, p))).toEqual(notes.map((n) => n.midi));
    expect(maxSameStringJump(notes, pos)).toBeLessThanOrEqual(4);
    // Whole phrase fits one left-hand position (4-fret box, at most a one-fret stretch).
    expect(frettedSpan(pos)).toBeLessThanOrEqual(4);
    expect(new Set(pos.map((p) => p?.box)).size).toBe(1);
    // The high note crosses to the melody string 1 instead of fret 11 on string 2.
    expect(pos[2]).toMatchObject({ string: 1, fret: 4 });
    // Melody strings only (string 3 is the drone).
    pos.forEach((p) => expect([1, 2]).toContain(p?.string));
  });

  test.each([
    ['Gm (D4 G3 D3)', PHIN_GM],
    ['Em (E4 B3 E3)', PHIN_EM],
  ])('phin %s: the phrase stays playable in one box', (_label, open) => {
    const notes = reportedPhrase(open);
    const pos = solveFingering(notes, { open, maxFret: 17 });
    expect(pos.map((p) => pitchOf(open, p))).toEqual(notes.map((n) => n.midi));
    expect(maxSameStringJump(notes, pos)).toBeLessThanOrEqual(4);
    expect(frettedSpan(pos)).toBeLessThanOrEqual(4);
  });

  test('Am pentatonic run in Box 1 (5–8) crosses strings without shifting the hand', () => {
    // A4 C5 D5 E5 G5 A5 on guitar: the textbook Box 1 shape across strings 3 → 1.
    const notes = [57, 60, 62, 64, 67, 69].map((midi) => ({ midi }));
    const pos = solveFingering(notes, { open: GUITAR_STD, maxFret: 19, preference: 'mid' });
    expect(pos.map((p) => pitchOf(GUITAR_STD, p))).toEqual(notes.map((n) => n.midi));
    pos.forEach((p) => {
      const [lo, hi] = boxRange(5);
      if (p && p.fret > 0) {
        expect(p.fret).toBeGreaterThanOrEqual(lo - 1);
        expect(p.fret).toBeLessThanOrEqual(hi + 1);
      }
    });
    expect(maxSameStringJump(notes, pos)).toBeLessThanOrEqual(3);
  });

  test('phin open position rewards open strings as anchors', () => {
    // E4 (open string 1), A3 (open string 2), C4, D4.
    const notes = [64, 57, 60, 62].map((midi) => ({ midi }));
    const pos = solveFingering(notes, { open: PHIN_AM, maxFret: 17, preference: 'open' });
    expect(pos.map((p) => p && [p.string, p.fret])).toEqual([
      [1, 0],
      [2, 0],
      [2, 3],
      [2, 5],
    ]);
    expect(pos[0]).toMatchObject({ string: 1, fret: 0, finger: 0 });
    expect(pos[1]).toMatchObject({ string: 2, fret: 0, finger: 0 });
    expect(pos.every((p) => p && p.box === 0)).toBe(true);
  });

  test('hammer-on / pull-off and slides keep the same string even across a long jump', () => {
    const notes: FingeringInput[] = [
      { midi: GUITAR_STD[2] + 6 },
      { midi: GUITAR_STD[2] + 11, slide: true },
      { midi: GUITAR_STD[2] + 13, tag: 'h' },
      { midi: GUITAR_STD[2] + 11, tag: 'p' },
    ];
    const pos = solveFingering(notes, { open: GUITAR_STD, maxFret: 19 });
    const strings = new Set(pos.map((p) => p?.string));
    expect(strings.size).toBe(1);
    expect(pos.map((p) => pitchOf(GUITAR_STD, p))).toEqual(notes.map((n) => n.midi));
  });

  test('locked notes are kept and the neighbours are fingered around them', () => {
    const notes = reportedPhrase(GUITAR_STD);
    notes[2] = { ...notes[2], lockString: 2, lockFret: 11 };
    const pos = solveFingering(notes, { open: GUITAR_STD, maxFret: 19 });
    expect(pos[2]).toMatchObject({ string: 2, fret: 11 });
    expect(pos.map((p) => pitchOf(GUITAR_STD, p))).toEqual(notes.map((n) => n.midi));
  });

  test('position preference moves the box (Open / Mid / High)', () => {
    const notes = [57, 60, 62, 64].map((midi) => ({ midi })); // A3 C4 D4 E4: playable in every position
    const boxOf = (preference: 'open' | 'mid' | 'high') =>
      solveFingering(notes, { open: GUITAR_STD, maxFret: 19, preference }).map((p) => p?.box);
    expect(Math.max(...(boxOf('open') as number[]))).toBeLessThanOrEqual(2);
    expect(boxOf('mid').every((b) => b !== undefined && b >= 4 && b <= 7)).toBe(true);
    expect(boxOf('high').every((b) => b !== undefined && b >= 8)).toBe(true);
  });

  test('fingers follow the box: index on the box fret, pinky on box + 3, never crossing', () => {
    expect(fingerFor(0, 5)).toBe(0);
    expect(fingerFor(5, 5)).toBe(1);
    expect(fingerFor(6, 5)).toBe(2);
    expect(fingerFor(7, 5)).toBe(3);
    expect(fingerFor(8, 5)).toBe(4);
    expect(fingerFor(3, 0)).toBe(3);
    const pos = solveFingering(reportedPhrase(GUITAR_STD), { open: GUITAR_STD, maxFret: 19 });
    expect(pos.map((p) => p?.finger)).toEqual([4, 2, 2, 4, 4]);
  });

  test('out-of-range notes stay unassigned without breaking the rest of the phrase', () => {
    const notes = [{ midi: 30 }, { midi: 65 }, { midi: 67 }];
    const pos = solveFingering(notes, { open: PHIN_AM, maxFret: 17 });
    expect(pos[0]).toBeNull();
    expect(pos.slice(1).map((p) => pitchOf(PHIN_AM, p))).toEqual([65, 67]);
  });
});

describe('Smart Fingering through the score bridge', () => {
  const phraseItems = (open: Record<number, number>, extra: Partial<NoteItem>[] = []): CompositionItem[] =>
    [8, 6, 11, 8, 8].map((fret, i) =>
      note(`n${i}`, open[2] + fret, { dur: 0.5, startMs: i * 250, endMs: (i + 1) * 250, ...(extra[i] ?? {}) }),
    );

  test('compositionItemsToSheet fingers un-stringed notes as a phrase (guitar)', () => {
    const sheet = compositionItemsToSheet(phraseItems(GUITAR_STD), { bpm: 120, instrument: 'guitar' });
    expect(sheet.notes.map((n) => [n.string, n.fret])).toEqual([
      [2, 8],
      [2, 6],
      [1, 6],
      [2, 8],
      [2, 8],
    ]);
    expect(sheet.notes.map((n) => n.finger)).toEqual([4, 2, 2, 4, 4]);
  });

  test('compositionItemsToSheet fingers the phrase on phin without same-string stretches', () => {
    const sheet = compositionItemsToSheet(phraseItems(PHIN_AM), { bpm: 120, instrument: 'phin', tuning: 'Am' });
    const pos = sheet.notes.map((n) => ({ string: n.string as number, fret: n.fret as number }));
    const inputs = sheet.notes.map((n) => ({ midi: n.midi }));
    expect(maxSameStringJump(inputs, pos)).toBeLessThanOrEqual(4);
    // A pitch between phin scale frets (63 here) gets no fret; every other fret must sound its pitch.
    sheet.notes.filter((n) => n.fret !== null).forEach((n) => expect(PHIN_AM[n.string as 1 | 2 | 3] + semitonesForFret(n.fret as number, true)).toBe(n.midi));
    expect(sheet.notes.filter((n) => n.midi === 63).every((n) => n.fret === null)).toBe(true);
  });

  test('text TAB annotates matching frets in edit mode, omits open strings and corrects stale frets', () => {
    const items = [
      note('open', 64, { stringIdx: 0, fret: 0 }),
      rest('pause'),
      note('fretted', 65, { stringIdx: 0, fret: 1 }),
      note('fret-only', 65, { fret: 12 }),
      note('fretted-again', 68, { stringIdx: 0, fret: 4 }),
    ];
    const sheet = compositionItemsToSheet(items, { bpm: 120, instrument: 'guitar', fingeringPref: 'open' });
    const entries = buildScoreItems(items, sheet);
    const strings = Object.values(GUITAR_STD);

    // fret-only's saved fret 12 does not sound F4 on string 1, so it is corrected to fret 1.
    expect(sheet.notes.map(({ finger }) => finger)).toEqual([0, 1, 1, 4]);
    expect(buildTextTab(entries, strings, 120, true)[0].split('\n')[0]).toBe('S1 (E4 ) |0-----1¹-1¹-|4⁴-');
    expect(buildTextTab(entries, strings, 120)[0].split('\n')[0]).toBe('S1 (E4 ) |0-----1--1--|4--');
  });

  test('applySmartFingering rewrites the crammed string-2 TAB and keeps locked notes', () => {
    const crammed = phraseItems(GUITAR_STD, [
      { stringIdx: 1, fret: 8 },
      { stringIdx: 1, fret: 6 },
      { stringIdx: 1, fret: 11 },
      { stringIdx: 1, fret: 8, fingerLocked: true },
      { stringIdx: 1, fret: 8 },
    ]);
    const fixed = applySmartFingering(crammed, { instrument: 'guitar', tuning: 'standard' });
    const notes = notesOf(fixed);
    expect(notes.map((n) => [n.stringIdx, n.fret])).toEqual([
      [1, 8],
      [1, 6],
      [0, 6],
      [1, 8],
      [1, 8],
    ]);
    // The locked item is returned untouched (same object identity).
    expect(fixed[3]).toBe(crammed[3]);
    // Pitches never change.
    expect(notes.map((n) => n.midi)).toEqual(notesOf(crammed).map((n) => n.midi));
  });

  test('applySmartFingering honours a locked note that forces a different shape', () => {
    const items = phraseItems(GUITAR_STD, [{}, {}, { stringIdx: 1, fret: 11, fingerLocked: true }]);
    const notes = notesOf(applySmartFingering(items, { instrument: 'guitar' }));
    expect([notes[2].stringIdx, notes[2].fret]).toEqual([1, 11]);
    notes.forEach((n) => expect(GUITAR_STD[((n.stringIdx as number) + 1) as 1] + (n.fret as number)).toBe(n.midi));
  });

  test('explicit strings on items stay authoritative in the sheet', () => {
    const items = phraseItems(GUITAR_STD, [{ stringIdx: 1, fret: 8 }, {}, { stringIdx: 1, fret: 11 }]);
    const sheet = compositionItemsToSheet(items, { bpm: 120, instrument: 'guitar' });
    expect([sheet.notes[2].string, sheet.notes[2].fret]).toEqual([2, 11]);
  });
});

test('cassette reels respond to reduced motion while tape playback stays active', async () => {
  const remove = jest.fn();
  const stop = jest.fn();
  let setPreference: (enabled: boolean) => void = () => {};
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_name, listener) => {
    setPreference = listener;
    return { remove };
  });
  const loop = jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
  patchV13Transport({ playing: true });

  try {
    const deck = await render(createElement(CassetteDeck, { project: projectWith([]), compact: false, onSwitch: jest.fn() }));
    expect(loop).toHaveBeenCalledTimes(0);
    await act(() => setPreference(false));
    expect(loop).toHaveBeenCalledTimes(1);
    await act(() => setPreference(true));
    expect(stop).toHaveBeenCalledTimes(1);
    await deck.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    resetV13Store();
    jest.restoreAllMocks();
  }
});
