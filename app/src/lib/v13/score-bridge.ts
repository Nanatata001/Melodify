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
 * - `musicalKey` decides where ด (do) sits via `DO_MIDI_BY_KEY`.
 * - Em tuning is E4–B3–E3 (string 1 = 64, string 2 = 59, string 3 = 52).
 */
import { fretForSemitones, MAX_FRET_BY, OPEN, semitonesForFret, SOLF, TUNINGS } from '@/lib/music';
import {
  solveFingering,
  type FingerNumber,
  type FingeringInput,
  type FingeringPreference,
} from '@/lib/v13/fingering';
import type { CompositionItem, MusicalKeyId, StudioProject } from '@/types/v13';

/** A mapped note plus the fields the sheet renderers consume. */
export interface BridgeMappedNote {
  index: number;
  start_ms: number;
  end_ms: number;
  midi: number;
  confidence: number;
  tag: 'h' | 'p' | '~' | null;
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
  phin_pentatonic: 69,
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
export function resolveTuning(instrument?: string, tuning?: string): ResolvedTuning {
  const inst = normalizeInstrument(instrument);
  const alias = tuning ? TUNING_ALIASES[tuning] ?? tuning : undefined;
  const direct = alias ? BRIDGE_TUNINGS[`${inst}:${alias}`] : undefined;
  if (alias && direct) {
    return { id: alias, open: direct, maxFret: MAX_FRET_BY[inst] };
  }
  const fallbackId = inst === 'guitar' ? 'standard' : 'Am';
  const fallback = BRIDGE_TUNINGS[`${inst}:${fallbackId}`] ?? OPEN;
  return { id: fallbackId, open: fallback, maxFret: MAX_FRET_BY[inst] };
}

/** Strings that carry the melody (profiles/*.json melody_strings). */
function melodyStringsFor(open: Record<number, number>): number[] {
  return Object.keys(open).length <= 3 ? [1, 2] : [1, 2, 3];
}

/** Fingering input for a note item; `lock` keeps its explicit string/fret as a fixed point. */
function fingeringInput(it: NoteItem, lock: boolean): FingeringInput {
  const hasString = typeof it.stringIdx === 'number' && Number.isFinite(it.stringIdx);
  return {
    midi: it.midi,
    tag: it.tag ?? null,
    slide: it.slide === true,
    lockString: lock && hasString ? (it.stringIdx as number) + 1 : null,
    lockFret: lock && hasString && typeof it.fret === 'number' ? it.fret : null,
  };
}

export interface SmartFingeringOptions {
  instrument?: string;
  tuning?: string;
  preference?: FingeringPreference;
}

/**
 * Smart Fingering (เรียงนิ้วอัตโนมัติ): re-finger every note item that the user has not locked, keeping
 * locked notes (`fingerLocked`) as anchors. Notes are solved in time order; non-note items and the
 * item order are kept. Returns new items (unchanged items keep their identity).
 */
export function applySmartFingering(items: CompositionItem[], opts: SmartFingeringOptions = {}): CompositionItem[] {
  const tuning = resolveTuning(opts.instrument, opts.tuning);
  const isPhin = normalizeInstrument(opts.instrument) === 'phin';
  const noteIdx = items
    .map((it, i) => ({ it, i }))
    .filter((x): x is { it: NoteItem; i: number } => x.it.type === 'note')
    .sort((a, b) => (a.it.startMs ?? 0) - (b.it.startMs ?? 0) || a.i - b.i);
  const positions = solveFingering(
    noteIdx.map(({ it }) => fingeringInput(it, it.fingerLocked === true)),
    {
      open: tuning.open,
      maxFret: tuning.maxFret,
      phinFrets: isPhin,
      melodyStrings: melodyStringsFor(tuning.open),
      preference: opts.preference ?? 'auto',
    },
  );
  const next = [...items];
  noteIdx.forEach(({ it, i }, k) => {
    const pos = positions[k];
    if (!pos) return;
    if (it.stringIdx === pos.string - 1 && it.fret === pos.fret) return;
    // A locked note keeps its string; only a saved fret that no longer sounds its pitch is corrected.
    if (it.fingerLocked && it.stringIdx !== pos.string - 1) return;
    next[i] = { ...it, stringIdx: pos.string - 1, fret: pos.fret };
  });
  return next;
}

/** The string that plays `midi` with the lowest fret (closest playable when out of range). */
function defaultString(midi: number, open: Record<number, number>, maxFret: number, phin: boolean): number {
  const strings = Object.keys(open).map(Number);
  const playable = strings.filter((s) => {
    const f = fretForSemitones(midi - open[s], phin);
    return Number.isFinite(f) && f >= 0 && f <= maxFret;
  });
  if (playable.length) {
    return playable.reduce((best, s) => (midi - open[s] < midi - open[best] ? s : best));
  }
  const top = semitonesForFret(maxFret, phin);
  const miss = (s: number) => {
    const semis = midi - open[s];
    return semis < 0 ? -semis : semis > top ? semis - top : 0.5;
  };
  return strings.reduce((best, s) => (miss(s) < miss(best) ? s : best));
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
  const beatOf = (ms: number) => Math.max(0, Math.floor(ms / beatMs + 1e-9));
  let maxBeat = Math.ceil(extraBeats);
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

/**
 * Convert Studio composition items into a Melodify sheet.
 *
 * Timed (`bpm > 0`): one bar grid of four beats, note onsets taken from
 * `startMs` when present and the running beat cursor otherwise.
 * Free-Time (`bpm` missing/0): sequential timing plus phrase lines.
 *
 * Chord items are kept in `sheet.chords` at the cursor position but never move it.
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
  const tuning = resolveTuning(opts.instrument, opts.tuning);
  const isPhin = normalizeInstrument(opts.instrument) === 'phin';
  const doPc = mod12(doMidi);
  const scale = MAJOR.map((k) => (doPc + k) % 12);

  interface Pending {
    item: NoteItem;
    startMs: number;
    endMs: number;
    seq: number;
  }

  const pending: Pending[] = [];
  const chords: BridgeChord[] = [];
  let cursorMs = 0;
  let maxEndMs = 0;

  items.forEach((item, seq) => {
    // Chords float above the next note; advancing the cursor would push every
    // following note into a phantom rest slot.
    if (item.type === 'chord') {
      const chord = item as ChordItem;
      chords.push({
        id: chord.id,
        chord: chord.chord,
        dur: Number.isFinite(chord.dur) ? chord.dur : 1,
        startMs: cursorMs,
      });
      return;
    }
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
    cursorMs = Math.max(cursorMs + stepMs, endMs);
    maxEndMs = Math.max(maxEndMs, endMs);
  });

  // Chronological order keeps bars, lines and playhead anchors sane.
  const ordered = [...pending].sort((a, b) => a.startMs - b.startMs || a.seq - b.seq);

  // One phrase-level solve: explicit strings (user edits, saved fingerings) are fixed points and the
  // remaining notes are fingered around them instead of greedily, note by note.
  const solved = solveFingering(
    ordered.map((p) => fingeringInput(p.item, true)),
    {
      open: tuning.open,
      maxFret: tuning.maxFret,
      phinFrets: isPhin,
      melodyStrings: melodyStringsFor(tuning.open),
      preference: opts.fingeringPref ?? 'auto',
    },
  );

  const notes: BridgeMappedNote[] = ordered.map((p, index) => {
    const it = p.item;
    const rel = it.midi - doMidi;
    const octave = Math.floor(rel / 12);
    const degree = mod12(rel);
    const syllable = SOLF[degree];
    const thai = formatThaiOctave(syllable, octave);
    const tag = it.tag ?? null;
    const explicitString = typeof it.stringIdx === 'number' ? it.stringIdx + 1 : null;
    const pos = solved[index];
    const string = explicitString ?? pos?.string ?? defaultString(it.midi, tuning.open, tuning.maxFret, isPhin);
    const semis = it.midi - (tuning.open[string] ?? Number.NaN);
    // A saved fret is trusted only while it still sounds this pitch (older phin saves counted semitones).
    const storedOk = typeof it.fret === 'number' && semitonesForFret(it.fret, isPhin) === semis;
    const fretRaw = storedOk
      ? (it.fret as number)
      : pos && pos.string === string
        ? pos.fret
        : fretForSemitones(semis, isPhin);
    const fret = Number.isFinite(fretRaw) ? fretRaw : null;
    const matchesFingering = pos?.string === string && pos.fret === fret;
    return {
      index,
      start_ms: p.startMs,
      end_ms: p.endMs,
      midi: it.midi,
      confidence: 1,
      tag,
      degree,
      octave,
      syllable,
      text: thai + (tag ? `(${tag})` : ''),
      inScale: true,
      string,
      fret,
      box: matchesFingering ? pos.box : null,
      finger: matchesFingering ? pos.finger : null,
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
  'compositionItems' | 'bpm' | 'musicalKey' | 'instrument' | 'tuning' | 'strings'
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
  });
}

/* -------------------------------------------------------------------------- */
/* Standard Thai 8-room × 4-subbeat grid                                       */
/* -------------------------------------------------------------------------- */

export interface ThaiRoomCell {
  /** Syllable with octave mark, or "." for a silent/held subbeat. */
  text: string;
  /** Index into `sheet.notes`, or null for a silent subbeat. */
  noteIndex: number | null;
}

export interface ThaiRoom {
  tokens: ThaiRoomCell[];
}

/** Rows of exactly 8 rooms; each room holds 4 subbeat cells. */
export type Thai8RoomGrid = ThaiRoom[][];

const dot = (): ThaiRoomCell => ({ text: '.', noteIndex: null });

function emptyRoom(): ThaiRoom {
  return { tokens: [dot(), dot(), dot(), dot()] };
}

function cellText(note: BridgeMappedNote): string {
  // Octave marks sit on the base consonant, ahead of any accidental.
  return formatThaiOctave(note.syllable, note.octave);
}

/**
 * Build the standard Thai 8-room × 4-subbeat table (โน้ตเพลงไทย / ลายพิณ 8 ห้องต่อแถว).
 *
 * Timed sheets bucket note onsets into their room by beat and into one of four
 * subbeats by fractional position; Free-Time sheets pack notes sequentially
 * (two subbeats per beat). Every row is padded to exactly 8 rooms.
 */
export function buildThai8RoomGrid(sheet: BridgeSheet): Thai8RoomGrid {
  const rooms: ThaiRoom[] = [];

  if (sheet.bars && sheet.bars.length) {
    const bpm = sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 108;
    const defaultBeatMs = 60000 / bpm;
    sheet.bars.forEach((bar, bIdx) => {
      const nextBar = sheet.bars?.[bIdx + 1];
      const barDur = nextBar
        ? Math.max(200, nextBar.startMs - bar.startMs)
        : Math.max(200, defaultBeatMs * Math.max(1, bar.cells.length));
      const beatDur = barDur / Math.max(1, bar.cells.length);
      bar.cells.forEach((cell, beatIdx) => {
        const tokens = [dot(), dot(), dot(), dot()];
        const beatStart = bar.startMs + beatIdx * beatDur;
        const notes = cell.notes
          .map((ni) => sheet.notes[ni])
          .filter((n): n is BridgeMappedNote => Boolean(n));
        if (notes.length === 1) {
          const n = notes[0];
          const frac = Math.max(0, Math.min(0.99, (n.start_ms - beatStart) / beatDur));
          const pos = frac < 0.25 ? 3 : Math.min(3, Math.floor(frac * 4));
          tokens[pos] = { text: cellText(n), noteIndex: n.index };
        } else if (notes.length === 2) {
          tokens[1] = { text: cellText(notes[0]), noteIndex: notes[0].index };
          tokens[3] = { text: cellText(notes[1]), noteIndex: notes[1].index };
        } else if (notes.length === 3) {
          for (let k = 0; k < 3; k++) {
            tokens[k + 1] = { text: cellText(notes[k]), noteIndex: notes[k].index };
          }
        } else if (notes.length >= 4) {
          for (let k = 0; k < 4; k++) {
            tokens[k] = { text: cellText(notes[k]), noteIndex: notes[k].index };
          }
        }
        rooms.push({ tokens });
      });
    });
  } else {
    const bpm = sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 108;
    const beatMs = 60000 / bpm;
    const ordered = [...sheet.notes].sort((a, b) => a.start_ms - b.start_ms || a.index - b.index);
    const subbeats: ThaiRoomCell[] = [];
    for (const n of ordered) {
      const beats = Math.max(0.5, (n.end_ms - n.start_ms) / beatMs);
      const steps = Math.max(1, Math.round(beats * 2));
      for (let k = 0; k < steps - 1; k++) subbeats.push(dot());
      subbeats.push({ text: cellText(n), noteIndex: n.index });
    }
    const totalRooms = Math.max(THAI_ROOMS_PER_ROW, Math.ceil(subbeats.length / THAI_SUBBEATS_PER_ROOM));
    for (let r = 0; r < totalRooms; r++) {
      const tokens: ThaiRoomCell[] = [];
      for (let s = 0; s < THAI_SUBBEATS_PER_ROOM; s++) {
        tokens.push(subbeats[r * THAI_SUBBEATS_PER_ROOM + s] ?? dot());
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
