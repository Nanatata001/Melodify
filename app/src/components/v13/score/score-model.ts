import { mod12, noteToThai, type BridgeSheet } from '@/lib/v13/score-bridge';
import type { CompositionItem, MusicalKeyId, ScaleLockId, ScoreViewFilter } from '@/types/v13';

import { timeEditorItems } from './editor-items';
import { slotOf, SLOTS_PER_BAR } from './staff-layout';

export const scoreKeys = [
  ['phin_pentatonic', 'keyPhinOpt'], ['C_major', 'keyCmaj'], ['D_major', 'keyDmaj'],
  ['E_major', 'keyEmaj'], ['F_major', 'keyFmaj'], ['G_major', 'keyGmaj'],
  ['A_major', 'keyAmaj'], ['A_minor', 'keyAmin'], ['D_minor', 'keyDmin'],
] as const satisfies readonly (readonly [MusicalKeyId, string])[];

// shortcut: no triplets, add them when the staff can place notes off its 16th-note grid.
export const scoreDurations = [
  [0.25, 'scoreDurSixteenth'], [0.5, 'scoreDurEighth'], [0.75, 'scoreDurDottedEighth'], [1, 'scoreDurQuarter'],
  [1.5, 'scoreDurDottedQuarter'], [2, 'scoreDurHalf'], [3, 'scoreDurDottedHalf'], [4, 'scoreDurWhole'],
] as const;

/** The view a project opens in: TAB for guitar, the staff with Thai syllables for phin. */
export const scoreView = (filter: ScoreViewFilter, guitar: boolean) => (filter === 'all' ? (guitar ? 'tab' : 'staff') : filter);

/** One notation at a time on screen (a whole song in three notations is a lot of scrolling); paper prints them all. */
export function scoreSections(view: Exclude<ScoreViewFilter, 'all'>, allFormats: boolean, paper: boolean, edit: boolean) {
  const full = paper || allFormats;
  const sections = [
    ['staff', full || view === 'staff'],
    ['thai-bars', full],
    ['stamps', full || edit],
    ['text-tab', full],
    ['engraving', full || view === 'tab'],
    ['thai-table', full || view === 'thai'],
    ['lyrics', true],
  ] as const;
  return sections.filter(([, visible]) => visible).map(([id]) => id);
}

export const scaleOptions = [
  ['free', 'scoreScaleFree'], ['am_phin', 'scoreScaleAm'],
  ['gm_phin', 'scoreScaleGm'], ['c_major', 'scoreScaleCmaj'],
] as const satisfies readonly (readonly [ScaleLockId, string])[];

/** The two lai locks are phin scales: a guitar song reads one left on by a phin song as no lock. */
export const isPhinScale = (lock: ScaleLockId) => lock.endsWith('_phin');
export const scaleFor = (lock: ScaleLockId | undefined, guitar: boolean): ScaleLockId =>
  (guitar ? (lock && !isPhinScale(lock) ? lock : 'free') : lock ?? 'am_phin');

export const scaleLocks = {
  free: null,
  am_phin: { root: 9, pitches: [9, 0, 2, 4, 7] },
  gm_phin: { root: 7, pitches: [7, 10, 0, 2, 5] },
  c_major: { root: 0, pitches: [0, 2, 4, 5, 7, 9, 11] },
};

const pitches = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const pitchName = (midi: number) => `${pitches[mod12(midi)]}${Math.floor(midi / 12) - 1}`;
/** The Thai name in the song's key; `doMidi` is the sheet's ด. */
export const thaiPitch = (midi: number, doMidi: number) => noteToThai(midi, doMidi, 'thai');

