/**
 * On-device port of worker/melodify/pipeline.py (same steps, same settings, same order).
 * Keep the two in sync: eval/run.py --system web scores this file on the same clips.
 */
import type { PitchContourEvent, TranscriptionResult } from "../events";
import { noteNameToMidi } from "../notemapper/pitch";
import { semitonesAt } from "../notemapper/positions";
import { PROFILES } from "../notemapper/profile";
import { resample, stftMag, type Mat } from "./dsp";
import { beatTempo, fluxOnsetsWithEnv } from "./librosa";
import { frameTimes, runBasicPitch, SR, type ModelOutput, type ModelRunner } from "./model";
import { MIDI_OFFSET, outputToNotes, pitchBends, type Note } from "./notes";
import { legatoFeatures, predictLegato, validateLegatoModel, type LegatoModel } from "./legato-model";

const FPS = SR / 256;
const CONTOUR_BIAS_CENTS = 33.3;

export const DEFAULT_CONFIG = {
  tuning: true,
  drone_filter: true,
  melody_line: true,
  octave_fix: true,
  scale_snap: true,
  vibrato: true,
  legato: true,
  range_fold: true,
  onset_threshold: 0.5,
  frame_threshold: 0.3,
  min_note_ms: 60,
  tuning_min_cents: 15,
  key_offset: true,
  drone_together_ms: 60,
  drone_long_ms: 1200,
  cluster_ms: 50,
  jump_cost: 0.04,
  in_scale_bonus: 0.3,
  top_voice_bonus: 0.15,
  open_string_penalty: 0.3,
  struck_bonus: 0.3,
  octave_ratio: 0.5,
  snap_max_conf: 0.4,
  vibrato_max_ms: 140,
  flux_fmin: 1200,
  flux_delta: 0.22,
  flux_wait: 4,
  legato_window_ms: 40,
  legato_gap_ms: 40,
  model_onset_thresh: 0.3,
  legato_envelope: true,
  legato_hfc: false,
  legato_hfc_db: 3,
  legato_model: false,
  reattack_db: 2,
  legato_max_step_same_string: 5,
  protect_trills: true,
  trill_min_note_ms: 60,
  octave_pairs: false,
  pair_min_amp_ratio: 0.6,
  pair_min_frame: 0.3,
  pair_harmonic_check: true,
  pair_salience_ms: 70,
  pair_low_salience_ratio: 0.5,
  pair_high_salience_ratio: 0.5,
  pair_min_onset: 0.5,
  pair_max_onset_ms: 30,
  legato_same_string: true,
  onset_refine: true,
  onset_refine_ms: 40,
  onset_refine_lag_ms: 38,
};
export type PipelineConfig = typeof DEFAULT_CONFIG;

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pitchClass = (name: string) => (PC[name[0].toUpperCase()] + (name.slice(1) === "#" ? 1 : name.slice(1) === "b" ? -1 : 0) + 12) % 12;

export interface Resolved {
  dronePitches: Set<number>;
  doPc: number | null;
  scalePcs: Set<number> | null;
  range: [number, number];
  strings: number[];
  maxFret: number;
  fretSteps?: number[];
}

/** profiles.resolve(): instrument + UI choices -> what the pipeline needs. */
export function resolveProfile(instrument: string, lai?: string | null, tuning?: string | null): Resolved {
  const prof = PROFILES[instrument];
  if (!prof) throw new Error(`no profile for instrument ${instrument}`);
  if (instrument === "phin" && tuning && tuning in prof.lai) lai = tuning;
  const laiId = lai && lai in prof.lai ? lai : prof.default_lai;
  const laiDef = prof.lai[laiId];
  const tuningId = tuning && tuning in prof.tunings ? tuning : laiDef.tuning;
  const tun = prof.tunings[tuningId];
  const strings = tun.strings.map(noteNameToMidi);
  const reach = semitonesAt(prof, prof.max_fret);
  return {
    dronePitches: new Set(tun.drone.map(noteNameToMidi)),
    doPc: laiDef.do ? pitchClass(laiDef.do) : null,
    scalePcs: laiDef.scale ? new Set(laiDef.scale.map(pitchClass)) : null,
    range: instrument === "phin" ? [Math.min(...strings), Math.max(...strings) + reach] : prof.range_midi,
    strings,
    maxFret: reach, // reach in semitones
    fretSteps: prof.fret_steps,
  };
}

