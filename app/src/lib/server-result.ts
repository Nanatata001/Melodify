/**
 * Turn a worker TranscriptionResult (millisecond events with MIDI pitch) into the app's beat-based
 * notes, plus the key/tuning context the score needs. Follows web/src/notemapper/mapper.ts.
 */
import type { PitchContourEvent, TranscriptionResult } from './api';
import { nextNoteId, setScoreContext, type Instrument, type Note } from './music';
import { assignStrings } from './strings';
import { normalizeBeatTimes } from './time-map';

/** web/src/sheetview.ts thresholds */
const UNSURE = 0.35;
export const LEGATO_UNSURE = 0.70;
export const TREMOLO_UNSURE = 0.70;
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

/**
 * Tremolo stroke rate in Hz: the worker's tremolo_rate_hz, else tremolo_strokes over the note's
 * length, else undefined (the player then uses its 12 Hz default).
 */
export function tremoloRateOf(e: PitchContourEvent): number | undefined {
  if (typeof e.tremolo_rate_hz === 'number' && Number.isFinite(e.tremolo_rate_hz) && e.tremolo_rate_hz > 0) {
    return e.tremolo_rate_hz;
  }
  const durSec = (e.end_ms - e.start_ms) / 1000;
  const strokes = e.tremolo_strokes;
  if (typeof strokes === 'number' && Number.isFinite(strokes) && strokes > 0 && durSec > 0) {
    return Math.round((strokes / durSec) * 10) / 10;
  }
  return undefined;
}

export type Converted = {
  notes: Note[];
  bpm: number;
  bars: number;
  doMidi: number;
  tuningKey: string;
  scale: number[];
  beatTimesMs?: number[];
};

/** Map real time onto a beat grid, interpolating across tempo changes. */
function mappedBeat(ms: number, beats: readonly number[] | undefined, fallbackBeatMs: number): number {
  if (!beats || beats.length < 2) return ms / fallbackBeatMs;
  const source = beats;
  if (source.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= source[i - 1]))) return ms / fallbackBeatMs;
  // Extend the first interval backwards so notes before the first detected anchor do not collapse together.
  if (beats[0] > 0) {
    const step = beats[1] - beats[0];
    const count = Math.ceil(beats[0] / step);
    if (count > 512) return ms / fallbackBeatMs;
    beats = [...Array.from({ length: count }, (_, i) => beats![0] - (count - i) * step), ...beats];
  }
  let lo = 0, hi = beats.length - 1;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (beats[mid] <= ms) lo = mid; else hi = mid;
  }
  if (ms < beats[0]) lo = 0;
  else if (ms >= beats[beats.length - 1]) lo = beats.length - 2;
  return Math.max(0, lo + (ms - beats[lo]) / (beats[lo + 1] - beats[lo]));
}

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
  const q = (ms: number) => Math.round(mappedBeat(ms, res.beat_times_ms, beatMs) * 4) / 4;
  const notes: Note[] = events.map((e) => {
    const beat = q(e.start_ms);
    const dur = Math.max(0.25, q(e.end_ms) - beat);
    const m = e.legato_marker;
    const tag = m === 'h' || m === 'p' || m === 's' ? m : null;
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
    if (e.tremolo) {
      note.tremolo = true;
      const tremByUser = e.tremolo_source === 'user';
      note.tremoloBy = tremByUser ? 'user' : 'ai';
      if (!tremByUser && (e.tremolo_confidence ?? 1) < TREMOLO_UNSURE) {
        note.tremoloUnsure = true;
      }
      const rate = tremoloRateOf(e);
      if (rate !== undefined) note.tremoloRateHz = rate;
    }
    if (typeof e.legato_group_id === 'number' && Number.isFinite(e.legato_group_id)) {
      note.legatoGroupId = e.legato_group_id;
    }
    if (e.legato_cluster) {
      note.legatoCluster = true;
    }
    return note;
  });

  // Anchor quantization for rapid legato clusters (2..4 contiguous notes sharing legatoGroupId):
  // pack all m notes inside n_0's quarter-beat slot while preserving a sustained landing note
  // and keeping real startMs/endMs strictly monotonic for buildTimeMap.
  for (let i = 0; i < notes.length; ) {
    const first = notes[i];
    if (!first.legatoCluster || first.legatoGroupId === undefined) {
      i++;
      continue;
    }
    const gid = first.legatoGroupId;
    let j = i + 1;
    while (j < notes.length && notes[j].legatoCluster && notes[j].legatoGroupId === gid) j++;
    const m = j - i;
    if (m < 2 || m > 4) {
      // a lone member (group split by another voice) or a long chain is not a compact cluster:
      // keep its legato group but draw it at normal width
      for (let k = i; k < j; k++) delete notes[k].legatoCluster;
    } else {
      const beat0 = first.beat;
      const step = 0.25 / m;
      for (let k = 0; k < m; k++) {
        const cur = notes[i + k];
        cur.beat = beat0 + k * step;
        if (k > 0) {
          const prev = notes[i + k - 1];
          const prevStart = prev.startMs ?? 0;
          const nextStart = Math.max(cur.startMs ?? 0, prevStart + 1);
          cur.startMs = nextStart;
          if (prev.endMs !== undefined && prev.endMs > nextStart) {
            prev.endMs = Math.max(prevStart + 1, nextStart);
          }
          cur.endMs = Math.max(cur.endMs ?? nextStart + 1, nextStart + 1);
        }
        if (k < m - 1) {
          cur.dur = step;
        } else {
          const lastEndMs = cur.endMs ?? events[i + k].end_ms;
          cur.dur = Math.max(step, q(lastEndMs) - cur.beat);
        }
      }
    }
    i = j;
  }

  // Packing moves cluster notes to earlier beats, which can pass a note of another voice: restore
  // beat order (stable, so equal beats keep their onset order) before strings and the sheet see it.
  notes.sort((a, b) => a.beat - b.beat);

  // one Viterbi pass over the phrase: few hand moves, h/p stay on one string
  const strings = assignStrings(notes);
  notes.forEach((n, i) => {
    n.s = strings[i];
  });
  const lastBeat = notes.reduce((m, n) => Math.max(m, n.beat + n.dur), 0);
  return { notes, bpm, bars: Math.max(1, Math.ceil(lastBeat / 4)), doMidi, tuningKey, scale, beatTimesMs: normalizeBeatTimes(res.beat_times_ms) };
}
