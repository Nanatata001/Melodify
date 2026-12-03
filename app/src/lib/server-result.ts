/**
 * Turn a worker TranscriptionResult (millisecond events with MIDI pitch) into the app's beat-based
 * notes, plus the key/tuning context the score needs. Follows web/src/notemapper/mapper.ts.
 */
import type { PitchContourEvent, TranscriptionResult } from './api';
import { nextNoteId, setScoreContext, type Instrument, type Note } from './music';
import { assignStrings } from './strings';

/** web/src/sheetview.ts thresholds */
const UNSURE = 0.35;
const LEGATO_UNSURE = 0.5;
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const PENTA = [9, 0, 2, 4, 7];
const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** ด pitch class per instrument/lai (profiles/*.json "do"); null = detect from the notes. */
function laiDoPc(instrument: Instrument, lai: string): number | null {
  if (lai === 'yai') return 0; // C
  if (lai === 'noi') return 10; // Bb
  return instrument === 'phin' ? 0 : null;
}

export function tuningKeyFor(instrument: Instrument, lai: string, tuning?: string): string {
  if (instrument === 'phin') return lai === 'noi' ? 'phin:noi' : 'phin:yai';
  return `guitar:${tuning === 'drop_d' || tuning === 'eb' ? tuning : tuning === 'standard' || (!tuning && lai === 'auto') ? 'standard' : 'phin'}`;
}

/** Pick ด so the notes fit a major scale best, duration-weighted (mapper.detectDoPc). */
export function detectDoPc(events: PitchContourEvent[]): number {
  const hist = new Array<number>(12).fill(0);
  for (const e of events) hist[mod12(e.midi_pitch)] += Math.max(50, e.end_ms - e.start_ms) * (e.confidence || 1);
  let best = 0;
  let bestScore = -Infinity;
  for (let d = 0; d < 12; d++) {
    const inScale = MAJOR.reduce((s, k) => s + hist[(d + k) % 12], 0);
    const score = inScale + 0.3 * hist[d] + 0.2 * hist[(d + 9) % 12];
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Octave of ด that keeps most notes in the middle octave (mapper.chooseDoMidi). */
export function chooseDoMidi(midis: number[], doPc: number): number {
  if (!midis.length) return 60 + mod12(doPc - 60);
  let best = 60;
  let bestCost = Infinity;
  for (let b = 24 + doPc; b <= 96; b += 12) {
    const cost = midis.reduce((c, m) => c + Math.abs(Math.floor((m - b) / 12)), 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = b;
    }
  }
  return best;
}

export type Converted = {
  notes: Note[];
  bpm: number;
  bars: number;
  doMidi: number;
  tuningKey: string;
  scale: number[];
};

export function convertResult(res: TranscriptionResult, instrument: Instrument, lai: string, tuning?: string, capo = 0): Converted {
  const events = [...res.events].sort((a, b) => a.start_ms - b.start_ms || a.midi_pitch - b.midi_pitch);
  const bpm = res.estimated_bpm && res.estimated_bpm > 30 && res.estimated_bpm < 300 ? Math.round(res.estimated_bpm) : 72;
  const fixed = laiDoPc(instrument, lai);
  const doPc = fixed ?? detectDoPc(events);
  const doMidi = chooseDoMidi(events.map((e) => e.midi_pitch), doPc);
  const tuningKey = tuningKeyFor(instrument, lai, tuning);
  const scale = fixed === null ? MAJOR : PENTA;
  // String choice depends on the tuning, so point the helpers at it before assigning strings.
  setScoreContext({ instrument, capo, doMidi, tuningKey, scale });

  const beatMs = 60000 / bpm;
  // Beats only place notes on the sheet (quarter beats, at least a quarter long). Playback and the
  // highlight use the real start_ms/end_ms kept on each note (SYNC-HP-PLAN Q1).
  const q = (ms: number) => Math.round((ms / beatMs) * 4) / 4;
  const notes: Note[] = events.map((e) => {
    const beat = q(e.start_ms);
    const dur = Math.max(0.25, q(e.end_ms) - beat);
    const m = e.legato_marker;
    const tag = m === 'h' || m === 'p' ? m : null;
    const vib = m === '~';
    const byUser = e.legato_source === 'user';
    const guess = Boolean(m && !byUser && typeof e.legato_confidence === 'number' && e.legato_confidence < LEGATO_UNSURE);
    const note: Note = {
      id: nextNoteId(), midi: e.midi_pitch, beat, dur, tag, tagUnsure: Boolean(tag) && guess, unsure: e.confidence < UNSURE, s: 1,
      startMs: Math.max(0, e.start_ms), endMs: Math.max(e.start_ms + 1, e.end_ms),
    };
    if (vib) {
      note.vib = true;
      if (guess) note.vibUnsure = true;
    }
    if (m) note.tagBy = byUser ? 'user' : 'ai';
    if (e.part != null) note.part = e.part;
    if (e.voice_role) note.voiceRole = e.voice_role;
    return note;
  });
  // one Viterbi pass over the phrase: few hand moves, h/p stay on one string
  const strings = assignStrings(notes);
  notes.forEach((n, i) => {
    n.s = strings[i];
  });
  const lastBeat = notes.reduce((m, n) => Math.max(m, n.beat + n.dur), 0);
  return { notes, bpm, bars: Math.max(1, Math.ceil(lastBeat / 4)), doMidi, tuningKey, scale };
}