const colMean = (m: Mat, r0: number, r1: number, c: number) => {
  let s = 0;
  for (let r = r0; r < r1; r++) s += m.data[r * m.cols + c];
  return s / (r1 - r0);
};

export function estimateTuningCents(contour: Mat): number {
  const { rows, cols, data } = contour;
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (let t = 0; t < rows; t++) {
    let idx = 0;
    let peak = -Infinity;
    for (let c = 0; c < cols; c++) if (data[t * cols + c] > peak) (peak = data[t * cols + c]), (idx = c);
    if (!(peak > 0.5)) continue;
    count++;
    const at = (c: number) => data[t * cols + Math.min(cols - 1, Math.max(0, c))];
    const l = at(idx - 1);
    const m = at(idx);
    const r = at(idx + 1);
    const den = l - 2 * m + r;
    const delta = Math.abs(den) > 1e-9 ? (0.5 * (l - r)) / den : 0;
    const semis = (idx + Math.min(0.5, Math.max(-0.5, delta))) / 3 - CONTOUR_BIAS_CENTS / 100;
    const ang = 2 * Math.PI * (semis - Math.round(semis));
    sx += peak * Math.cos(ang);
    sy += peak * Math.sin(ang);
  }
  if (count < 20) return 0;
  return (Math.atan2(sy, sx) / (2 * Math.PI)) * 100;
}

function notesFromOutput(out: ModelOutput, cfg: PipelineConfig): Note[] {
  const raw = outputToNotes(out.note, out.onset, cfg.onset_threshold, cfg.frame_threshold, Math.max(1, Math.round((cfg.min_note_ms / 1000) * FPS)));
  const notes: Note[] = raw.map((e) => ({ ...e, bends: pitchBends(out.contour, e.start, e.end, e.pitch), tag: null }));
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

function foldRange(notes: Note[], lo: number, hi: number): Note[] {
  return notes.filter((n) => {
    let p = n.pitch;
    while (p < lo) p += 12;
    while (p > hi) p -= 12;
    n.pitch = p;
    return lo <= p && p <= hi;
  });
}

export function droneFilter(notes: Note[], drone: Set<number>, cfg: PipelineConfig, onset: Mat | null = null): Note[] {
  if (!drone.size) return notes;
  const together = (cfg.drone_together_ms / 1000) * FPS;
  const long = (cfg.drone_long_ms / 1000) * FPS;
  const starts = notes.filter((n) => !drone.has(n.pitch)).map((n) => n.start);
  return notes.filter((n) => {
    if (!drone.has(n.pitch) || n.pair || n.paired || !starts.length) return true;
    if (cfg.octave_pairs && modelOnsetStrength(n, onset) >= 0.5 && notes.some((m) => m !== n && Math.abs(m.pitch - n.pitch) === 12 && Math.abs(m.start - n.start) <= together)) return true;
    const near = Math.min(...starts.map((s) => Math.abs(s - n.start))) <= together;
    const inside = starts.filter((s) => s > n.start && s < n.end).length;
    return !(near || (n.end - n.start > long && inside >= 1));
  });
}

/** Semitones the phin is tuned away from the profile (worker semitone_offset). */
export function semitoneOffset(notes: Note[], prof: Resolved, reach = 3): number {
  const reliable = notes.filter((n) => n.amp >= 0.3 && n.end - n.start >= 8);
  if (reliable.length < 12 || reliable[reliable.length - 1].start - reliable[0].start < 2 * FPS) return 0;
  const sum = (keep: (pitch: number) => boolean) =>
    reliable.reduce((s, n) => (keep(n.pitch) ? s + Math.min(n.end - n.start, 30) * n.amp : s), 0);
  const fit = (k: number) => sum((p) => prof.scalePcs?.has((p - k + 12) % 12) ?? false);
  const open = (k: number) => sum((p) => prof.strings.includes(p - k));
  let best = 0;
  for (const k of [-1, 1, -2, 2, -3, 3]) if (Math.abs(k) <= reach && fit(k) > fit(best)) best = k;
  return fit(best) - fit(0) > 0.15 * sum(() => true) && open(best) > open(0) ? best : 0;
}

function shiftBins(m: Mat, bins: number): Mat {
  const data = new Float32Array(m.data.length);
  for (let r = 0; r < m.rows; r++)
    for (let c = Math.max(0, -bins); c < Math.min(m.cols, m.cols - bins); c++) data[r * m.cols + c] = m.data[r * m.cols + c + bins];
  return { ...m, data };
}

export function melodyLine(notes: Note[], scale: Set<number> | null, cfg: PipelineConfig, frames: Mat | null = null, prof: Resolved | null = null, onset: Mat | null = null): Note[] {
  if (!notes.length) return notes;
  const win = (cfg.cluster_ms / 1000) * FPS;
  const groups: Note[][] = [];
  for (const n of notes) {
    const g = groups[groups.length - 1];
    const a = g?.[0];
    const together = a && Math.min(a.end, n.end) - n.start >= 0.5 * Math.max(1, Math.min(a.end - a.start, n.end - n.start));
    if (a && n.start - a.start <= win && (together || n.start - a.start <= (25 / 1000) * FPS)) g.push(n);
    else groups.push([n]);
  }
  const emit = (n: Note, g: Note[]) => {
    const top = Math.max(...g.map((x) => x.pitch));
    let s = n.amp;
    if (scale && scale.has(n.pitch % 12)) s += cfg.in_scale_bonus;
    if (n.pitch === top) s += cfg.top_voice_bonus;
    if (prof?.strings.includes(n.pitch) && g.some((x) => !prof.strings.includes(x.pitch) && (x.pitch - n.pitch) % 12)) s -= cfg.open_string_penalty;
    if (!prof?.dronePitches.has(n.pitch)) s += cfg.struck_bonus * modelOnsetStrength(n, onset);
    return -s;
  };
  let cost = groups[0].map((n) => emit(n, groups[0]));
  const back: number[][] = [groups[0].map(() => -1)];
  for (let gi = 1; gi < groups.length; gi++) {
    const prev = groups[gi - 1];
    const cur = groups[gi];
    const b: number[] = [];
    const next: number[] = [];
    for (const c of cur) {
      let best = Infinity;
      let arg = 0;
      prev.forEach((p, j) => {
        const v = cfg.jump_cost * Math.abs(c.pitch - p.pitch) + cost[j];
        if (v < best) (best = v), (arg = j);
      });
      b.push(arg);
      next.push(best + emit(c, cur));
    }
    back.push(b);
    cost = next;
  }
  let k = cost.indexOf(Math.min(...cost));
  const chosen: Note[] = [];
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    chosen.push(groups[gi][k]);
    k = back[gi][k];
  }
  chosen.reverse();
  for (let i = 0; i + 1 < chosen.length; i++) {
    const a = chosen[i];
    const b = chosen[i + 1];
    if (b.start > a.start) a.end = Math.min(a.end, b.start);
  }
  if (!cfg.octave_pairs) return chosen;
  const result: Note[] = [];
  chosen.forEach((n, i) => {
    result.push(n);
    const partner = octavePartner(n, groups[i], cfg, frames, prof, onset);
    if (!partner) return;
    partner.start = n.start;
    if (i + 1 < chosen.length && chosen[i + 1].start > partner.start) partner.end = Math.min(partner.end, chosen[i + 1].start);
    partner.end = Math.max(partner.end, partner.start + 1);
    partner.pair = true;
    n.paired = true;
    result.push(partner);
  });
  return result;
}

