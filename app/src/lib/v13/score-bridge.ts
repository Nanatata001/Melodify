/**
 * Score bridge (v1.3, React Native / Expo Web): the adapter between the Studio's
 * flat `CompositionItem[]` timeline and Melodify's Thai solfège sheet.
 *
 * Ported from `web/src/v13/score-bridge.ts` with zero DOM dependencies. Pitch,
 * string and tuning logic reads `app/src/lib/music.ts` constants instead of the
 * web NoteMapper modules, so this file stays pure TS and Jest-friendly.
 *
 * Rules kept from the web bridge:
 * - Chord items are annotations. They are preserved on the sheet, but they never
 *   advance the beat cursor (otherwise every following note lands on a phantom rest).
 *   A chord right after another chord starts when that one ends.
 * - `musicalKey` decides where ด (do) sits via `DO_MIDI_BY_KEY`.
 * - Em tuning is E4–B3–E3 (string 1 = 64, string 2 = 59, string 3 = 52).
 */
import { resolveCapo, MAX_FRET_BY, OPEN, semitonesForFret, SOLF, TUNINGS } from '@/lib/music';
import {
  boxRange,
  type FingeringPosition,
  type FingerNumber,
  type FingeringInput,
  type FingeringPreference,
} from '@/lib/v13/fingering';
import { onsetGroups, SIMULTANEOUS_MS } from '@/lib/strings';
import { solveGuitarFingering } from './fingering-guitar';
import { solvePhinFingering } from './fingering-phin';
import type { CompositionItem, MusicalKeyId, StudioProject } from '@/types/v13';

/** A mapped note plus the fields the sheet renderers consume. */
export interface BridgeMappedNote {
  index: number;
  start_ms: number;
  end_ms: number;
  midi: number;
  confidence: number;
  tag: 'h' | 'p' | '~' | null;
  accent?: boolean;
  slide?: boolean;
  tremolo?: boolean;
  degree: number;
  octave: number;
  syllable: string;
  text: string;
  inScale: boolean;
  string: number | null;
  fret: number | null;
  /** Left-hand box anchor from Smart Fingering (0 = open position), null when not solved. */
  box?: number | null;
  /** Suggested finger (0 open, 1 index … 4 pinky), null when not solved. */
  finger?: FingerNumber | null;
  /** Thai solfège syllable with its octave mark, e.g. "ด" or "ล,". */
  thai: string;
  unsure: boolean;
  unsureReason?: NoteItem['unsure'];
}

export interface BridgeSheetCell {
  notes: number[];
  startMs: number;
}

export interface BridgeSheetBar {
  startMs: number;
  cells: BridgeSheetCell[];
}

/** A chord annotation captured from the timeline (never advances the cursor). */
export interface BridgeChord {
  id: string;
  chord: string;
  dur: number;
  startMs: number;
}

export interface BridgeSheet {
  doPc: number;
  doMidi: number;
  tuning: string;
  scale: number[];
  notes: BridgeMappedNote[];
  bars: BridgeSheetBar[] | null;
  lines: number[][] | null;
  bpm: number | null;
  chords: BridgeChord[];
}

export interface CompositionItemsToSheetOptions {
  capo?: number;
  bpm?: number;
  doMidi?: number;
  instrument?: string;
  tuning?: string;
  strings?: number;
  /** Studio key (`C_major`, `D_minor`, …) so Thai solfège follows the key. */
  musicalKey?: MusicalKeyId | string;
  /** Hand-position preference for notes without an explicit string. */
  fingeringPref?: FingeringPreference;
}

type NoteItem = Extract<CompositionItem, { type: 'note' }>;
type ChordItem = Extract<CompositionItem, { type: 'chord' }>;

export const mod12 = (x: number) => ((x % 12) + 12) % 12;

/** Semitone offset of ด relative to C4 (MIDI 60) for each studio key. */
const DO_MIDI_BY_KEY: Record<string, number> = {
  phin_pentatonic: 60,
  C_major: 60,
  D_major: 62,
  E_major: 64,
  F_major: 65,
  G_major: 67,
  A_major: 69,
  A_minor: 69,
  D_minor: 62,
};

