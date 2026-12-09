/**
 * Real time ↔ sheet beats for one section (docs/plans/SYNC-HP-PLAN.md, "กติกาที่ทุกส่วนต้องตรงกัน").
 *
 * - Every note plays at its real startMs/endMs; old local data without them falls back to
 *   beat × 60000 / bpm.
 * - ms ↔ beat is piecewise linear through (0,0), (beat, startMs) of each note and
 *   (totalBeats, durationMs), keeping only points that move forward in both axes.
 * - Sounding note at t: startMs <= t < endMs, latest start wins. Playhead while playing: startMs of
 *   the latest note with startMs <= t (0 before the first note).
 * Pure functions, no React.
 */
import type { Note } from './music';

export const msPerBeat = (bpm: number) => 60000 / Math.max(1, bpm);
export const noteStartMs = (n: Pick<Note, 'beat' | 'startMs'>, bpm: number) => n.startMs ?? n.beat * msPerBeat(bpm);
export const noteEndMs = (n: Pick<Note, 'beat' | 'dur' | 'endMs' | 'startMs'>, bpm: number) => {
  const end = n.endMs ?? (n.beat + n.dur) * msPerBeat(bpm);
  return Math.max(end, noteStartMs(n, bpm) + 1);
};

/** Length of the section timeline: the sheet length or the last note end, whichever is later. */
export function sectionDurationMs(notes: Note[], bpm: number, totalBeats: number): number {
  let d = totalBeats * msPerBeat(bpm);
  for (const n of notes) d = Math.max(d, noteEndMs(n, bpm));
  return d;
}

export type Span = { id: number; beat: number; startMs: number; endMs: number };

export type TimeMap = {
  bpm: number;
  totalBeats: number;
  durationMs: number;
  /** monotonic anchors, same length */
  beats: number[];
  ms: number[];
  /** notes sorted by startMs */
  spans: Span[];
  usesBeatGrid?: boolean;
};

/** Validate and extend a detected grid to include the beginning of the recording. */
export function normalizeBeatTimes(beats?: readonly number[]): number[] | undefined {
  if (!beats || beats.length < 2 || beats.length > 10000 || beats.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= beats[i - 1]))) return undefined;
  if (beats[0] <= 0) return [...beats];
  const step = beats[1] - beats[0], count = Math.ceil(beats[0] / step);
  if (count > 512) return undefined;
  return [...Array.from({ length: count }, (_, i) => beats[0] - (count - i) * step), ...beats];
}

export function buildTimeMap(notes: Note[], bpm: number, totalBeats: number, beatTimesMs?: readonly number[]): TimeMap {
  const grid = normalizeBeatTimes(beatTimesMs);
  const durationMs = grid
    ? Math.max(0, ...notes.map(n => noteEndMs(n, bpm)), grid[Math.min(totalBeats, grid.length - 1)] + Math.max(0, totalBeats - grid.length + 1) * (grid[grid.length - 1] - grid[grid.length - 2]))
    : sectionDurationMs(notes, bpm, totalBeats);
  const spans: Span[] = notes
    .map((n) => ({ id: n.id, beat: n.beat, startMs: noteStartMs(n, bpm), endMs: noteEndMs(n, bpm) }))
    .sort((a, b) => a.startMs - b.startMs || a.beat - b.beat);
  const beats = grid ? grid.map((_, i) => i) : [0];
  const ms = grid ? [...grid] : [0];
  const byBeat = [...spans].sort((a, b) => a.beat - b.beat || a.startMs - b.startMs);
  const push = (b: number, m: number) => {
    // strictly forward in both axes; points that go back are skipped
    if (b > beats[beats.length - 1] + 1e-9 && m > ms[ms.length - 1] + 1e-9) {
      beats.push(b);
      ms.push(m);
    }
  };
  // A note on beat 0 that sounds a little after 0 ms anchors beat 0 at its real time, so the sheet
  // line meets it exactly; time before it maps to beat 0.
  if (!grid) {
    if (byBeat.length && byBeat[0].beat <= 1e-9 && byBeat[0].startMs > 0) ms[0] = byBeat[0].startMs;
    for (const s of byBeat) push(s.beat, s.startMs);
    push(totalBeats, durationMs);
  }
  return { bpm, totalBeats, durationMs, beats, ms, spans, usesBeatGrid: !!grid };
}

/** Linear interpolation over monotonic xs → ys; outside the range, extend with `slope` (y per x). */
function interp(xs: number[], ys: number[], x: number, slope: number): number {
  const n = xs.length;
  if (n === 1 || x <= xs[0]) return ys[0] + (x - xs[0]) * slope;
  if (x >= xs[n - 1]) return ys[n - 1] + (x - xs[n - 1]) * slope;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

export const beatToMs = (m: TimeMap, beat: number) => interp(m.beats, m.ms, beat, m.usesBeatGrid && m.beats.length > 1 ? (m.ms[m.ms.length - 1] - m.ms[m.ms.length - 2]) / (m.beats[m.beats.length - 1] - m.beats[m.beats.length - 2]) : msPerBeat(m.bpm));
export const msToBeat = (m: TimeMap, ms: number) => Math.max(0, interp(m.ms, m.beats, ms, m.usesBeatGrid && m.beats.length > 1 ? (m.beats[m.beats.length - 1] - m.beats[m.beats.length - 2]) / (m.ms[m.ms.length - 1] - m.ms[m.ms.length - 2]) : 1 / msPerBeat(m.bpm)));

/** index of the last span with startMs <= t, -1 if none */
function lastStarted(m: TimeMap, t: number): number {
  let lo = 0;
  let hi = m.spans.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (m.spans[mid].startMs <= t) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at;
}

/** The note sounding at t: startMs <= t < endMs, latest start wins; undefined if none. */
export function noteAtMs(m: TimeMap, t: number): Span | undefined {
  for (let i = lastStarted(m, t); i >= 0; i--) if (t < m.spans[i].endMs) return m.spans[i];
  return undefined;
}

/** Latest note with startMs <= t (undefined before the first note). */
export function onsetSpanAt(m: TimeMap, t: number): Span | undefined {
  const i = lastStarted(m, t);
  return i >= 0 ? m.spans[i] : undefined;
}

/** Playhead while playing: startMs of the latest note with startMs <= t, else 0. */
export const headMsAt = (m: TimeMap, t: number) => onsetSpanAt(m, t)?.startMs ?? 0;

/** Quarter-beat beat for a time (used after a fine ms nudge). */
export const quarterBeatAt = (m: TimeMap, t: number) => Math.max(0, Math.round(msToBeat(m, t) * 4) / 4);