function octavePartner(n: Note, group: Note[], cfg: PipelineConfig, frames: Mat | null, prof: Resolved | null, onset: Mat | null): Note | null {
  let best: Note | null = null;
  const salience = (note: Note, start: number, end: number) => {
    const b = note.pitch - MIDI_OFFSET;
    if (!frames) return note.amp;
    if (b < 0 || b >= frames.cols || start >= frames.rows) return 0;
    return colMean(frames, start, Math.min(end, frames.rows), b);
  };
  for (const m of group) {
    if (m === n || Math.abs(m.pitch - n.pitch) !== 12 || m.amp < cfg.pair_min_amp_ratio * n.amp ||
        salience(m, m.start, Math.max(m.end, m.start + 1)) < cfg.pair_min_frame) continue;
    if (prof) {
      const canPlay = prof.strings.some((a, i) => prof.strings.some((b, j) => i !== j && a <= n.pitch && n.pitch <= a + prof.maxFret && b <= m.pitch && m.pitch <= b + prof.maxFret));
      if (!canPlay || (prof.dronePitches.has(m.pitch) && (!onset || modelOnsetStrength(m, onset) < 0.5))) continue;
    }
    if (cfg.pair_harmonic_check) {
      if (Math.abs(m.start - n.start) > cfg.pair_max_onset_ms / 1000 * FPS) continue;
      const lo = n.pitch < m.pitch ? n : m, hi = lo === n ? m : n;
      const end = n.start + Math.max(1, Math.round(cfg.pair_salience_ms / 1000 * FPS));
      const low = salience(lo, n.start, end), high = salience(hi, n.start, end);
      if (low < cfg.pair_low_salience_ratio * high) continue;
      if (m === hi && (high < cfg.pair_high_salience_ratio * low || (onset && modelOnsetStrength(m, onset) < cfg.pair_min_onset))) continue;
    }
    if (!best || m.amp > best.amp) best = m;
  }
  return best;
}