export function doMidiForKey(key: string | undefined): number | undefined {
  return key ? DO_MIDI_BY_KEY[key] : undefined;
}

/** Durations the rhythm editor snaps to, in beats. */
const COMMON_DURATIONS = [0.25, 0.5, 1, 1.5, 2, 4] as const;
/** Distance (in beats) within which a raw duration snaps to a common one. */
const SNAP_TOLERANCE = 0.15;
/** A free-time phrase breaks on silences longer than this. */
const FREE_TIME_GAP_MS = 1200;
/** Max notes per free-time line (matches the NoteMapper layout). */
const FREE_TIME_LINE_MAX = 16;
const MAJOR = [0, 2, 4, 5, 7, 9, 11] as const;

/** Room count per row in the standard Thai 8-room table. */
export const THAI_ROOMS_PER_ROW = 8;
/** Subbeats per room (one beat split in four). */
export const THAI_SUBBEATS_PER_ROOM = 4;

const octaveMarks = (octave: number): string =>
  octave > 0 ? "'".repeat(octave) : octave < 0 ? ','.repeat(-octave) : '';

/**
 * Attach Thai octave marks (นิคหิต `\u0E4D` for high, พินทุ `\u0E3A` for low)
 * directly to the base consonant, ahead of any `#` accidental (e.g. `ลฺ#`).
 */
export function formatThaiOctave(syllable: string, octave: number): string {
  if (!syllable) return syllable;
  const mark = octave > 0 ? '\u0E4D' : octave < 0 ? '\u0E3A' : '';
  if (!mark) return syllable;
  return `${syllable[0]}${mark}${syllable.slice(1)}`;
}

/**
 * Thai solfège of a MIDI pitch relative to ด (`doMidi`).
 * Defaults to ASCII octave marks (`'` / `,`) for backward compatibility,
 * or Thai diacritics (`\u0E4D` / `\u0E3A`) when `style === 'thai'`.
 */
export function noteToThai(midi: number, doMidi = 60, style: 'ascii' | 'thai' = 'ascii'): string {
  const rel = Math.round(midi) - doMidi;
  const syllable = SOLF[mod12(rel)];
  const oct = Math.floor(rel / 12);
  return style === 'thai' ? formatThaiOctave(syllable, oct) : syllable + octaveMarks(oct);
}

/**
 * Open-string MIDI per tuning (string 1 = highest). `app/src/lib/music.ts` ships
 * the shared set; the v1.3 Studio also offers Em (E4–B3–E3), added here so the
 * bridge stays the single owner of score-side tuning knowledge.
 */
const BRIDGE_TUNINGS: Record<string, Record<number, number>> = {
  ...TUNINGS,
  'phin:Am': OPEN,
  'phin:Gm': TUNINGS['phin:noi'],
  'phin:Em': { 1: 64, 2: 59, 3: 52 }, // E4 B3 E3
};

const TUNING_ALIASES: Record<string, string> = {
  yai: 'Am',
  noi: 'Gm',
  Am: 'Am',
  Gm: 'Gm',
  Em: 'Em',
  standard: 'standard',
};

interface ResolvedTuning {
  /** Tuning id the sheet reports (e.g. "Em", "standard"). */
  id: string;
  open: Record<number, number>;
  maxFret: number;
}

function normalizeInstrument(instrument?: string): 'phin' | 'guitar' {
  return instrument === 'guitar' ? 'guitar' : 'phin';
}

/**
 * Resolve a studio tuning id (Am/Gm/Em/yai/noi/standard/…) to open strings.
 * Unknown ids fall back to the instrument default instead of throwing.
 */
