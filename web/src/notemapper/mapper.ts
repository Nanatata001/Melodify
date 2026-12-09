/**
 * NoteMapper: the only place notation logic lives (docs/PLAN.md P3).
 * PitchContourEvent[] + instrument profile + lai/key + BPM -> Thai solfege sheet.
 * Pure and fast: re-run on every UI change without re-transcribing.
 */
import { fitGuitarChords } from "../../../profiles/guitar-chords";
import type { LegatoMarker, PitchContourEvent } from "../events";
import { mod12, noteNameToMidi, pitchClass } from "./pitch";
import type { InstrumentProfile } from "./profile";

/** Cost of an h/p pair changing strings: far above any fret-distance saving, so the same string wins when playable. */
export const LEGATO_STRING_PENALTY = 20;

/**
 * Left-hand cost model. Guitar keeps the original costs (its chords are refit by fitGuitarChords);
 * phin uses the stricter model below. Mirrored in app/src/lib/strings.ts: change both together.
 */
export interface HandModel {
  legatoPenalty: number; // h/p note on another string than the note before it
  maxSpan: number; // fretted notes of one onset group must span at most this many frets (open strings excluded)
  scaledMove: boolean; // fret-distance move cost shrinks higher on the neck: x 1/(1 + meanFret/12)
  highFretFrom: number; // frets above this cost extra
  highFretCost: number; // per fret above highFretFrom
}
export const BASE_HAND: HandModel = { legatoPenalty: LEGATO_STRING_PENALTY, maxSpan: Infinity, scaledMove: false, highFretFrom: Infinity, highFretCost: 0 };
/** Legato penalty large enough to act as a hard constraint; when no same-string option exists every path pays it equally. */
export const PHIN_HAND: HandModel = { legatoPenalty: 1000, maxSpan: 4, scaledMove: true, highFretFrom: 7, highFretCost: 0.3 };
const handModelFor = (profile: InstrumentProfile): HandModel => (profile.id === "phin" ? PHIN_HAND : BASE_HAND);

/** Cost of moving the hand from position a to position b (b carries the legato tag). */
export function moveCost(a: Pos, b: Pos, tag: LegatoMarker, hand: HandModel): number {
  let c = 0;
  if (a.string !== b.string) c += 0.6;
  if (a.fret > 0 && b.fret > 0) c += Math.abs(a.fret - b.fret) * 0.3 * (hand.scaledMove ? 1 / (1 + (a.fret + b.fret) / 24) : 1);
  if ((tag === "h" || tag === "p" || tag === "s") && a.string !== b.string) c += hand.legatoPenalty; // legato needs the same string
  return c;
}

export const SOLFEGE = ["ด", "ด#", "ร", "ร#", "ม", "ฟ", "ฟ#", "ซ", "ซ#", "ล", "ล#", "ท"];

export interface MapOptions {
  profile: InstrumentProfile;
  lai: string;
  capo?: number;
  tuning?: string; // overrides the lai's tuning
  doPc?: number | null; // override pitch class of ด (e.g. worker's detected key)
  offset?: number; // ± semitones added to ด
  bpm?: number | null; // null or 0 => Free-Time
  beatTimesMs?: number[]; // detected beat anchors; meter/downbeat still require user verification
  downbeatMs?: number; // time of the first beat; default = first note
  beatsPerBar?: number; // default 4
  freeTimeGapMs?: number; // Free-Time line break on silences longer than this
}

export interface MappedNote {
  index: number;
  start_ms: number;
  end_ms: number;
  midi: number;
  confidence: number;
  tag: LegatoMarker;
  legatoConfidence?: number | null;
  legatoSource?: "ai" | "user" | null;
  degree: number; // semitones above ด, 0..11
  octave: number; // 0 = middle octave, +1 = one dot above, -1 = one dot below
  syllable: string; // ด, ร#, ...
  accent?: boolean; // accent mark (>) set in the editor
  text: string; // syllable + ' or , per octave + (tag)
  inScale: boolean;
  string: number | null; // 1 = highest string
  fret: number | null;
}

export interface SheetCell {
  notes: number[]; // indexes into Sheet.notes
  startMs: number;
}