export function octaveFix(notes: Note[], frames: Mat, lo: number, cfg: PipelineConfig): Note[] {
  const melodic = notes.filter((n) => !n.pair);
  melodic.forEach((n, i) => {
    if (n.paired) return;
    const b = n.pitch - MIDI_OFFSET;
    const below = b - 12;
    if (below < 0 || n.pitch - 12 < lo) return;
    const neigh = [melodic[i - 1], melodic[i + 1]].filter(Boolean).map((m) => m.pitch);
    if (!neigh.length || Math.min(...neigh.map((p) => n.pitch - p)) < 9) return;
    const end = Math.max(n.end, n.start + 1);
    if (colMean(frames, n.start, end, below) >= cfg.octave_ratio * colMean(frames, n.start, end, b)) n.pitch -= 12;
  });
  return notes;
}

function scaleSnap(notes: Note[], frames: Mat, scale: Set<number> | null, cfg: PipelineConfig): Note[] {
  if (!scale || !scale.size) return notes;
  for (const n of notes) {
    if (scale.has(n.pitch % 12) || n.amp >= cfg.snap_max_conf) continue;
    const end = Math.max(n.end, n.start + 1);
    const options = [n.pitch - 1, n.pitch + 1].filter((p) => scale.has(p % 12) && p - MIDI_OFFSET >= 0 && p - MIDI_OFFSET < frames.cols);
    if (!options.length) continue;
    let best = options[0];
    let bestE = colMean(frames, n.start, end, best - MIDI_OFFSET);
    for (const p of options.slice(1)) {
      const e = colMean(frames, n.start, end, p - MIDI_OFFSET);
      if (e > bestE) (best = p), (bestE = e);
    }
    n.pitch = best;
  }
  return notes;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

const plucked = (frame: number, onsets: number[], win: number) => onsets.some((o) => Math.abs(o - frame) <= win);

export function mergeVibrato(notes: Note[], onsets: number[], cfg: PipelineConfig): Note[] {
  const maxLen = (cfg.vibrato_max_ms / 1000) * FPS;
  const win = (cfg.legato_window_ms / 1000) * FPS;
  const out: Note[] = [];
  let i = 0;
  while (i < notes.length) {
    const run = [notes[i]];
    let j = i + 1;
    while (
      !notes[i].pair && !notes[i].paired &&
      j < notes.length &&
      !notes[j].pair && !notes[j].paired &&
      Math.abs(notes[j].pitch - run[0].pitch) <= 1 &&
      notes[j].pitch !== run[run.length - 1].pitch &&
      run[run.length - 1].end - run[run.length - 1].start <= maxLen &&
      !plucked(notes[j].start, onsets, win)
    ) {
      run.push(notes[j]);
      j++;
    }
    const pitches = new Set(run.map((n) => n.pitch));
    const trill = pitches.size === 2 && Math.abs(run[0].pitch - run[1].pitch) <= 2 &&
      run.every((n, k) => (k < 2 || n.pitch === run[k - 2].pitch) && n.end - n.start >= (cfg.trill_min_note_ms / 1000) * FPS);
    if (run.length >= 3 && !(cfg.protect_trills && trill)) {
      const counts = new Map<number, number>();
      for (const r of run) counts.set(r.pitch, (counts.get(r.pitch) ?? 0) + (r.end - r.start));
      let pitch = run[0].pitch;
      let most = -Infinity;
      for (const [p, c] of counts) if (c > most) (most = c), (pitch = p);
      const legatoConf = round3(Math.min(0.9, 0.55 + 0.05 * run.length)); // 3 wobbles -> 0.7
      out.push({ start: run[0].start, end: run[run.length - 1].end, pitch, amp: Math.max(...run.map((r) => r.amp)), bends: null, tag: "~", legatoConf });
    } else out.push(...run);
    i = j;
  }
  for (const n of out) {
    if (n.tag === null && !n.pair && n.bends && n.bends.length > 20) {
      const mean = n.bends.reduce((a, b) => a + b, 0) / n.bends.length;
      const std = Math.sqrt(n.bends.reduce((a, b) => a + (b - mean) ** 2, 0) / n.bends.length);
      if (std >= 1 && Math.max(...n.bends.map(Math.abs)) <= 3) {
        n.tag = "~";
        n.legatoConf = round3(Math.min(0.8, 0.3 + 0.2 * std)); // std 1 -> 0.5
      }
    }
  }
  return out;
}

/** Peak basic-pitch onset activation around n.start for n.pitch (pipeline._model_onset_strength). */
function modelOnsetStrength(n: Note, onset: Mat | null): number {
  if (!onset) return 0;
  const b = n.pitch - MIDI_OFFSET;
  if (b < 0 || b >= onset.cols) return 0;
  let mx = 0;
  for (let t = Math.max(0, n.start - 2); t < Math.min(onset.rows, n.start + 3); t++) mx = Math.max(mx, onset.data[t * onset.cols + b]);
  return mx;
}

/** One string (open MIDI pitch) can play both pitches within frets 0..maxFret. */
export function sameString(a: number, b: number, strings: number[], maxFret: number, fretSteps?: number[]): boolean {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return strings.some((s) => s <= lo && hi <= s + maxFret &&
    (!fretSteps || (fretSteps.includes(lo - s) && fretSteps.includes(hi - s))));
}

/** pipeline.tag_legato: (h)/(p) without a pluck, only when one string can play both pitches. */
export function tagLegato(
  notes: Note[],
  onsets: number[],
  cfg: PipelineConfig,
  onset: Mat | null,
  strings: number[] | null = null,
  maxFret: number | null = null,
  reattack: number[] | null = null,
  hfc: Float64Array | null = null,
  times: Float64Array | null = null,
  sr = SR,
  fretSteps?: number[],
): Note[] {
  const win = (cfg.legato_window_ms / 1000) * FPS;
  const gap = (cfg.legato_gap_ms / 1000) * FPS;
  const useEnv = cfg.legato_envelope && reattack !== null;
  const hfcMax = hfc ? maxEnergy(hfc) : 0;
  const melodic = notes.filter((n) => !n.pair);
  for (let i = 0; i + 1 < melodic.length; i++) {
    const a = melodic[i];
    const b = melodic[i + 1];
    const oneString = !!strings?.length && maxFret !== null && sameString(a.pitch, b.pitch, strings, maxFret, fretSteps);
    const step = Math.abs(b.pitch - a.pitch);
    if (b.tag || b.pitch === a.pitch || a.paired || b.paired || (strings?.length && maxFret !== null && !oneString) ||
        (step > 4 && !(oneString && step <= cfg.legato_max_step_same_string))) continue;
    if (b.start - a.end > gap) continue;
    if (cfg.legato_hfc && hfc && times && hfcHit(hfc, times, b.start, sr, cfg.legato_hfc_db, win / 2, hfcMax)) continue;
    const fluxHit = plucked(b.start, onsets, win);
    const envHit = useEnv && plucked(b.start, reattack, win / 2);
    // Fail-closed OR-veto: any pick/re-attack cue vetoes H/P, matching the
    // worker pipeline (pipeline.py `if flux_hit or env_hit`).
    if (fluxHit || envHit) continue;
    const val = modelOnsetStrength(b, onset);
    if (val < cfg.model_onset_thresh) {
      b.tag = b.pitch > a.pitch ? "h" : "p";
      const conf = Math.max(0.6, Math.min(0.98, 1 - 0.35 * (val / Math.max(cfg.model_onset_thresh, 0.01))));
      b.legatoConf = round3(useEnv ? Math.min(0.98, conf + 0.05) : conf);
    } else if (onset && Math.abs(b.pitch - a.pitch) <= 3 && val < cfg.model_onset_thresh * 1.4) {
      b.tag = b.pitch > a.pitch ? "h" : "p";
      b.legatoConf = 0.35;
    }
  }
  return notes;
}

/** High-frequency (2–8 kHz) energy per centered STFT frame. */
export function hfcEnergy(y: Float32Array, sr: number): Float64Array {
  const power = stftMag(y, 1024, 256, 2);
  const out = new Float64Array(power.rows);
  for (let r = 0; r < power.rows; r++) for (let c = 0; c < power.cols; c++) {
    const hz = c * sr / 1024;
    if (hz >= 2000 && hz <= 8000) out[r] += power.data[r * power.cols + c];
  }
  return out;
}

function maxEnergy(band: Float64Array): number {
  let max = 0;
  for (const x of band) max = Math.max(max, x);
  return max;
}

export function hfcHit(band: Float64Array, times: Float64Array, frame: number, sr: number, db: number, reach: number, max = maxEnergy(band)): boolean {
  const eps = 1e-8 * max + 1e-20, n = Math.max(1, Math.round(.03 * sr / 256));
  const lo = Math.max(0, Math.floor(frame - reach)), hi = Math.min(times.length - 1, Math.ceil(frame + reach));
  for (let k = lo; k <= hi; k++) {
    const f = Math.round(times[k] * sr / 256);
    if (f < 1 || f >= band.length) continue;
    let before = 0, after = 0;
    const a = Math.max(0, f - n), b = Math.min(band.length, f + n);
    for (let i = a; i < f; i++) before += band[i];
    for (let i = f; i < b; i++) after += band[i];
    if (10 * Math.log10((after / (b - f) + eps) / (before / (f - a) + eps)) > db) return true;
  }
  return false;
}

export function tagLegatoModel(notes: Note[], cfg: PipelineConfig, strings: number[] | null, maxFret: number | null,
  y: Float32Array, sr: number, times: Float64Array, model: LegatoModel, hfc: Float64Array | null,
  onsets: number[], reattack: number[] | null, onset: Mat | null, fretSteps?: number[]): Note[] {
  if (!y.every(Number.isFinite)) throw new Error("invalid audio");
  const melodic = notes.filter((n) => !n.pair), win = cfg.legato_window_ms / 1000 * FPS;
  const hfcMax = hfc ? maxEnergy(hfc) : 0;
  for (let i = 1; i < melodic.length; i++) {
    const a = melodic[i - 1], b = melodic[i], step = Math.abs(b.pitch - a.pitch);
    const oneString = !!strings?.length && maxFret !== null && sameString(a.pitch, b.pitch, strings, maxFret, fretSteps);
    if ((b.tag !== null && b.tag !== "h" && b.tag !== "p") || !step || a.paired || b.paired ||
        (strings?.length && maxFret !== null && !oneString) || (step > 4 && !(oneString && step <= cfg.legato_max_step_same_string)) ||
        b.start - a.end > cfg.legato_gap_ms / 1000 * FPS || Math.min(a.start, a.end, b.start) < 0 || Math.max(a.start, a.end, b.start) >= times.length) continue;
    const fluxHit = plucked(b.start, onsets, win), envHit = cfg.legato_envelope && reattack !== null && plucked(b.start, reattack, win / 2);
    const strongHead = onset !== null && modelOnsetStrength(b, onset) >= cfg.model_onset_thresh * 1.4;
    if ((fluxHit && (envHit || !cfg.legato_envelope || reattack === null)) || strongHead ||
        (cfg.legato_hfc && hfc && hfcHit(hfc, times, b.start, sr, cfg.legato_hfc_db, win / 2, hfcMax))) {
      b.tag = null; b.legatoConf = null; continue;
    }
    const x = legatoFeatures(y, sr, times[b.start], a.pitch, b.pitch, times[b.start] - times[a.start], times[a.end] - times[a.start], a.amp, b.amp, true);
    b.tag = predictLegato(model, x) >= .5 ? (b.pitch > a.pitch ? "h" : "p") : null;
    b.legatoConf = b.tag ? .35 : null;
  }
  return notes;
}

/** Broadband power rises at basic-pitch frame times (worker legato.reattack_frames). */
export function reattackFrames(y: Float32Array, times: Float64Array, sr: number, db: number): number[] {
  const power = stftMag(y, 1024, 256, 2);
  const prefix = new Float64Array(power.rows + 1);
  let max = 0;
  for (let r = 0; r < power.rows; r++) {
    let sum = 0;
    for (let c = 0; c < power.cols; c++) sum += power.data[r * power.cols + c];
    max = Math.max(max, sum);
    prefix[r + 1] = prefix[r] + sum;
  }
  const n = Math.max(1, Math.round(0.03 * sr / 256));
  const eps = 1e-8 * max + 1e-20;
  const hits: number[] = [];
  times.forEach((t, i) => {
    const f = Math.round(t * sr / 256);
    if (f < 1 || f >= power.rows) return;
    const lo = Math.max(0, f - n), hi = Math.min(power.rows, f + n);
    const before = (prefix[f] - prefix[lo]) / (f - lo);
    const after = (prefix[hi] - prefix[f]) / (hi - f);
    if (10 * Math.log10((after + eps) / (before + eps)) > db) hits.push(i);
  });
  return hits;
}

/** pipeline.attack_times: pluck times (s) and strengths of flux peaks (parabolic sub-frame, minus the envelope lag). */
export function attackTimes(env: Float64Array, peaks: number[], sr: number, lagS: number): { times: number[]; strength: number[] } {
  const times: number[] = [];
  const strength: number[] = [];
  for (const p of peaks) {
    if (p < 0 || p >= env.length) continue;
    let d = 0;
    if (p > 0 && p < env.length - 1) {
      const den = env[p - 1] - 2 * env[p] + env[p + 1];
      if (den < 0) d = Math.max(-0.5, Math.min(0.5, (0.5 * (env[p - 1] - env[p + 1])) / den));
    }
    times.push(((p + d) * 256) / sr - lagS);
    strength.push(env[p]);
  }
  return { times, strength };
}

/** pipeline.refine_onsets: each start (s) moves to the strongest attack within +-maxShiftS, never to or
 *  before the previous (refined) start nor to or past its own end. */
export function refineOnsets(starts: number[], ends: number[], attacks: number[], strength: number[], maxShiftS: number): number[] {
  const out: number[] = [];
  starts.forEach((s, i) => {
    const prev = i ? out[i - 1] : -Infinity;
    let best = -1;
    for (let k = 0; k < attacks.length; k++) {
      const t = attacks[k];
      if (Math.abs(t - s) <= maxShiftS && t > prev && t < ends[i] && t >= 0 && (best < 0 || strength[k] > strength[best])) best = k;
    }
    out.push(best >= 0 ? attacks[best] : s);
  });
  return out;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];

export function detectDoPc(notes: Note[]): number {
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[n.pitch % 12] += Math.max(4, n.end - n.start) * n.amp;
  let best = 0;
  let bestScore = -Infinity;
  for (let d = 0; d < 12; d++) {
    const s = MAJOR.reduce((a, k) => a + hist[(d + k) % 12], 0) + 0.3 * hist[d] + 0.2 * hist[(d + 9) % 12];
    if (s > bestScore) (bestScore = s), (best = d);
  }
  return best;
}

/** First index i with sorted[i] >= v (numpy searchsorted, side="left"). */
function searchSorted(sorted: Float64Array, v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface TranscribeOptions {
  instrument?: string;
  lai?: string | null;
  tuning?: string | null;
  config?: Partial<PipelineConfig>;
  /** Explicit portable JSON artifact; malformed or missing artifacts fall back to the rules. */
  legatoModel?: unknown;
  onProgress?: (step: string) => void;
}

/** y: mono float32 at 22050 Hz (the same signal the worker gets from ffmpeg). */
export async function transcribe(y: Float32Array, run: ModelRunner, opts: TranscribeOptions = {}): Promise<TranscriptionResult> {
  const cfg = { ...DEFAULT_CONFIG, ...opts.config };
  const instrument = opts.instrument ?? "phin";
  const prof = resolveProfile(instrument, opts.lai, opts.tuning);
  const t: Record<string, number> = {};
  let clock = performance.now();
  const lap = (name: string) => {
    const now = performance.now();
    t[name] = Math.round((now - clock) * 10) / 10;
    clock = now;
  };
  const step = (s: string) => opts.onProgress?.(s);

  step("model");
  let out = await runBasicPitch(y, run);
  lap("model");
  const cents = cfg.tuning ? estimateTuningCents(out.contour) : 0;
  let stretch = 1;
  if (cfg.tuning && Math.abs(cents) >= cfg.tuning_min_cents) {
    step("tuning");
    stretch = 2 ** (cents / 1200);
    const slowed = resample(y, stretch);
    // the worker round-trips this through a 16-bit WAV
    for (let i = 0; i < slowed.length; i++) slowed[i] = Math.round(Math.max(-1, Math.min(1, slowed[i])) * 32767) / 32768;
    out = await runBasicPitch(slowed, run);
    lap("tuning");
  }

  step("notes");
  let notes = notesFromOutput(out, cfg);
  lap("notes");
  const phin = instrument === "phin"; // these steps are phin rules in the worker too
  const offset = cfg.key_offset && phin ? semitoneOffset(notes, prof) : 0;
  if (offset) {
    out = { ...out, note: shiftBins(out.note, offset), onset: shiftBins(out.onset, offset), contour: shiftBins(out.contour, offset * 3) };
    notes = notesFromOutput(out, cfg);
  }
  if (cfg.range_fold && phin) notes = foldRange(notes, ...prof.range);
  if (cfg.drone_filter && phin) notes = droneFilter(notes, prof.dronePitches, cfg, out.onset);
  if (cfg.melody_line && phin) notes = melodyLine(notes, prof.scalePcs, cfg, out.note, prof, out.onset);
  if (cfg.octave_fix) notes = octaveFix(notes, out.note, prof.range[0], cfg);
  if (cfg.scale_snap && phin) notes = scaleSnap(notes, out.note, prof.scalePcs, cfg);
  lap("clean");

  const times = frameTimes(out.contour.rows + 1).map((x) => x / stretch);
  let onsets: number[] = [];
  let flux: { peaks: number[]; env: Float64Array } | null = null;
  if (cfg.vibrato || cfg.legato || cfg.onset_refine) {
    step("onsets");
    flux = fluxOnsetsWithEnv(y, SR, cfg.flux_fmin, cfg.flux_delta, cfg.flux_wait);
    onsets = flux.peaks.map((f) => searchSorted(times, (f * 256) / SR));
  }
  if (cfg.vibrato) notes = mergeVibrato(notes, onsets, cfg);
  const reattack = cfg.legato && cfg.legato_envelope ? reattackFrames(y, times, SR, cfg.reattack_db) : null;
  const hfc = cfg.legato && cfg.legato_hfc ? hfcEnergy(y, SR) : null;
  if (cfg.legato) {
    const strings = cfg.legato_same_string ? prof.strings : null;
    notes = tagLegato(notes, onsets, cfg, out.onset, strings, prof.maxFret, reattack, hfc, times, SR, prof.fretSteps);
    if (cfg.legato_model) {
      if (validateLegatoModel(opts.legatoModel)) notes = tagLegatoModel(notes, cfg, strings, prof.maxFret, y, SR, times, opts.legatoModel, hfc, onsets, reattack, out.onset, prof.fretSteps);
      else console.warn("legato model unavailable; using rule-based detection");
    }
  }
  lap("tags");
  const last = times.length - 1;
  let starts = notes.map((n) => times[n.start]);
  const ends = notes.map((n) => Math.max(times[Math.min(n.end, last)], times[n.start] + 0.001));
  if (cfg.onset_refine && notes.length && flux) {
    const att = attackTimes(flux.env, flux.peaks, SR, cfg.onset_refine_lag_ms / 1000);
    const idx = notes.map((n, i) => n.pair ? -1 : i).filter((i) => i >= 0);
    const refined = refineOnsets(idx.map((i) => starts[i]), idx.map((i) => ends[i]), att.times, att.strength, cfg.onset_refine_ms / 1000);
    const next = starts.slice();
    idx.forEach((i, k) => {
      next[i] = refined[k];
      if (k && (instrument === "phin" || notes[idx[k - 1]].pitch === notes[i].pitch)) {
        const prev = idx[k - 1];
        if (ends[prev] > refined[k] && refined[k] < starts[i]) ends[prev] = Math.max(refined[k], refined[k - 1] + 0.001);
      }
    });
    notes.forEach((n, i) => { if (n.pair && i > 0) { next[i] = next[i - 1]; ends[i] = Math.max(Math.min(ends[i], ends[i - 1]), next[i] + 0.001); } });
    starts = next;
    lap("onsets");
  }
  step("tempo");
  let bpm: number | null = null;
  if (y.length >= SR * 3) {
    const tempo = beatTempo(y, SR, 256);
    bpm = tempo > 0 ? Math.round(tempo * 10) / 10 : null;
  }
  const doPc = prof.doPc ?? detectDoPc(notes);
  lap("bpm_key");

  const events: PitchContourEvent[] = notes.map((n, i) => ({
    start_ms: Math.round(starts[i] * 1000),
    end_ms: Math.max(Math.round(ends[i] * 1000), Math.round(starts[i] * 1000)),
    midi_pitch: n.pitch,
    confidence: Math.round(Math.min(1, n.amp) * 1000) / 1000,
    legato_marker: n.tag,
    legato_confidence: n.legatoConf ?? null,
    legato_source: n.tag ? "ai" : null,
    ...(n.pair ? { voice_role: "pair" as const } : {}),
  }));
  return {
    events,
    instrument,
    estimated_bpm: bpm,
    detected_root_midi: 60 + doPc,
    timings_ms: { ...t, tuning_cents: Math.round(cents * 10) / 10, semitone_offset: offset },
  };
}