export function resolveTuning(instrument?: string, tuning?: string, capo?: number): ResolvedTuning {
  const inst = normalizeInstrument(instrument);
  const alias = tuning ? TUNING_ALIASES[tuning] ?? tuning : undefined;
  const direct = alias ? BRIDGE_TUNINGS[`${inst}:${alias}`] : undefined;
  const id = alias && direct ? alias : inst === 'guitar' ? 'standard' : 'Am';
  const open = BRIDGE_TUNINGS[`${inst}:${id}`] ?? OPEN;
  const offset = resolveCapo(inst, capo);
  return { id, open: offset ? Object.fromEntries(Object.entries(open).map(([n, pitch]) => [n, pitch + offset])) : open,
    maxFret: MAX_FRET_BY[inst] - offset };
}

export interface SmartFingeringOptions {
  instrument?: string;
  tuning?: string;
  capo?: number;
  bpm?: number;
  preference?: FingeringPreference;
  stats?: { expansions: number };
}

interface Pending {
  item: NoteItem;
  startMs: number;
  endMs: number;
  seq: number;
}

/** Shown placements, fingered per chord like the solver: distinct fingers in fret order, one finger across a shared index fret. */
function cachedPositions(inputs: FingeringInput[], groups: number[][]): (FingeringPosition | null)[] {
  const out: (FingeringPosition | null)[] = inputs.map(() => null);
  // A hammer-on/pull-off run on one string that fits one box shares that box, as the solver plays it.
  const runLow = new Map<number[], number>();
  for (let g = 0; g < groups.length; g++) {
    let end = g;
    const one = (i: number) => groups[i].length === 1 ? inputs[groups[i][0]] : null;
    while (end + 1 < groups.length && one(end) && one(end + 1) && (one(end + 1)!.tag === 'h' || one(end + 1)!.tag === 'p')
      && one(end + 1)!.lockString === one(end)!.lockString) end++;
    const frets = groups.slice(g, end + 1).map(gr => inputs[gr[0]].lockFret ?? 0).filter(fr => fr > 0);
    if (end > g && frets.length && Math.max(...frets) - Math.min(...frets) <= 3) {
      for (let i = g; i <= end; i++) runLow.set(groups[i], Math.min(...frets));
    }
    g = end;
  }
  for (const group of groups) {
    const fretted = group.filter(k => inputs[k].lockString! > 0 && inputs[k].lockFret! > 0)
      .sort((a, b) => inputs[a].lockFret! - inputs[b].lockFret! || inputs[b].lockString! - inputs[a].lockString!);
    const low = runLow.get(group) ?? (fretted.length ? inputs[fretted[0]].lockFret! : 0);
    const box = runLow.has(group) || low > 4 ? low : 0;
    const [lo] = boxRange(box);
    let prev = 0;
    let prevFret = -1;
    for (const k of fretted) {
      const fret = inputs[k].lockFret!;
      const finger = fret === lo && prevFret === lo ? prev : Math.min(4, Math.max(prev + 1, fret - lo + 1, 1));
      out[k] = { string: inputs[k].lockString!, fret, box, finger: finger as FingerNumber };
      prev = finger;
      prevFret = fret;
    }
    for (const k of group) {
      const { lockString: string, lockFret: fret } = inputs[k];
      if (!out[k] && string! > 0 && fret != null) out[k] = { string: string!, fret, box, finger: 0 };
    }
  }
  return out;
}

