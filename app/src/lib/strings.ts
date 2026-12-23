/**
 * String choice for a whole phrase (Viterbi), ported from web/src/notemapper/mapper.ts assignStrings.
 * Keep the two in step: shared cases in eval/fixtures/mapper/cases.json are tested from both clients.
 *
 * Few hand moves, melody strings, low frets; an h/p note must stay on the string of the note before it
 * when it can. Notes plucked together (onset within SIMULTANEOUS_MS of the group's first note, e.g. the
 * phin octave pair) form one group and take distinct strings. Notes with `part` set are fingered per part.
 * Reads open strings and max fret from the score context (music.ts setScoreContext), so call it after
 * the context is set.
 */
import { fitGuitarChords } from '../../../profiles/guitar-chords';
import { defString, fretForSemitones, maxFret, openStrings, type Tag } from './music';

type Pos = { s: number; fret: number };

/** Strings the melody is normally played on (profiles/*.json melody_strings). */
const melodyStrings = (stringCount: number) => new Set(stringCount <= 3 ? [1, 2] : [1, 2, 3]);

/** Penalty for an h/p pair that changes strings; same value as web mapper.ts LEGATO_STRING_PENALTY. */
export const LEGATO_STRING_PENALTY = 20;
/** Notes whose starts differ by at most this (from the group's first note) are one onset. */
export const SIMULTANEOUS_MS = 40;
/** Hand-stretch cost per fret of fretted span inside one onset group. */
const GROUP_SPAN_COST = 0.1;
/** Cost of leaving a group member unplaced when no all-distinct-strings fingering exists. */
const SKIP_COST = 50;

/** Left-hand cost model, same fields and values as web mapper.ts HandModel. */
export type HandModel = {
  legatoPenalty: number;
  maxSpan: number;
  scaledMove: boolean;
  highFretFrom: number;
  highFretCost: number;
  /** A non-legato same-string move longer than this many frets is a stretch players avoid. */
  sameStringJump: number;
  /** Flat cost of that stretch (plus 0.5 per extra fret), so crossing to the next string wins. */
  sameStringJumpCost: number;
};
export const BASE_HAND: HandModel = { legatoPenalty: LEGATO_STRING_PENALTY, maxSpan: Infinity, scaledMove: false, highFretFrom: Infinity, highFretCost: 0, sameStringJump: 4, sameStringJumpCost: 4 };
export const PHIN_HAND: HandModel = { legatoPenalty: 1000, maxSpan: 4, scaledMove: true, highFretFrom: 7, highFretCost: 0.3, sameStringJump: 4, sameStringJumpCost: 4 };

/** Cost of moving the hand from position a to position b (b carries the legato tag). */
export function moveCost(a: Pos, b: Pos, tag: Tag, hand: HandModel): number {
  let c = 0;
  if (a.s !== b.s) c += 0.6;
  if (a.fret > 0 && b.fret > 0) c += Math.abs(a.fret - b.fret) * 0.3 * (hand.scaledMove ? 1 / (1 + (a.fret + b.fret) / 24) : 1);
  if ((tag === 'h' || tag === 'p') && a.s !== b.s) c += hand.legatoPenalty;
  const jump = Math.abs(a.fret - b.fret);
  if (a.s === b.s && a.fret > 0 && b.fret > 0 && tag !== 'h' && tag !== 'p' && jump > hand.sameStringJump) {
    c += hand.sameStringJumpCost + (jump - hand.sameStringJump) * 0.5; // index/ring crowding: cross strings instead
  }
  return c;
}

export type StringInput = {
  midi: number;
  tag: Tag;
  startMs?: number;
  /** user-chosen string wins when playable */
  hint?: number | null;
  /** notes of different parts (e.g. two guitars) are fingered independently */
  part?: number | null;
  /** notes sharing a legato group are sequential on one string, never a simultaneous chord */
  legatoGroupId?: number | null;
};

type GroupState = { pos: (Pos | null)[]; rep: Pos; emit: number; span: number };

type OnsetNote = { startMs?: number; endMs?: number; tag?: string | null; legatoGroupId?: number | null };

/** End time when it is a real duration, else Infinity (unknown: never proves the notes are apart). */
const knownEnd = (n: OnsetNote) => (n.endMs !== undefined && n.startMs !== undefined && n.endMs > n.startMs ? n.endMs : Infinity);
const isLegatoNote = (n: OnsetNote) => n.tag === 'h' || n.tag === 'p';