export const pianoKeys = [
  ['A', 60], ['W', 61], ['S', 62], ['E', 63], ['D', 64], ['F', 65], ['T', 66], ['G', 67],
  ['Y', 68], ['H', 69], ['U', 70], ['J', 71], ['K', 72], ['O', 73], ['L', 74], [';', 76],
] as const;
/** Written for ด = C4; the pad and its digit keys move with the key, so 2 is always ด. */
export const thaiPad = [
  ['1', 57], ['2', 60], ['3', 62], ['4', 64], ['5', 65],
  ['6', 67], ['7', 69], ['8', 71], ['9', 72], ['0', 74],
] as const;
export const chordPad = [
  ['Q', 'Am'], ['W', 'C'], ['E', 'Dm'], ['R', 'Em'], ['T', 'G'], ['Y', 'F'],
] as const;

export function scoreShortcut(code: string, shifted: boolean, doMidi: number) {
  const key = code === 'Semicolon' ? ';' : code.replace(/^(Key|Digit)(?=.$)/, '');
  const note = thaiPad.find(([letter]) => letter === key);
  if (note) return { midi: note[1] + doMidi - 60 };
  const chord = shifted ? chordPad.find(([letter]) => letter === key) : undefined;
  if (chord) return { chord: chord[1] };
  const piano = pianoKeys.find(([letter]) => letter === key);
  if (piano) return { midi: piano[1] };
}

export function createScoreDemo(makeId: () => string): CompositionItem[] {
  const phrase = ['Am', [69, 1], [72, 0.5], [74, 0.5], [76, 1], [74, 1], 'G',
    [72, 1], [69, 0.5], [67, 0.5], [64, 1], 'Em', [67, 1], [69, 2]] as const;
  return phrase.map((item) => typeof item === 'string'
    ? { id: makeId(), type: 'chord', chord: item, dur: 1 }
    : { id: makeId(), type: 'note', midi: item[0], dur: item[1] });
}

export function buildScoreItems(items: CompositionItem[], sheet: BridgeSheet) {
  const timed = timeEditorItems(items, sheet.bpm);
  // Match the bridge's sort, including equal-time notes and legacy untimed items.
  const noteIndices = new Map(timed.filter(({ item }) => item.type === 'note')
    .sort((a, b) => a.item.startMs - b.item.startMs || a.index - b.index)
    .map(({ index }, noteIndex) => [index, noteIndex]));
  const timing = new Map(timed.map(({ index, item }) => [index, item]));
  const chords = new Map(sheet.chords.map((chord) => [chord.id, chord]));
  return items.map((item, index) => {
    const noteIndex = noteIndices.get(index);
    const timedItem = timing.get(index);
    const startMs = timedItem?.startMs ?? chords.get(item.id)?.startMs ?? 0;
    return {
      item,
      startMs,
      endMs: timedItem?.endMs ?? startMs + item.dur * 60000 / (sheet.bpm || 108),
      note: noteIndex === undefined ? undefined : sheet.notes[noteIndex],
    };
  });
}

export type ScoreEntry = ReturnType<typeof buildScoreItems>[number];

export function buildTextTab(entries: ScoreEntry[], strings: number[], bpm: number, showFingers = false) {
  const timed = entries.filter(({ item }) => item.type !== 'chord');
  const notesPerBlock = 12;
  const barOf = ({ startMs }: ScoreEntry) => Math.floor(slotOf(startMs, bpm) / SLOTS_PER_BAR);
  const endsBar = (i: number) => (bpm > 0 ? i + 1 < timed.length && barOf(timed[i + 1]) !== barOf(timed[i]) : i % 4 === 3);
  return Array.from({ length: Math.max(1, Math.ceil(timed.length / notesPerBlock)) }, (_, block) =>
    strings.map((midi, i) => {
      const cells = timed.slice(block * notesPerBlock, (block + 1) * notesPerBlock).map(({ note }, column) => {
        const onString = note?.string === i + 1 && note.fret !== null && note.fret >= 0;
        const finger = showFingers && onString && note.finger ? ' ¹²³⁴'[note.finger] : '';
        const value = onString ? `${note.fret}${finger}` : '-';
        return value.padEnd(3, '-') + (endsBar(block * notesPerBlock + column) ? '|' : '');
      });
      return `S${i + 1} (${pitchName(midi).padEnd(3)}) |${cells.join('') || '----------------|'}`;
    }).join('\n'));
}