function positionsFor(ordered: Pending[], opts: SmartFingeringOptions, display: boolean) {
  const phin = normalizeInstrument(opts.instrument) === 'phin';
  const { open, maxFret } = resolveTuning(opts.instrument, opts.tuning, opts.capo);
  const result: (FingeringPosition | null)[] = ordered.map(() => null);
  const parts = new Map<number, number[]>();
  ordered.forEach(({ item }, i) => {
    const part = item.part ?? 0;
    if (!parts.has(part)) parts.set(part, []);
    parts.get(part)!.push(i);
  });
  for (const indices of parts.values()) {
    const inputs: FingeringInput[] = indices.map(i => {
      const { item, startMs, endMs } = ordered[i];
      const string = (item.stringIdx ?? -2) + 1;
      const fret = item.fret ?? -1;
      const valid = Number.isInteger(fret) && fret >= 0 && fret <= maxFret &&
        open[string] + semitonesForFret(fret, phin) === item.midi;
      const lock = item.fingerLocked || (valid && (display || item.userEdited));
      return { ...item, startMs, endMs, lockString: lock ? (valid ? string : -1) : null, lockFret: lock ? fret : null };
    });
    if (display) {
      for (const group of onsetGroups(inputs, true)) {
        const used = new Set<number>();
        for (const k of group.sort((a,b) => Number(!!ordered[indices[b]].item.fingerLocked) - Number(!!ordered[indices[a]].item.fingerLocked))) {
          const n = inputs[k];
          if (n.lockString == null) continue;
          if (used.has(n.lockString)) {
            // A string plays one note: the later lock shows unresolved (its stored choice stays in the data).
            if (ordered[indices[k]].item.fingerLocked) n.lockString = -1;
            else n.lockString = n.lockFret = null;
          } else used.add(n.lockString);
        }
      }
    }
    const cached = display && inputs.every(n => n.lockString != null);
    const solved = cached ? cachedPositions(inputs, onsetGroups(inputs, true)) : (phin ? solvePhinFingering : solveGuitarFingering)(inputs, { open, maxFret, preference: opts.preference, stats: opts.stats });
    indices.forEach((i,k) => { result[i] = inputs[k].lockString === -1 ? null : solved[k]; });
  }
  return result;
}

export function applySmartFingering(items: CompositionItem[], opts: SmartFingeringOptions = {}): CompositionItem[] {
  const { ordered } = timeline(items, opts.bpm);
  const positions = positionsFor(ordered, opts, false);
  const next = [...items];
  ordered.forEach(({ item, seq }, i) => {
    if (item.fingerLocked) return;
    const pos = positions[i];
    const stringIdx = pos ? pos.string - 1 : undefined;
    if (item.stringIdx !== stringIdx || item.fret !== pos?.fret) next[seq] = { ...item, stringIdx, fret: pos?.fret };
  });
  return next;
}

