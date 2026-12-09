/**
 * Score bridge: the adapter between the Studio's flat `CompositionItem[]`
 * timeline and Melodify's authoritative Thai solfège `Sheet`.
 *
 * `compositionItemsToSheet` produces a sheet that the existing renderers
 * (`renderTabSheet`, `renderDoc`, `toDocx`, `toText`) understand, while
 * `sheetToCompositionItems` turns an edited sheet back into composition items.
 * `syncProjectSheet` is the cheap "is the cached sheet still valid?" entry point.
 */
import { SOLFEGE, assignStrings, layoutBars, type MappedNote, type Sheet, type SheetBar } from "../notemapper/mapper";
import { PROFILES, type InstrumentProfile } from "../notemapper/profile";
import { mod12 } from "../notemapper/pitch";
import type { CompositionItem, StudioProject } from "./types";

/** A mapped note plus the fields the bridge adds (ignored by the renderers). */
export interface BridgeMappedNote extends MappedNote {
  /** Thai solfège syllable with its octave mark, e.g. "ด" or "ล,". */
  thai: string;
  /** Composition items are always trusted edits, never uncertain AI guesses. */
  unsure: boolean;
}

export interface CompositionItemsToSheetOptions {
  bpm?: number;
  doMidi?: number;
  instrument?: string;
  tuning?: string;
  strings?: number;
  /** Studio key (`C_major`, `D_minor`, …) so Thai solfège follows the key. */
  musicalKey?: string;
  beatTimesMs?: number[];
}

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

type NoteItem = Extract<CompositionItem, { type: "note" }>;

/** Durations the rhythm editor snaps to, in beats. */
const COMMON_DURATIONS = [0.25, 0.5, 1, 1.5, 2, 4] as const;
/** Distance (in beats) within which a raw duration snaps to a common one. */
const SNAP_TOLERANCE = 0.15;
/** A free-time phrase breaks on silences longer than this. */
const FREE_TIME_GAP_MS = 1200;
/** Max notes per free-time line (matches the NoteMapper layout). */
const FREE_TIME_LINE_MAX = 16;
const MAJOR = [0, 2, 4, 5, 7, 9, 11] as const;

const octaveMarks = (octave: number): string =>
  octave > 0 ? "'".repeat(octave) : octave < 0 ? ",".repeat(-octave) : "";

/**
 * Thai solfège of a MIDI pitch relative to ด (`doMidi`), with the octave marks
 * used across the app (`'` = one octave up, `,` = one octave down).
 */
export function noteToThai(midi: number, doMidi = 60): string {
  const rel = Math.round(midi) - doMidi;
  return SOLFEGE[mod12(rel)] + octaveMarks(Math.floor(rel / 12));
}

function resolveProfile(instrument?: string): InstrumentProfile {
  if (instrument && PROFILES[instrument]) return PROFILES[instrument];
  return PROFILES.phin;
}

const TUNING_ALIASES: Record<string, string> = {
  Am: "yai",
  Gm: "noi",
};