/** Consecutive notes starting within SIMULTANEOUS_MS of the group's first note (single notes when untimed or not grouped). */
export function onsetGroups(notes: OnsetNote[], grouped: boolean): number[][] {
  const groups: number[][] = [];
  for (let i = 0; i < notes.length; ) {
    const start = notes[i].startMs;
    let end = i + 1;
    if (grouped && start !== undefined && !isLegatoNote(notes[i])) {
      const seenLegatoGroups = new Set<number>();
      if (notes[i].legatoGroupId != null) seenLegatoGroups.add(notes[i].legatoGroupId!);
      let groupEnd = knownEnd(notes[i]); // latest end in the group: a note starting after it is a separate attack
      while (end < notes.length && (notes[end].startMs ?? Infinity) - start <= SIMULTANEOUS_MS) {
        const next = notes[end];
        if (next.startMs! >= groupEnd) break;
        groupEnd = Math.max(groupEnd, knownEnd(next));
        if (isLegatoNote(next)) break;
        if (next.legatoGroupId != null && seenLegatoGroups.has(next.legatoGroupId)) break;
        if (next.legatoGroupId != null) seenLegatoGroups.add(next.legatoGroupId);
        end++;
      }
    }
    groups.push(Array.from({ length: end - i }, (_, k) => i + k));
    i = end;
  }
  return groups;
}

/** String per note (1 = highest). Notes that no string can play get the nearest string (defString). */
export function assignStrings(notes: StringInput[]): number[] {
  const out = notes.map((n) => defString(n.midi));
  const parts = new Map<number | null, number[]>();
  notes.forEach((n, i) => parts.set(n.part ?? null, [...(parts.get(n.part ?? null) ?? []), i]));
  for (const idx of parts.values()) {
    const sub = assignStringsCore(idx.map((i) => notes[i]));
    idx.forEach((i, k) => {
      if (sub[k]) out[i] = sub[k]!.s;
    });
  }
  return out;
}

function assignStringsCore(notes: StringInput[]): (Pos | null)[] {
  const open = openStrings();
  const strings = Object.keys(open).map(Number).sort((a, b) => a - b);
  const top = maxFret();
  const melody = melodyStrings(strings.length);
  const isGuitar = strings.length === 6;
  const hand = isGuitar || strings.length > 3 ? BASE_HAND : PHIN_HAND;
  const options: Pos[][] = notes.map(({ midi, hint }) => {
    const ps: Pos[] = [];
    for (const s of strings) {
      const fret = fretForSemitones(midi - open[s], !isGuitar);
      if (fret >= 0 && fret <= top) ps.push({ s, fret });
    }
    const forced = ps.filter((p) => p.s === hint);
    return forced.length ? forced : ps;
  });
  const emit = (p: Pos) => p.fret * 0.08 + (melody.has(p.s) ? 0 : 1.0) + Math.max(0, p.fret - hand.highFretFrom) * hand.highFretCost;

  // Guitar chords are refit afterwards by fitGuitarChords, so guitar notes stay single-note groups here.
  const groups = onsetGroups(notes, !isGuitar);
  // A group larger than the string count keeps the notes with the fewest options; the rest stay unassigned.
  const members = groups.map((g) => {
    const playable = g.filter((i) => options[i].length);
    if (playable.length <= strings.length) return playable;
    return playable
      .sort((a, b) => options[a].length - options[b].length || a - b)
      .slice(0, strings.length)
      .sort((a, b) => a - b);
  });

  const spanOf = (pos: (Pos | null)[]) => {
    const frets = pos.filter((p): p is Pos => p !== null && p.fret > 0).map((p) => p.fret);
    return frets.length > 1 ? Math.max(...frets) - Math.min(...frets) : 0;
  };

  /** All distinct-string fingerings of a group (<= strings^strings; phin 3^3). */
  const statesOf = (mem: number[]): GroupState[] => {
    const found: { pos: (Pos | null)[]; skipped: number }[] = [];
    const visit = (k: number, used: number, path: (Pos | null)[], skipped: number) => {
      if (k === mem.length) {
        found.push({ pos: path, skipped });
        return;
      }
      for (const p of options[mem[k]]) {
        if (!(used & (1 << p.s))) visit(k + 1, used | (1 << p.s), [...path, p], skipped);
      }
      visit(k + 1, used, [...path, null], skipped + 1); // only survives when nothing fits (see fewest)
    };
    visit(0, 0, [], 0);
    const fewest = Math.min(...found.map((f) => f.skipped));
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
      // unplayable group: carry the best cost forward, reset positions
      prevCost = [prevCost.length ? Math.min(...prevCost) : 0];
      prev = [];
    }
  });

  // backtrack segment by segment (segments are split by unplayable groups)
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
  if (!isGuitar) return out;
  const candidates = options.map((list) => list.map(({ s, fret }) => ({ string: s, fret })));
  const legatoGroupCounts = new Map<number, number>();
  for (const n of notes) {
    if (n.legatoGroupId != null) {
      legatoGroupCounts.set(n.legatoGroupId, (legatoGroupCounts.get(n.legatoGroupId) ?? 0) + 1);
    }
  }
  const chordStartTimes = notes.map((note) =>
    isLegatoNote(note) || (note.legatoGroupId != null && (legatoGroupCounts.get(note.legatoGroupId) ?? 0) > 1)
      ? undefined
      : note.startMs,
  );
  const fitted = fitGuitarChords(chordStartTimes, candidates,
    out.map((p, i) => (p ? candidates[i].find((c) => c.string === p.s && c.fret === p.fret) ?? null : null)));
  return fitted.map((p) => (p ? { s: p.string, fret: p.fret } : null));
}
