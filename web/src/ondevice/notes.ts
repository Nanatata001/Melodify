/**
 * Posteriorgram -> note events, a line-by-line port of basic_pitch.note_creation
 * (output_to_notes_polyphonic with infer_onsets + melodia_trick, and get_pitch_bends).
 */
import type { Mat } from "./dsp";
import { N_CONTOUR_BINS } from "./model";

export const MIDI_OFFSET = 21;
const MAX_FREQ_IDX = 87;
const ENERGY_TOL = 11;

export interface Note {
  start: number; // frame
  end: number; // frame, exclusive
  pitch: number; // MIDI
  amp: number;
  bends: number[] | null;
  tag: "h" | "p" | "~" | null;
  legatoConf?: number | null;
  pair?: boolean;
  paired?: boolean;
}

function inferOnsets(onsets: Mat, frames: Mat): Float64Array {
  const { rows, cols } = frames;
  const f = frames.data;
  const diff = new Float64Array(rows * cols);
  let maxDiff = 0;
  let maxOnset = 0;
  for (let i = 0; i < onsets.data.length; i++) maxOnset = Math.max(maxOnset, onsets.data[i]);
  for (let t = 2; t < rows; t++) {
    for (let c = 0; c < cols; c++) {
      const v = f[t * cols + c];
      const d1 = v - f[(t - 1) * cols + c];
      const d2 = v - f[(t - 2) * cols + c];
      const d = Math.max(0, Math.min(d1, d2));
      diff[t * cols + c] = d;
      if (d > maxDiff) maxDiff = d;
    }
  }
  const out = new Float64Array(rows * cols);
  const scale = maxDiff > 0 ? maxOnset / maxDiff : 0;
  for (let i = 0; i < out.length; i++) out[i] = Math.max(onsets.data[i], diff[i] * scale);
  return out;
}

function meanCol(m: Mat, r0: number, r1: number, c: number): number {
  let s = 0;
  for (let r = r0; r < r1; r++) s += m.data[r * m.cols + c];
  return r1 > r0 ? s / (r1 - r0) : NaN;
}

export function outputToNotes(
  frames: Mat,
  onsetsIn: Mat,
  onsetThresh: number,
  frameThresh: number,
  minNoteLen: number,
): { start: number; end: number; pitch: number; amp: number }[] {
  const n = frames.rows;
  const cols = frames.cols;
  const onsets = inferOnsets(onsetsIn, frames);

  // strict local maxima along time (scipy argrelmax axis=0; edges never count)
  const peaks: [number, number][] = [];
  for (let t = 1; t < n - 1; t++) {
    for (let c = 0; c < cols; c++) {
      const v = onsets[t * cols + c];
      if (v > onsets[(t - 1) * cols + c] && v > onsets[(t + 1) * cols + c] && v >= onsetThresh) peaks.push([t, c]);
    }
  }
  const remaining = Float64Array.from(frames.data);
  const zero3 = (t: number, c: number) => {
    remaining[t * cols + c] = 0;
    if (c < MAX_FREQ_IDX) remaining[t * cols + c + 1] = 0;
    if (c > 0) remaining[t * cols + c - 1] = 0;
  };
  const events: { start: number; end: number; pitch: number; amp: number }[] = [];

  for (let p = peaks.length - 1; p >= 0; p--) {
    const [start, c] = peaks[p];
    if (start >= n - 1) continue;
    let i = start + 1;
    let k = 0;
    while (i < n - 1 && k < ENERGY_TOL) {
      if (remaining[i * cols + c] < frameThresh) k++;
      else k = 0;
      i++;
    }
    i -= k;
    if (i - start <= minNoteLen) continue;
    for (let t = start; t < i; t++) zero3(t, c);
    events.push({ start, end: i, pitch: c + MIDI_OFFSET, amp: meanCol(frames, start, i, c) });
  }

  // melodia trick. Cells only ever drop to 0, so walking the cells above threshold in
  // (value desc, index asc) order visits the same argmax sequence as numpy's loop.
  const order: number[] = [];
  for (let i = 0; i < remaining.length; i++) if (remaining[i] > frameThresh) order.push(i);
  const val = Float64Array.from(remaining);
  order.sort((a, b) => val[b] - val[a] || a - b);
  for (const idx of order) {
    if (!(remaining[idx] > frameThresh)) continue;
    const mid = Math.floor(idx / cols);
    const c = idx % cols;
    remaining[idx] = 0;
    let i = mid + 1;
    let k = 0;
    while (i < n - 1 && k < ENERGY_TOL) {
      if (remaining[i * cols + c] < frameThresh) k++;
      else k = 0;
      zero3(i, c);
      i++;
    }
    const iEnd = i - 1 - k;
    i = mid - 1;
    k = 0;
    while (i > 0 && k < ENERGY_TOL) {
      if (remaining[i * cols + c] < frameThresh) k++;
      else k = 0;
      zero3(i, c);
      i--;
    }
    const iStart = i + 1 + k;
    if (iEnd - iStart <= minNoteLen) continue;
    events.push({ start: iStart, end: iEnd, pitch: c + MIDI_OFFSET, amp: meanCol(frames, iStart, iEnd, c) });
  }
  return events;
}

const TOL = 25;
const GAUSS = Array.from({ length: TOL * 2 + 1 }, (_, i) => Math.exp(-0.5 * ((i - TOL) / 5) ** 2));

/** Per-frame bend in 1/3 semitones from the contour head (get_pitch_bends). */
export function pitchBends(contour: Mat, start: number, end: number, pitch: number): number[] {
  const fi = Math.round(3 * (pitch - MIDI_OFFSET));
  const fs = Math.max(fi - TOL, 0);
  const fe = Math.min(N_CONTOUR_BINS, fi + TOL + 1);
  const g0 = Math.max(0, TOL - fi);
  const shift = TOL - g0;
  const out: number[] = [];
  for (let t = start; t < end; t++) {
    let best = -Infinity;
    let arg = 0;
    for (let c = fs; c < fe; c++) {
      const v = contour.data[t * contour.cols + c] * GAUSS[g0 + c - fs];
      if (v > best) {
        best = v;
        arg = c - fs;
      }
    }
    out.push(arg - shift);
  }
  return out;
}