export interface SheetBar {
  startMs: number;
  cells: SheetCell[];
}

export interface Sheet {
  doPc: number;
  doMidi: number; // MIDI pitch of ด in the middle octave
  tuning: string;
  scale: number[]; // pitch classes of the lai's scale (for off-scale hints)
  notes: MappedNote[];
  bars: SheetBar[] | null; // null in Free-Time
  lines: number[][] | null; // Free-Time phrases (note indexes)
  bpm: number | null;
  beatTimesMs?: number[];
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** Pick ด so the notes fit a major/pentatonic scale best, duration-weighted. */
export function detectDoPc(events: PitchContourEvent[]): number {
  const hist = new Array(12).fill(0);
  for (const e of events) hist[mod12(e.midi_pitch)] += Math.max(50, e.end_ms - e.start_ms) * (e.confidence || 1);
  let best = 0;
  let bestScore = -Infinity;
  for (let d = 0; d < 12; d++) {
    const inScale = MAJOR.reduce((s, k) => s + hist[(d + k) % 12], 0);
    const score = inScale + 0.3 * hist[d] + 0.2 * hist[(d + 9) % 12]; // favour ด or ล as home
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function chooseDoMidi(midis: number[], doPc: number): number {
  if (midis.length === 0) return 60 + mod12(doPc - 60);
  let best = 0;
  let bestCost = Infinity;
  for (let base = 24 + doPc; base <= 96; base += 12) {
    let cost = 0;
    for (const m of midis) cost += Math.abs(Math.floor((m - base) / 12));
    if (cost < bestCost) {
      bestCost = cost;
      best = base;
    }
  }
  return best;
}

interface Pos {
  string: number;
  fret: number;
}

/** Notes whose starts differ by at most this (from the first of the group) are one onset: plucked together. */
export const SIMULTANEOUS_MS = 40;
/** Hand-stretch cost per fret of fretted span inside one onset group. */
const GROUP_SPAN_COST = 0.1;
/** Cost of leaving a group member unplaced when no all-distinct-strings fingering exists. */
const SKIP_COST = 50;

export interface StringInput {
  midi: number;
  tag: LegatoMarker;
  startMs?: number;
  stringHint?: number | null;
  /** Phase 2: notes of different parts (e.g. two guitars) are fingered independently. */
  part?: number | null;
}

interface GroupState {
  pos: (Pos | null)[]; // aligned with the group's members
  rep: Pos; // position of the representative (highest-pitch placed) member
  emit: number;
  span: number; // fretted span (open strings excluded)
}

/** Consecutive notes starting within SIMULTANEOUS_MS of the group's first note (single notes when not grouped/untimed). */
function onsetGroups(notes: StringInput[], grouped: boolean): number[][] {
  const groups: number[][] = [];
  for (let i = 0; i < notes.length; ) {
    const start = notes[i].startMs;
    let end = i + 1;
    while (grouped && start !== undefined && end < notes.length && (notes[end].startMs ?? Infinity) - start <= SIMULTANEOUS_MS) end++;
    groups.push(Array.from({ length: end - i }, (_, k) => i + k));
    i = end;
  }
  return groups;
}

/**
 * Viterbi over playable (string, fret) positions: few hand moves, melody strings, low frets.
 * Notes plucked together (phin: two strings an octave apart) form one onset group whose members take
 * distinct strings; single-note groups reduce exactly to the plain per-note Viterbi.
 * Notes with `part` set are fingered per part, independently, then merged.
 */
export function assignStrings(notes: StringInput[], profile: InstrumentProfile, tuningId: string, capo = 0): (Pos | null)[] {
  if (!notes.some((n) => n.part != null)) return assignStringsCore(notes, profile, tuningId, capo);
  const out: (Pos | null)[] = new Array(notes.length).fill(null);
  const parts = new Map<number | null, number[]>();
  notes.forEach((n, i) => parts.set(n.part ?? null, [...(parts.get(n.part ?? null) ?? []), i]));
  for (const idx of parts.values()) {
    const sub = assignStringsCore(idx.map((i) => notes[i]), profile, tuningId, capo);
    idx.forEach((i, k) => {
      out[i] = sub[k];
    });
  }
  return out;
}

function assignStringsCore(notes: StringInput[], profile: InstrumentProfile, tuningId: string, capo: number): (Pos | null)[] {
  const tuning = profile.tunings[tuningId];
  const open = tuning.strings.map((name) => noteNameToMidi(name) + capo);
  const melody = new Set(profile.melody_strings);
  const options: Pos[][] = notes.map(({ midi, stringHint }) => {
    const ps: Pos[] = [];
    open.forEach((o, i) => {
      const fret = midi - o;
      if (fret >= 0 && fret <= profile.max_fret - capo) ps.push({ string: i + 1, fret });
    });
    // A user-chosen string wins when the note is playable there.
    const forced = ps.filter((p) => p.string === stringHint);
    return forced.length ? forced : ps;
  });
  const hand = handModelFor(profile);
  const emit = (p: Pos) => p.fret * 0.08 + (melody.has(p.string) ? 0 : 1.0) + Math.max(0, p.fret - hand.highFretFrom) * hand.highFretCost;

  // Guitar chords are refit afterwards by fitGuitarChords, so guitar notes stay single-note groups here.
  const groups = onsetGroups(notes, profile.id !== "guitar");
  // Playable members per group. A group larger than the string count keeps the notes with the fewest
  // options (same rule as fitGuitarChords); the extra notes stay unassigned (null).
  const members = groups.map((g) => {
    const playable = g.filter((i) => options[i].length);
    if (playable.length <= open.length) return playable;
    return playable
      .sort((a, b) => options[a].length - options[b].length || a - b)
      .slice(0, open.length)
      .sort((a, b) => a - b);
  });

  /** All distinct-string fingerings of a group (cartesian product, <= strings^strings; phin 3^3). */
  const statesOf = (mem: number[]): GroupState[] => {
    const found: { pos: (Pos | null)[]; skipped: number }[] = [];
    const visit = (k: number, used: number, path: (Pos | null)[], skipped: number) => {
      if (k === mem.length) {
        found.push({ pos: path, skipped });
        return;
      }
      for (const p of options[mem[k]]) {
        if (!(used & (1 << p.string))) visit(k + 1, used | (1 << p.string), [...path, p], skipped);
      }
      visit(k + 1, used, [...path, null], skipped + 1); // only survives when nothing fits (see fewest)
    };
    visit(0, 0, [], 0);
    const fewest = Math.min(...found.map((f) => f.skipped));
    const spanOf = (pos: (Pos | null)[]) => {
      const frets = pos.filter((p): p is Pos => p !== null && p.fret > 0).map((p) => p.fret);
      return frets.length > 1 ? Math.max(...frets) - Math.min(...frets) : 0;
    };
    const fewestSkipped = found.filter((f) => f.skipped === fewest);
    // Hard hand-span limit; when every fingering exceeds it (no reachable shape) keep them all.
    const reachable = fewestSkipped.filter((f) => spanOf(f.pos) <= hand.maxSpan);
    return (reachable.length ? reachable : fewestSkipped)
      .map(({ pos, skipped }) => {
        let repAt = -1;
        pos.forEach((p, k) => {
          if (p && (repAt < 0 || notes[mem[k]].midi > notes[mem[repAt]].midi)) repAt = k;
        });
        const placed = pos.filter((p): p is Pos => p !== null);
        const span = spanOf(pos);
        const e = placed.reduce((s, p) => s + emit(p), 0) + span * GROUP_SPAN_COST + skipped * SKIP_COST;
        return { pos, rep: pos[repAt] as Pos, emit: e, span };
      })
      .filter((s) => s.rep);
  };

  const stateList: GroupState[][] = members.map((mem) => (mem.length ? statesOf(mem) : []));
  const tagOf = (mem: number[]) => notes[mem.reduce((best, i) => (notes[i].midi > notes[best].midi ? i : best), mem[0])].tag;

  const costs: number[][] = [];
  const back: number[][] = [];
  let prev: GroupState[] = [];
  let prevCost: number[] = [];
  stateList.forEach((states, gi) => {
    const cost: number[] = [];
    const bp: number[] = [];
    for (const s of states) {
      let best = 0;
      let bestJ = -1;
      if (prev.length) {
        best = Infinity;
        const tag = tagOf(members[gi]);
        prev.forEach((q, j) => {
          const c = prevCost[j] + moveCost(q.rep, s.rep, tag, hand);
          if (c < best) {
            best = c;
            bestJ = j;
          }
        });
      } else if (prevCost.length === 1 && Number.isFinite(prevCost[0])) {
        best = prevCost[0]; // previous group was unplayable: no transition cost
      }
      cost.push(best + s.emit);
      bp.push(bestJ);
    }
    costs.push(cost);
    back.push(bp);
    if (states.length) {
      prev = states;
      prevCost = cost;
    } else {
      // Unplayable group (out of range): carry the best cost forward, reset positions.
      prevCost = [prevCost.length ? Math.min(...prevCost) : 0];
      prev = [];
    }
  });

  // Backtrack segment by segment (segments are split by unplayable groups).
  const out: (Pos | null)[] = new Array(notes.length).fill(null);
  let gi = groups.length - 1;
  while (gi >= 0) {
    if (!stateList[gi].length) {
      gi--;
      continue;
    }
    let k = costs[gi].indexOf(Math.min(...costs[gi]));
    while (gi >= 0 && stateList[gi].length) {
      stateList[gi][k].pos.forEach((p, m) => {
        out[members[gi][m]] = p;
      });
      k = back[gi][k];
      gi--;
      if (k < 0) break;
    }
  }
  return profile.id === "guitar" ? fitGuitarChords(notes.map((note) => note.startMs), options, out) : out;
}

export function mapSheet(events: PitchContourEvent[], opts: MapOptions): Sheet {
  const { profile } = opts;
  const lai = profile.lai[opts.lai] ?? profile.lai[profile.default_lai];
  const tuning = opts.tuning && profile.tunings[opts.tuning] ? opts.tuning : lai.tuning;
  const sorted = [...events].sort((a, b) => a.start_ms - b.start_ms || a.midi_pitch - b.midi_pitch);
  const baseDo = opts.doPc ?? (lai.do ? pitchClass(lai.do) : detectDoPc(sorted));
  const doPc = mod12(baseDo + (opts.offset ?? 0));
  const doMidi = chooseDoMidi(
    sorted.map((e) => e.midi_pitch),
    doPc,
  );
  const scale = lai.scale ? new Set(lai.scale.map(pitchClass)) : new Set(MAJOR.map((k) => (doPc + k) % 12));
  const positions = assignStrings(
    sorted.map((e) => ({ midi: e.midi_pitch, tag: e.legato_marker, startMs: e.start_ms, stringHint: e.string_hint, part: e.part })),
    profile,
    tuning,
    profile.id === "guitar" && Number.isInteger(opts.capo) && opts.capo! >= 0 && opts.capo! <= 7 ? opts.capo : 0,
  );

  const notes: MappedNote[] = sorted.map((e, index) => {
    const rel = e.midi_pitch - doMidi;
    const octave = Math.floor(rel / 12);
    const degree = mod12(rel);
    const syllable = SOLFEGE[degree];
    const marks = octave > 0 ? "'".repeat(octave) : ",".repeat(-octave);
    const pos = positions[index];
    return {
      index,
      start_ms: e.start_ms,
      end_ms: e.end_ms,
      midi: e.midi_pitch,
      confidence: e.confidence,
      tag: e.legato_marker,
      legatoConfidence: e.legato_confidence ?? null,
      legatoSource: e.legato_source ?? null,
      degree,
      octave,
      syllable,
      text: syllable + marks + (e.legato_marker ? `(${e.legato_marker})` : ""),
      inScale: scale.has(mod12(e.midi_pitch)),
      string: pos?.string ?? null,
      fret: pos?.fret ?? null,
    };
  });

  const bpm = opts.bpm && opts.bpm > 0 ? opts.bpm : null;
  const scalePcs = [...scale].sort((a, b) => a - b);
  if (!bpm) {
    return { doPc, doMidi, tuning, scale: scalePcs, notes, bars: null, lines: freeTimeLines(notes, opts.freeTimeGapMs ?? 1200), bpm: null };
  }
  return { doPc, doMidi, tuning, scale: scalePcs, notes, bars: layoutBars(notes, bpm, opts), lines: null, bpm,
    ...(opts.beatTimesMs?.length ? { beatTimesMs: opts.beatTimesMs } : {}) };
}

export function layoutBars(notes: MappedNote[], bpm: number, opts: MapOptions): SheetBar[] {
  const beatMs = 60000 / bpm;
  const perBar = opts.beatsPerBar ?? 4;
  const t0 = opts.downbeatMs ?? (notes.length ? notes[0].start_ms : 0);
  const input = opts.beatTimesMs;
  let grid = input && input.length >= 2 && input.every((t, i) => Number.isFinite(t) && (i === 0 || t > input[i - 1])) ? input : null;
  if (grid && grid[0] > 0) {
    const first = grid[0], step = grid[1] - first;
    const count = Math.ceil(first / step);
    grid = count <= 512 ? [...Array.from({ length: count }, (_, i) => first - (count - i) * step), ...grid] : null;
  }
  const timeToBeat = (ms: number): number => {
    if (!grid) return (ms - t0) / beatMs;
    let lo = 0, hi = grid.length - 1;
    while (lo + 1 < hi) { const mid = Math.floor((lo + hi) / 2); if (grid[mid] <= ms) lo = mid; else hi = mid; }
    if (ms >= grid[grid.length - 1]) lo = grid.length - 2;
    return lo + (ms - grid[lo]) / (grid[lo + 1] - grid[lo]);
  };
  const beatToTime = (beat: number): number => {
    if (!grid) return t0 + beat * beatMs;
    const i = Math.max(0, Math.min(grid.length - 2, Math.floor(beat)));
    return grid[i] + (beat - i) * (grid[i + 1] - grid[i]);
  };
  const beatOf = (ms: number) => Math.floor(Math.round(timeToBeat(ms) * 4) / 4);
  const beats = notes.map((n) => beatOf(n.start_ms));
  const firstBeat = Math.min(0, ...beats);
  const totalBeats = Math.max(1, Math.max(0, ...beats) + 1 - firstBeat);
  const nBars = Math.ceil(totalBeats / perBar);
  const bars: SheetBar[] = [];
  for (let b = 0; b < nBars; b++) {
    const cells: SheetCell[] = [];
    for (let c = 0; c < perBar; c++) {
      cells.push({ notes: [], startMs: beatToTime(firstBeat + b * perBar + c) });
    }
    bars.push({ startMs: cells[0].startMs, cells });
  }
  for (const n of notes) {
    const k = beatOf(n.start_ms) - firstBeat;
    bars[Math.floor(k / perBar)].cells[k % perBar].notes.push(n.index);
  }
  return bars;
}

function freeTimeLines(notes: MappedNote[], gapMs: number): number[][] {
  const lines: number[][] = [];
  let cur: number[] = [];
  notes.forEach((n, i) => {
    if (cur.length && (n.start_ms - notes[i - 1].end_ms > gapMs || cur.length >= 16)) {
      lines.push(cur);
      cur = [];
    }
    cur.push(i);
  });
  if (cur.length) lines.push(cur);
  return lines;
}

/** Plain-text rendering used by the CLI and tests: "ด ร ม - | ซ ล ..." */
export function sheetToText(sheet: Sheet, withPositions = false): string {
  const fmt = (i: number) => {
    const n = sheet.notes[i];
    return withPositions && n.string ? `${n.text}[${n.string}/${n.fret}]` : n.text;
  };
  if (sheet.bars) {
    return sheet.bars
      .map((bar) => bar.cells.map((c) => (c.notes.length ? c.notes.map(fmt).join("") : "-")).join(" "))
      .reduce((acc, bar, i) => acc + (i === 0 ? "| " : i % 4 === 0 ? " |\n| " : " | ") + bar, "")
      .concat(" |");
  }
  return (sheet.lines ?? []).map((l) => l.map(fmt).join(" ")).join("\n");
}