/** A chord's pitches: the major or minor triad on its root, from C3 up. */
export function chordPitches(chord: string): number[] {
  const match = /^([A-G])([#b]?)(m(?!aj))?/.exec(chord);
  if (!match) return [];
  const [, name, accidental, minor] = match;
  const root = 48 + mod12('C D EF G A B'.indexOf(name) + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0));
  return [root, root + (minor ? 3 : 4), root + 7];
}

/** The chords as notes, for files that sound: what the Score page plays. */
export function chordNotes({ bpm, chords }: Pick<BridgeSheet, 'bpm' | 'chords'>) {
  return chords.flatMap(({ chord, dur, startMs }) => chordPitches(chord)
    .map((midi) => ({ midi, start_ms: startMs, end_ms: startMs + dur * 60000 / (bpm || 108) })));
}

/** The string to write each note of one stroke on: a note no string can play takes the highest one its chord leaves free. */
export function writtenStrings(notes: Pick<BridgeMappedNote, 'string'>[], strings: number): number[] {
  const used = new Set(notes.map((n) => n.string));
  return notes.map(({ string }) => {
    if (string !== null) return Math.min(strings, Math.max(1, string));
    let free = 1;
    while (used.has(free) && free < strings) free++;
    used.add(free);
    return free;
  });
}

/** Common durations win when a measured length is within tolerance. */
function snapBeats(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  const clamped = Math.max(0.25, Number(raw.toFixed(2)));
  let best = clamped;
  let bestDiff = SNAP_TOLERANCE + 1e-9;
  for (const d of COMMON_DURATIONS) {
    const diff = Math.abs(clamped - d);
    if (diff <= SNAP_TOLERANCE && diff < bestDiff) {
      best = d;
      bestDiff = diff;
    }
  }
  return best;
}

/** 4-beat bars laid out from absolute onset times; empty beats become rest cells. */
function buildBars(
  notes: { index: number; start_ms: number }[],
  bpm: number,
  extraBeats: number,
): BridgeSheetBar[] {
  const beatMs = 60000 / bpm;
  const beatsPerBar = 4;
  // The staff's 16th-note grid: a note a few ms early still belongs to the beat it is on.
  const beatOf = (ms: number) => Math.max(0, Math.floor(Math.round((ms / beatMs) * 4) / 4));
  let maxBeat = Math.ceil(Math.round(extraBeats * 4) / 4);
  for (const n of notes) maxBeat = Math.max(maxBeat, beatOf(n.start_ms) + 1);
  const nBars = Math.max(1, Math.ceil(maxBeat / beatsPerBar));
  const bars: BridgeSheetBar[] = [];
  for (let b = 0; b < nBars; b++) {
    const cells = Array.from({ length: beatsPerBar }, (_, c) => ({
      notes: [] as number[],
      startMs: (b * beatsPerBar + c) * beatMs,
    }));
    bars.push({ startMs: cells[0].startMs, cells });
  }
  for (const n of notes) {
    const beat = beatOf(n.start_ms);
    bars[Math.floor(beat / beatsPerBar)].cells[beat % beatsPerBar].notes.push(n.index);
  }
  return bars;
}

/** Free-Time phrases: line breaks on long silences or when a line fills up. */
function freeTimeLines(notes: BridgeMappedNote[]): number[][] {
  const lines: number[][] = [];
  let cur: number[] = [];
  notes.forEach((n, i) => {
    if (
      cur.length &&
      (n.start_ms - notes[i - 1].end_ms > FREE_TIME_GAP_MS || cur.length >= FREE_TIME_LINE_MAX)
    ) {
      lines.push(cur);
      cur = [];
    }
    cur.push(i);
  });
  if (cur.length) lines.push(cur);
  return lines;
}

function timeline(items: CompositionItem[], bpm?: number) {
  const beatMs = 60000 / (bpm && bpm > 0 ? bpm : 108);
  const pending: Pending[] = [];
  const chords: BridgeChord[] = [];
  let cursorMs = 0;
  let maxEndMs = 0;
  let chordEndMs: number | null = null; // set while chords follow each other

  items.forEach((item, seq) => {
    // Chords float above the next note; advancing the cursor would push every
    // following note into a phantom rest slot.
    if (item.type === 'chord') {
      const chord = item as ChordItem;
      const dur = Number.isFinite(chord.dur) ? chord.dur : 1;
      const startMs = chordEndMs ?? cursorMs;
      chords.push({ id: chord.id, chord: chord.chord, dur, startMs });
      chordEndMs = startMs + dur * beatMs;
      maxEndMs = Math.max(maxEndMs, chordEndMs);
      return;
    }
    chordEndMs = null;
    const durBeats = Math.max(0.05, Number.isFinite(item.dur) ? item.dur : 1);
    const stepMs = durBeats * beatMs;
    const startRaw = item.startMs;
    const endRaw = item.endMs;
    const hasStart = typeof startRaw === 'number' && Number.isFinite(startRaw);
    const startMs = hasStart ? Math.max(0, startRaw as number) : cursorMs;
    const endMs =
      typeof endRaw === 'number' && Number.isFinite(endRaw)
        ? Math.max(startMs + 1, endRaw)
        : startMs + stepMs;
    if (item.type === 'note') pending.push({ item, startMs, endMs, seq });
    cursorMs = Math.max(cursorMs, endMs);
    maxEndMs = Math.max(maxEndMs, endMs);
  });

  // Chronological order keeps bars, lines and playhead anchors sane.
  const ordered = [...pending].sort((a, b) => a.startMs - b.startMs || a.seq - b.seq);

  return { ordered, chords, maxEndMs };
}

/**
 * Convert Studio composition items into a Melodify sheet.
 *
 * Timed (`bpm > 0`): one bar grid of four beats, note onsets taken from
 * `startMs` when present and the running beat cursor otherwise.
 * Free-Time (`bpm` missing/0): sequential timing plus phrase lines.
 *
 * Chord items are kept in `sheet.chords` at the cursor position (one after another when
 * they follow each other) but never move it.
 */
export function compositionItemsToSheet(
  items: CompositionItem[],
  opts: CompositionItemsToSheetOptions = {},
): BridgeSheet {
  const bpm =
    typeof opts.bpm === 'number' && Number.isFinite(opts.bpm) && opts.bpm > 0 ? opts.bpm : 0;
  const timed = bpm > 0;
  const beatMs = timed ? 60000 / bpm : 60000 / 108; // free-time reference pulse
  const keyDo = doMidiForKey(opts.musicalKey);
  const doMidi = Number.isFinite(opts.doMidi) ? Math.round(opts.doMidi as number) : keyDo ?? 60;
  const tuning = resolveTuning(opts.instrument, opts.tuning, opts.capo);
  const doPc = mod12(doMidi);
  const scale = MAJOR.map((k) => (doPc + k) % 12);

  const { ordered, chords, maxEndMs } = timeline(items, bpm);
  const solved = positionsFor(ordered, { ...opts, preference: opts.fingeringPref }, true);

  const notes: BridgeMappedNote[] = ordered.map((p, index) => {
    const it = p.item;
    const rel = it.midi - doMidi;
    const octave = Math.floor(rel / 12);
    const degree = mod12(rel);
    const syllable = SOLF[degree];
    const thai = formatThaiOctave(syllable, octave);
    const tag = it.tag ?? null;
    const pos = solved[index];
    const string = pos?.string ?? null;
    const fret = pos?.fret ?? null;
    return {
      index,
      start_ms: p.startMs,
      end_ms: p.endMs,
      midi: it.midi,
      confidence: 1,
      tag,
      accent: it.accent,
      slide: it.slide,
      tremolo: it.tremolo,
      degree,
      octave,
      syllable,
      text: thai + (tag ? `(${tag})` : ''),
      inScale: true,
      string,
      fret,
      box: pos?.box ?? null,
      finger: pos?.finger ?? null,
      thai,
      unsure: it.unsure != null,
      unsureReason: it.unsure,
    };
  });

  if (!timed) {
    return {
      doPc,
      doMidi,
      tuning: tuning.id,
      scale,
      notes,
      bars: null,
      lines: freeTimeLines(notes),
      bpm: null,
      chords,
    };
  }

  return {
    doPc,
    doMidi,
    tuning: tuning.id,
    scale,
    notes,
    bars: buildBars(notes, bpm, maxEndMs / beatMs),
    lines: null,
    bpm,
    chords,
  };
}

/**
 * Convert a sheet back into composition items: every note keeps `midi`,
 * 0-based `stringIdx`, `fret`, `tag` and its millisecond timing. Empty beats
 * inside the played range become one merged rest per silent run, so the
 * timeline round-trips without inventing trailing rests. Chords are restored
 * at their recorded times and keep the note order intact.
 */
export function sheetToCompositionItems(sheet: BridgeSheet): CompositionItem[] {
  const bpm = typeof sheet.bpm === 'number' && sheet.bpm > 0 ? sheet.bpm : 0;
  const beatMs = bpm > 0 ? 60000 / bpm : 60000 / 108;
  const entries: { item: CompositionItem; at: number; seq: number }[] = [];

  sheet.notes.forEach((n, i) => {
    const rawBeats = (n.end_ms - n.start_ms) / beatMs;
    const dur = bpm > 0 ? snapBeats(rawBeats) : 1;
    entries.push({
      at: n.start_ms,
      seq: i * 2 + 1,
      item: {
        id: `note_${i}`,
        type: 'note',
        midi: n.midi,
        dur,
        stringIdx: typeof n.string === 'number' ? n.string - 1 : undefined,
        fret: n.fret ?? undefined,
        tag: n.tag ?? null,
        ...(n.unsureReason ? { unsure: n.unsureReason } : {}),
        startMs: n.start_ms,
        endMs: n.end_ms,
      },
    });
  });

  // Chords sort before notes that start at the same instant.
  (sheet.chords ?? []).forEach((c, i) => {
    entries.push({
      at: c.startMs,
      seq: -1 + i * 0.001,
      item: { id: c.id, type: 'chord', chord: c.chord, dur: c.dur },
    });
  });

  if (sheet.bars && sheet.bars.length) {
    const cells = sheet.bars.flatMap((bar) => bar.cells);
    const lastFilled = cells.reduce((last, cell, i) => (cell.notes.length ? i : last), -1);
    let runStart = -1;
    let runEnd = -1;
    const flush = (endIdx: number) => {
      if (runStart < 0) return;
      const startMs = cells[runStart].startMs;
      const endMs =
        endIdx + 1 < cells.length
          ? cells[endIdx + 1].startMs
          : startMs + (endIdx - runStart + 1) * beatMs;
      const dur = bpm > 0 ? snapBeats((endMs - startMs) / beatMs) : 1;
      entries.push({
        at: startMs,
        seq: runStart * 2 + 1,
        item: { id: `rest_${runStart}`, type: 'rest', dur, startMs, endMs },
      });
      runStart = -1;
      runEnd = -1;
    };
    for (let i = 0; i <= lastFilled; i++) {
      if (!cells[i].notes.length) {
        if (runStart < 0) runStart = i;
        runEnd = i;
      } else {
        flush(runEnd);
      }
    }
    flush(runEnd);
  }

  return entries
    .sort((a, b) => a.at - b.at || a.seq - b.seq)
    .map((entry) => entry.item);
}

function sheetMatchesProject(
  sheet: BridgeSheet,
  project: Pick<StudioProject, 'compositionItems' | 'bpm'>,
): boolean {
  const noteItems = project.compositionItems.filter((i): i is NoteItem => i.type === 'note');
  if (sheet.notes.length !== noteItems.length) return false;
  const expectedBpm = project.bpm > 0 ? project.bpm : null;
  if ((sheet.bpm ?? null) !== expectedBpm) return false;
  return noteItems.every(
    (item, i) =>
      sheet.notes[i].midi === item.midi && (sheet.notes[i].tag ?? null) === (item.tag ?? null) &&
      sheet.notes[i].unsureReason === item.unsure,
  );
}

type SyncableProject = Pick<
  StudioProject,
  'compositionItems' | 'bpm' | 'musicalKey' | 'instrument' | 'tuning' | 'strings' | 'capo'
>;

/**
 * The sheet a project should display: the cached one when it still describes
 * `compositionItems` exactly, otherwise a freshly bridged sheet. RN has no
 * persisted `project.sheet`, so the cache is passed explicitly.
 */
export function syncProjectSheet(project: SyncableProject, cached?: BridgeSheet | null): BridgeSheet {
  if (cached && sheetMatchesProject(cached, project)) return cached;
  return compositionItemsToSheet(project.compositionItems ?? [], {
    bpm: project.bpm,
    doMidi: cached?.doMidi,
    musicalKey: project.musicalKey,
    instrument: project.instrument,
    tuning: project.tuning,
    capo: project.capo,
  });
}

/* -------------------------------------------------------------------------- */
/* Standard Thai 8-room × 4-subbeat grid                                       */
/* -------------------------------------------------------------------------- */

export interface ThaiRoomCell {
  /** Syllable with octave mark, or "-" for a silent/held subbeat. */
  text: string;
  /** Index into `sheet.notes` (the top note of a chord), or null for a silent subbeat. */
  noteIndex: number | null;
  /** Every note struck on this subbeat. */
  notes: number[];
}

export interface ThaiRoom {
  tokens: ThaiRoomCell[];
}

/** Rows of exactly 8 rooms; each room holds 4 subbeat cells. */
export type Thai8RoomGrid = ThaiRoom[][];

// Phin and Thai-music teachers write an empty beat as "-".
const dash = (): ThaiRoomCell => ({ text: '-', noteIndex: null, notes: [] });

function emptyRoom(): ThaiRoom {
  return { tokens: [dash(), dash(), dash(), dash()] };
}

/** Two quick notes share a cell in order; two plucked together get a slash; a fuller chord shows its top note, as over the TAB. */
function thaiCell(notes: BridgeMappedNote[] = []): ThaiRoomCell {
  if (!notes.length) return dash();
  const pitches = [...new Map(notes.map((n) => [n.midi, n])).values()];
  const together = notes[notes.length - 1].start_ms - notes[0].start_ms <= SIMULTANEOUS_MS;
  if (together) pitches.sort((a, b) => a.midi - b.midi);
  const top = notes.reduce((a, b) => (b.midi > a.midi ? b : a));
  // Octave marks sit on the base consonant, ahead of any accidental.
  const text = (pitches.length === 2 ? pitches : [top]).map((n) => formatThaiOctave(n.syllable, n.octave)).join(together ? '/' : '');
  return { text, noteIndex: top.index, notes: notes.map((n) => n.index) };
}

/**
 * Build the standard Thai 8-room × 4-subbeat table (โน้ตเพลงไทย / ลายพิณ 8 ห้องต่อแถว).
 *
 * Timed sheets put every onset on the 16th-note grid. A room closes on its beat, as Thai
 * notation counts: a note on the beat takes the last cell and the notes after it open the
 * next room. Free-Time sheets pack notes sequentially (two subbeats per beat). Every row
 * is padded to exactly 8 rooms.
 */
export function buildThai8RoomGrid(sheet: BridgeSheet): Thai8RoomGrid {
  const rooms: ThaiRoom[] = [];

  if (sheet.bars && sheet.bars.length) {
    const cells = new Map<number, BridgeMappedNote[]>();
    let last = sheet.bars.length * 4 * THAI_SUBBEATS_PER_ROOM - 1;
    for (const note of sheet.notes) {
      const slot = Math.max(0, Math.round(note.start_ms * (sheet.bpm || 108) / 15000));
      const at = slot + THAI_SUBBEATS_PER_ROOM - 1;
      cells.set(at, [...(cells.get(at) ?? []), note]);
      last = Math.max(last, at);
    }
    for (let first = 0; first <= last; first += THAI_SUBBEATS_PER_ROOM) {
      rooms.push({ tokens: Array.from({ length: THAI_SUBBEATS_PER_ROOM }, (_, k) => thaiCell(cells.get(first + k))) });
    }
  } else {
    const bpm = sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 108;
    const beatMs = 60000 / bpm;
    const ordered = [...sheet.notes].sort((a, b) => a.start_ms - b.start_ms || a.index - b.index);
    const subbeats: ThaiRoomCell[] = [];
    for (const n of ordered) {
      const beats = Math.max(0.5, (n.end_ms - n.start_ms) / beatMs);
      const steps = Math.max(1, Math.round(beats * 2));
      for (let k = 0; k < steps - 1; k++) subbeats.push(dash());
      subbeats.push(thaiCell([n]));
    }
    const totalRooms = Math.max(THAI_ROOMS_PER_ROW, Math.ceil(subbeats.length / THAI_SUBBEATS_PER_ROOM));
    for (let r = 0; r < totalRooms; r++) {
      const tokens: ThaiRoomCell[] = [];
      for (let s = 0; s < THAI_SUBBEATS_PER_ROOM; s++) {
        tokens.push(subbeats[r * THAI_SUBBEATS_PER_ROOM + s] ?? dash());
      }
      rooms.push({ tokens });
    }
  }

  // Pad to a complete row of 8 rooms.
  const paddedTotal =
    Math.max(THAI_ROOMS_PER_ROW, Math.ceil(rooms.length / THAI_ROOMS_PER_ROW) * THAI_ROOMS_PER_ROW);
  while (rooms.length < paddedTotal) rooms.push(emptyRoom());

  const rows: Thai8RoomGrid = [];
  for (let i = 0; i < rooms.length; i += THAI_ROOMS_PER_ROW) {
    rows.push(rooms.slice(i, i + THAI_ROOMS_PER_ROW));
  }
  return rows;
}
