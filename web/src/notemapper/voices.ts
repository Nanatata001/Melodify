/**
 * Symbolic two-voice split for a mono recording of two guitars (W2-8).
 * Source separation cannot pull two guitars apart, so notes are assigned to a high (part 0) and a
 * low (part 1) voice by a Viterbi search that prefers smooth lines and avoids voice crossing.
 */
import type { PitchContourEvent } from "../events";
import { SIMULTANEOUS_MS } from "./mapper";

export const PART_HIGH = 0;
export const PART_LOW = 1;

/** Cost per semitone of leap from the voice's previous note. */
export const PITCH_DISTANCE_COST = 0.1;
/** Cost of placing the high voice below the low voice (or vice versa) while both sound. */
export const CROSSING_COST = 5;
/** Cost of starting a voice for the first time or restarting it after a long silence. */
export const GAP_COST = 1;
/** A voice idle for longer than this counts as restarting. */
export const GAP_MS = 1500;
/** The other voice still counts as "at the same time" this long after its note ended. */
export const CROSSING_SLACK_MS = 200;

export interface SplitOptions {
  simultaneousMs?: number;
}

interface VoiceMemory {
  pitch: number | null;
  endMs: number;
}
interface Node {
  cost: number;
  mem: [VoiceMemory, VoiceMemory];
  prev: number; // index of the predecessor state in the previous column
  voices: number[]; // part for each note of the group, aligned with group members
}

const NEVER: VoiceMemory = { pitch: null, endMs: -Infinity };

/** Cost of placing `midi` (starting at startMs) into `voice`, given the survivor path's memory. */
function placeCost(voice: number, midi: number, startMs: number, mem: [VoiceMemory, VoiceMemory], checkCross = true): number {
  const own = mem[voice];
  const other = mem[1 - voice];
  let c = 0;
  if (own.pitch === null || startMs - own.endMs > GAP_MS) c += GAP_COST;
  else c += PITCH_DISTANCE_COST * Math.abs(midi - own.pitch);
  if (checkCross && other.pitch !== null && startMs - other.endMs <= CROSSING_SLACK_MS) {
    const crossed = voice === PART_HIGH ? midi < other.pitch : midi > other.pitch;
    if (crossed) c += CROSSING_COST;
  }
  return c;
}

function withVoice(mem: [VoiceMemory, VoiceMemory], voice: number, midi: number, endMs: number): [VoiceMemory, VoiceMemory] {
  const next: [VoiceMemory, VoiceMemory] = [mem[0], mem[1]];
  next[voice] = { pitch: midi, endMs: Math.max(endMs, mem[voice].endMs) };
  return next;
}

/** Notes that start together: top to H, bottom to L, middle notes to the nearer of the two. */
function chordVoices(members: PitchContourEvent[]): number[] {
  let lo = 0;
  let hi = 0;
  members.forEach((m, i) => {
    if (m.midi_pitch < members[lo].midi_pitch) lo = i;
    if (m.midi_pitch > members[hi].midi_pitch) hi = i;
  });
  const mid = (members[lo].midi_pitch + members[hi].midi_pitch) / 2;
  return members.map((m, i) => (i === hi ? PART_HIGH : i === lo ? PART_LOW : m.midi_pitch >= mid ? PART_HIGH : PART_LOW));
}

/**
 * Assign every note to part 0 (high) or 1 (low). Returns new note objects in the input order; the
 * input is never mutated. Notes with `voice_role === "pair"` follow the part of the melody note they
 * are plucked with. A line that is clearly one voice stays entirely in part 0 (a restart or a second
 * voice costs more than the leaps).
 */
export function splitVoices(notes: readonly PitchContourEvent[], opts: SplitOptions = {}): PitchContourEvent[] {
  const simMs = opts.simultaneousMs ?? SIMULTANEOUS_MS;
  const order = notes
    .map((_, i) => i)
    .filter((i) => notes[i].voice_role !== "pair")
    .sort((a, b) => notes[a].start_ms - notes[b].start_ms || notes[a].midi_pitch - notes[b].midi_pitch || a - b);

  // Group onsets that fall within simMs of the group's first note.
  const groups: number[][] = [];
  for (const i of order) {
    const g = groups[groups.length - 1];
    if (g && notes[i].start_ms - notes[g[0]].start_ms <= simMs) g.push(i);
    else groups.push([i]);
  }

  // Viterbi: state s = voice of a single-note group; chord groups collapse into state 0.
  let column: (Node | null)[] = [{ cost: 0, mem: [NEVER, NEVER], prev: -1, voices: [] }, null];
  const columns: (Node | null)[][] = [];
  for (const g of groups) {
    const members = g.map((i) => notes[i]);
    const chord = members.length >= 2;
    const fixed = chord ? chordVoices(members) : null;
    const next: (Node | null)[] = [null, null];
    for (let s = 0; s < 2; s++) {
      if (chord && s === 1) break;
      const voices = fixed ?? [s];
      let best: Node | null = null;
      column.forEach((p, ps) => {
        if (!p) return;
        let mem = p.mem;
        let cost = p.cost;
        // Place low-to-high so a chord's members never penalise each other for crossing.
        const idx = members.map((_, k) => k).sort((a, b) => members[a].midi_pitch - members[b].midi_pitch);
        for (const k of idx) {
          cost += placeCost(voices[k], members[k].midi_pitch, members[k].start_ms, mem, !chord);
          mem = withVoice(mem, voices[k], members[k].midi_pitch, members[k].end_ms);
        }
        if (!best || cost < best.cost) best = { cost, mem, prev: ps, voices };
      });
      next[s] = best;
    }
    columns.push(next);
    column = next;
  }

  const part = new Array<number>(notes.length).fill(PART_HIGH);
  let s = column[0] && (!column[1] || column[0].cost <= column[1].cost) ? 0 : 1;
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    const node = columns[gi][s]!;
    groups[gi].forEach((noteIdx, k) => (part[noteIdx] = node.voices[k]));
    s = node.prev;
  }

  // Pair notes inherit from the nearest non-pair note by onset; if none, keep their own part.
  const anchors = order;
  return notes.map((n, i) => {
    if (n.voice_role !== "pair") return { ...n, part: part[i] };
    let best = -1;
    for (const a of anchors) {
      if (best < 0 || Math.abs(notes[a].start_ms - n.start_ms) < Math.abs(notes[best].start_ms - n.start_ms)) best = a;
    }
    return best < 0 ? { ...n } : { ...n, part: part[best] };
  });
}

/** Which part a viewer wants to see: both, only the high voice, or only the low voice. */
export type VoiceView = "both" | "high" | "low";

/** True when a note of `part` should be shown under `view`. */
export function partVisible(part: number | null | undefined, view: VoiceView): boolean {
  if (view === "both") return true;
  return (part ?? PART_HIGH) === (view === "high" ? PART_HIGH : PART_LOW);
}