function resolveTuningId(profile: InstrumentProfile, tuning?: string): string {
  if (tuning && profile.tunings[tuning]) return tuning;
  if (tuning && TUNING_ALIASES[tuning] && profile.tunings[TUNING_ALIASES[tuning]]) return TUNING_ALIASES[tuning];
  return profile.lai[profile.default_lai]?.tuning ?? Object.keys(profile.tunings)[0];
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
function buildBars(notes: { index: number; start_ms: number }[], bpm: number, extraBeats: number): SheetBar[] {
  const beatMs = 60000 / bpm;
  const beatsPerBar = 4;
  const beatOf = (ms: number) => Math.max(0, Math.floor(ms / beatMs + 1e-9));
  let maxBeat = Math.ceil(extraBeats);
  for (const n of notes) maxBeat = Math.max(maxBeat, beatOf(n.start_ms) + 1);
  const nBars = Math.max(1, Math.ceil(maxBeat / beatsPerBar));
  const bars: SheetBar[] = [];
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
function freeTimeLines(notes: MappedNote[]): number[][] {
  const lines: number[][] = [];
  let cur: number[] = [];
  notes.forEach((n, i) => {
    if (cur.length && (n.start_ms - notes[i - 1].end_ms > FREE_TIME_GAP_MS || cur.length >= FREE_TIME_LINE_MAX)) {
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
 */
export function compositionItemsToSheet(items: CompositionItem[], opts: CompositionItemsToSheetOptions = {}): Sheet {
  const bpm = typeof opts.bpm === "number" && Number.isFinite(opts.bpm) && opts.bpm > 0 ? opts.bpm : 0;
  const timed = bpm > 0;
  const beatMs = timed ? 60000 / bpm : 60000 / 108; // free-time reference pulse
  const keyDo = doMidiForKey(opts.musicalKey);
  const doMidi = Number.isFinite(opts.doMidi)
    ? Math.round(opts.doMidi as number)
    : keyDo ?? 60;
  const profile = resolveProfile(opts.instrument);
  const tuningId = resolveTuningId(profile, opts.tuning);
  const doPc = mod12(doMidi);
  const scale = MAJOR.map((k) => (doPc + k) % 12);

  interface Pending {
    item: NoteItem;
    startMs: number;
    endMs: number;
    seq: number;
  }

  const pending: Pending[] = [];
  let cursorMs = 0;
  let maxEndMs = 0;

  items.forEach((item, seq) => {
    // Chords are annotation items floating above the next note; they must not
    // advance the beat cursor or they push every following note into a phantom
    // rest slot.
    if (item.type === "chord") return;
    const durBeats = Math.max(0.05, Number.isFinite(item.dur) ? item.dur : 1);
    const stepMs = durBeats * beatMs;
    const startRaw = item.startMs;
    const endRaw = item.endMs;
    const hasStart = typeof startRaw === "number" && Number.isFinite(startRaw);
    const startMs = hasStart ? Math.max(0, startRaw as number) : cursorMs;
    const endMs = typeof endRaw === "number" && Number.isFinite(endRaw) ? Math.max(startMs + 1, endRaw) : startMs + stepMs;
    if (item.type === "note") pending.push({ item, startMs, endMs, seq });
    cursorMs = Math.max(cursorMs + stepMs, endMs);
    maxEndMs = Math.max(maxEndMs, endMs);
  });

  // Chronological order keeps bars, lines and playhead anchors sane.
  const ordered = [...pending].sort((a, b) => a.startMs - b.startMs || a.seq - b.seq);

  // Only notes lacking an explicit position need the fingering solver.
  const needPos = ordered.filter((p) => p.item.stringIdx == null || p.item.fret == null);
  const posOf = new Map<object, { string: number; fret: number } | null>();
  if (needPos.length) {
    try {
      const solved = assignStrings(
        needPos.map((p) => ({ midi: p.item.midi, tag: p.item.tag ?? null, startMs: p.startMs })),
        profile,
        tuningId,
      );
      needPos.forEach((p, i) => posOf.set(p.item, solved[i]));
    } catch {
      needPos.forEach((p) => posOf.set(p.item, null));
    }
  }

  const notes: BridgeMappedNote[] = ordered.map((p, index) => {
    const it = p.item;
    const rel = it.midi - doMidi;
    const octave = Math.floor(rel / 12);
    const degree = mod12(rel);
    const syllable = SOLFEGE[degree];
    const thai = syllable + octaveMarks(octave);
    const tag = it.tag ?? null;
    const solved = posOf.get(it) ?? null;
    const string = typeof it.stringIdx === "number" ? it.stringIdx + 1 : (solved?.string ?? null);
    const fret = typeof it.fret === "number" ? it.fret : (solved?.fret ?? null);
    return {
      index,
      start_ms: p.startMs,
      end_ms: p.endMs,
      midi: it.midi,
      confidence: 1,
      tag,
      legatoConfidence: null,
      legatoSource: null,
      degree,
      octave,
      syllable,
      text: thai + (tag ? `(${tag})` : ""),
      inScale: true,
      string,
      fret,
      thai,
      unsure: false,
      ...(it.accent ? { accent: true } : {}),
    };
  });

  if (!timed) {
    return {
      doPc,
      doMidi,
      tuning: tuningId,
      scale,
      notes,
      bars: null,
      lines: freeTimeLines(notes),
      bpm: null,
    };
  }

  const beatGrid = opts.beatTimesMs;
  const bars = beatGrid?.length ? layoutBars(notes, bpm, { profile, lai: profile.default_lai, bpm, beatTimesMs: beatGrid }) : buildBars(notes, bpm, maxEndMs / beatMs);
  if (beatGrid && beatGrid.length >= 2) {
    const step = beatGrid[beatGrid.length - 1] - beatGrid[beatGrid.length - 2];
    if (Number.isFinite(step) && step > 0) {
      let last = bars[bars.length - 1].cells.at(-1)!.startMs;
      while (last + step < maxEndMs && bars.length < 10000) {
        const cells = Array.from({ length: 4 }, (_, i) => ({ notes: [] as number[], startMs: last + step * (i + 1) }));
        bars.push({ startMs: cells[0].startMs, cells });
        last = cells[3].startMs;
      }
    }
  }
  return {
    doPc,
    doMidi,
    tuning: tuningId,
    scale,
    notes,
    bars,
    lines: null,
    bpm,
    ...(beatGrid?.length ? { beatTimesMs: beatGrid } : {}),
  };
}

/**
 * Convert a sheet back into composition items: every note keeps `midi`,
 * 0-based `stringIdx`, `fret`, `tag` and its millisecond timing. Empty beats
 * inside the played range become one merged rest per silent run, so the
 * timeline round-trips without inventing trailing rests.
 */
export function sheetToCompositionItems(sheet: Sheet): CompositionItem[] {
  const bpm = typeof sheet.bpm === "number" && sheet.bpm > 0 ? sheet.bpm : 0;
  const beatMs = bpm > 0 ? 60000 / bpm : 60000 / 108;
  const entries: { item: CompositionItem; at: number; seq: number }[] = [];

  sheet.notes.forEach((n: MappedNote, i) => {
    const rawBeats = (n.end_ms - n.start_ms) / beatMs;
    const dur = bpm > 0 ? snapBeats(rawBeats) : 1;
    entries.push({
      at: n.start_ms,
      seq: i * 2,
      item: {
        id: `note_${i}`,
        type: "note",
        midi: n.midi,
        dur,
        stringIdx: typeof n.string === "number" ? n.string - 1 : undefined,
        fret: n.fret ?? undefined,
        tag: n.tag ?? null,
        ...(n.accent ? { accent: true } : {}),
        startMs: n.start_ms,
        endMs: n.end_ms,
      },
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
      const endMs = endIdx + 1 < cells.length ? cells[endIdx + 1].startMs : startMs + (endIdx - runStart + 1) * beatMs;
      const dur = bpm > 0 ? snapBeats((endMs - startMs) / beatMs) : 1;
      entries.push({
        at: startMs,
        seq: runStart * 2 + 1,
        item: { id: `rest_${runStart}`, type: "rest", dur, startMs, endMs },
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

function sheetMatchesProject(sheet: Sheet, project: StudioProject): boolean {
  const noteItems = project.compositionItems.filter((i): i is NoteItem => i.type === "note");
  if (sheet.notes.length !== noteItems.length) return false;
  const expectedBpm = project.bpm > 0 ? project.bpm : null;
  if ((sheet.bpm ?? null) !== expectedBpm) return false;
  return noteItems.every((item, i) => sheet.notes[i].midi === item.midi && (sheet.notes[i].tag ?? null) === (item.tag ?? null));
}

/**
 * The sheet a project should display: the cached one when it still describes
 * `compositionItems` exactly, otherwise a freshly bridged sheet.
 */
export function syncProjectSheet(project: StudioProject): Sheet {
  const cached = project.sheet;
  if (cached && sheetMatchesProject(cached, project)) return cached;
  return compositionItemsToSheet(project.compositionItems ?? [], {
    bpm: project.bpm,
    doMidi: cached?.doMidi,
    musicalKey: project.musicalKey,
    instrument: project.instrument,
    tuning: project.tuning ?? project.lai,
    strings: project.strings,
    // A user changing the global BPM deliberately replaces the inferred tempo map.
    beatTimesMs: cached?.bpm === project.bpm ? cached.beatTimesMs : undefined,
  });
}

