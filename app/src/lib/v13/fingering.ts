/**
 * Smart Fingering (เรียงนิ้วอัตโนมัติ): an ergonomic left-hand solver for phin and guitar TAB.
 *
 * Why: picking each note's string greedily (lowest fret) ignores the neighbours, so a phrase such as
 * `8 → 6 → 11 → 8` lands on one string and forces a 5-fret stretch. Players instead park the hand in a
 * box (index finger on `box`, fingers 1–4 over `[box, box + 3]`) and cross to the next string, and only
 * move the hand when the phrase leaves the box.
 *
 * Model (Viterbi / dynamic programming over hand states, after Sayegh 1989, Radicioni et al. 2004 and
 * Tuohy & Potter 2005):
 * - State per note: `(string, fret, box)`. `box === 0` is the open position (frets 1–4 plus open
 *   strings); `box >= 2` is a 4-fret box `[box, box + 3]`. Box 1 would duplicate the open position,
 *   so it is never used. An index-finger stretch back one fret or a pinky stretch forward one fret
 *   is allowed at a cost, as players do.
 * - Open strings (`fret 0`) need no finger, so they keep whatever box the hand is in.
 * - Transition costs: a box shift is expensive (plus distance), crossing strings inside the box is
 *   cheap, a same-string jump of more than 4 frets is heavily penalised unless it is legato (h/p) or
 *   a slide, and h/p must stay on the same string.
 * - Emission costs: melody strings (phin 1–2, guitar 1–3) are preferred, high frets cost a little,
 *   open strings in the open position and the standard pentatonic / Molam boxes (open, 5–8, 7–10,
 *   9–12, 12–15) are rewarded, and a position preference (Open / Mid / High) pulls the box there.
 * - Locked notes (a user edit in the Inspector) keep their string and fret; the rest of the phrase is
 *   fingered around them.
 *
 * Pure TypeScript, no React Native imports, so Jest and the web build can both use it.
 */

import { fretForSemitones, semitonesForFret } from '@/lib/music';

export type FingeringPreference = 'auto' | 'open' | 'mid' | 'high';
export type FingerNumber = 0 | 1 | 2 | 3 | 4;

export interface FingeringInput {
  startMs?: number;
  endMs?: number;
  part?: number | null;
  legatoGroupId?: number | null;
  legatoCluster?: boolean | null;
  voiceRole?: 'pair' | null;
  confidence?: number;
  bend?: boolean;
  vibrato?: boolean;
  midi: number;
  tag?: 'h' | 'p' | '~' | null;
  slide?: boolean;
  /** 1-based string the note must stay on (a user override). */
  lockString?: number | null;
  /** Fret the note must stay on, together with `lockString`. */
  lockFret?: number | null;
}

export interface FingeringOptions {
  stats?: { expansions: number };
  /** Open-string MIDI per 1-based string (string 1 = highest). */
  open: Record<number, number>;
  maxFret: number;
  /** Phin frets follow the scale (PHIN_FRET_STEPS); guitar frets are semitones. */
  phinFrets?: boolean;
  /** Strings that normally carry the melody; others cost extra. Defaults by string count. */
  melodyStrings?: number[];
  preference?: FingeringPreference;
}

export interface FingeringPosition {
  /** 1-based string. */
  string: number;
  fret: number;
  /** Left-hand anchor: 0 = open position (frets 1–4), otherwise the index-finger fret. */
  box: number;
  /** 0 = open string, 1 = index, 2 = middle, 3 = ring, 4 = pinky. */
  finger: FingerNumber;
}

/** Fingers 1–4 cover this many frets without a stretch. */
export const BOX_WIDTH = 4;
/** A same-string move longer than this is a stretch players avoid by crossing strings. */
export const MAX_SAME_STRING_JUMP = 4;

/** Box anchors of the standard minor-pentatonic / Molam shapes (open, 5–8, 7–10, 9–12, 12–15). */
export const PENTATONIC_BOXES = [0, 5, 7, 9, 12] as const;

/** Target box per preference (the Score view's position selector). */
export const PREFERENCE_BOX: Record<Exclude<FingeringPreference, 'auto'>, number> = {
  open: 0,
  mid: 5,
  high: 9,
};

const COST = {
  /** Moving the whole hand to another box. */
  shift: 2.2,
  /** Per fret the hand travels when it shifts. */
  shiftPerFret: 0.3,
  /** A slide moves the hand on purpose, so its shift is cheap. */
  slideShift: 0.4,
  /** Crossing to a neighbouring string inside the box. */
  crossPerString: 0.25,
  /** Same-string jump longer than MAX_SAME_STRING_JUMP (non-legato). */
  sameStringJump: 8,
  sameStringJumpPerFret: 0.8,
  /** h/p played on another string: effectively forbidden when the same string can play it. */
  legatoStringChange: 1000,
  /** A slide that changes string is not a slide. */
  slideStringChange: 6,
  /** Index-finger stretch back / pinky stretch forward one fret outside the box. */
  stretch: 0.9,
  /** Same finger on two different frets in a row on adjacent notes (finger has to jump). */
  sameFingerNewFret: 0.35,
  /** Note on a non-melody string. */
  nonMelodyString: 1.0,
  /** Per fret (keeps the hand low when everything else is equal). */
  perFret: 0.04,
  /** Open string while the hand sits in the open position. */
  openInOpenPosition: -0.3,
  /** Box is one of the standard pentatonic / Molam shapes. */
  pentatonicBox: -0.15,
  /** Per fret the box is away from the preferred position. */
  preferenceDistance: 0.6,
  /** Out-of-preference region for an open string when a higher position is preferred. */
  openStringOutsidePreference: 0.4,
} as const;

/** Frets the box reaches without stretching. */
export function boxRange(box: number): [number, number] {
  return box === 0 ? [1, BOX_WIDTH] : [box, box + BOX_WIDTH - 1];
}

/** Boxes from which `fret` is playable (with at most a one-fret stretch). Fret 0 fits any box. */
function boxesForFret(fret: number, maxFret: number): number[] {
  const out = new Set<number>();
  if (fret <= BOX_WIDTH + 1) out.add(0); // open position reaches fret 5 with a pinky stretch
  for (let box = Math.max(2, fret - BOX_WIDTH); box <= Math.min(maxFret, fret + 1); box++) out.add(box);
  return [...out];
}

/** Extra cost to reach `fret` from `box` (0 inside the box, one stretch outside by a fret). */
function reachCost(fret: number, box: number): number {
  if (fret === 0) return 0;
  const [lo, hi] = boxRange(box);
  if (fret >= lo && fret <= hi) return 0;
  if (fret === lo - 1 || fret === hi + 1) return COST.stretch;
  return Infinity;
}

/** Finger that plays `fret` in `box`: 0 for open strings, index on the box fret, pinky on the top. */
export function fingerFor(fret: number, box: number): FingerNumber {
  if (fret <= 0) return 0;
  const [lo] = boxRange(box);
  const f = fret - lo + 1;
  return Math.max(1, Math.min(4, f)) as FingerNumber;
}

interface State {
  string: number;
  fret: number;
  box: number;
  emit: number;
}

const isLegato = (n: FingeringInput) => n.tag === 'h' || n.tag === 'p';

function defaultMelodyStrings(stringCount: number): number[] {
  return stringCount <= 3 ? [1, 2] : [1, 2, 3];
}

/** Cost of playing `cur` after `prev` (`note` is the incoming note). */
function transitionCost(prev: State, cur: State, note: FingeringInput): number {
  let c = 0;
  const legato = isLegato(note);
  const slide = note.slide === true;
  if (prev.string !== cur.string) {
    c += Math.abs(prev.string - cur.string) * COST.crossPerString;
    if (legato) c += COST.legatoStringChange;
    if (slide) c += COST.slideStringChange;
  }
  if (prev.box !== cur.box) {
    const travel = Math.abs(prev.box - cur.box);
    c += slide || legato ? COST.slideShift + travel * 0.05 : COST.shift + travel * COST.shiftPerFret;
  }
  if (prev.string === cur.string && prev.fret > 0 && cur.fret > 0) {
    const jump = Math.abs(prev.fret - cur.fret);
    if (jump > MAX_SAME_STRING_JUMP && !legato && !slide) {
      c += COST.sameStringJump + (jump - MAX_SAME_STRING_JUMP) * COST.sameStringJumpPerFret;
    }
  }
  // The same finger landing on a different fret (e.g. ring finger 7 → 8 on another string) is a hop.
  if (prev.fret > 0 && cur.fret > 0 && prev.fret !== cur.fret && prev.box === cur.box &&
      fingerFor(prev.fret, prev.box) === fingerFor(cur.fret, cur.box)) {
    c += COST.sameFingerNewFret;
  }
  return c;
}

/**
 * Finger a whole phrase. Returns one position per input note, or `null` for a note no string can play
 * (out of range). Unplayable notes split the phrase; each segment is solved independently.
 */
export function solveFingering(notes: FingeringInput[], opts: FingeringOptions): (FingeringPosition | null)[] {
  const strings = Object.keys(opts.open).map(Number).sort((a, b) => a - b);
  const melody = new Set(opts.melodyStrings ?? defaultMelodyStrings(strings.length));
  const pref = opts.preference ?? 'auto';
  const target = pref === 'auto' ? null : PREFERENCE_BOX[pref];

  const emitCost = (s: number, fret: number, box: number): number => {
    let e = fret * COST.perFret + reachCost(fret, box);
    if (!melody.has(s)) e += COST.nonMelodyString;
    if (fret === 0 && box === 0) e += COST.openInOpenPosition;
    if ((PENTATONIC_BOXES as readonly number[]).includes(box)) e += COST.pentatonicBox;
    if (target !== null) {
      e += Math.abs(box - target) * COST.preferenceDistance * 0.25;
      if (fret === 0 && target > 0) e += COST.openStringOutsidePreference;
      if (fret > 0) {
        const [lo, hi] = boxRange(target);
        const outside = fret < lo ? lo - fret : fret > hi ? fret - hi : 0;
        e += outside * COST.preferenceDistance;
      }
    }
    return e;
  };

  const phin = opts.phinFrets === true;
  /** Playable (string, fret) pairs, honouring locks. */
  const placements = notes.map((n): { s: number; fret: number }[] => {
    const midi = Math.round(n.midi);
    if (n.lockString != null && Number.isFinite(n.lockString)) {
      const s = n.lockString;
      const semis = midi - (opts.open[s] ?? NaN);
      // A saved fret that no longer sounds this pitch (e.g. stored before phin frets followed the scale) is recomputed.
      const lockOk = n.lockFret != null && Number.isFinite(n.lockFret) && semitonesForFret(n.lockFret, phin) === semis;
      const fret = lockOk ? (n.lockFret as number) : fretForSemitones(semis, phin);
      if (Number.isFinite(fret) && fret >= 0) return [{ s, fret }];
    }
    const out: { s: number; fret: number }[] = [];
    for (const s of strings) {
      const fret = fretForSemitones(midi - opts.open[s], phin);
      if (fret >= 0 && fret <= opts.maxFret) out.push({ s, fret });
    }
    return out;
  });

  const result: (FingeringPosition | null)[] = new Array(notes.length).fill(null);
  let i = 0;
  while (i < notes.length) {
    if (!placements[i].length) {
      i++;
      continue;
    }
    let j = i;
    while (j < notes.length && placements[j].length) j++;
    solveSegment(i, j);
    i = j;
  }
  return result;

  function solveSegment(from: number, to: number) {
    const layers: State[][] = [];
    const costs: number[][] = [];
    const back: number[][] = [];
    for (let k = from; k < to; k++) {
      const prevLayer = layers.length ? layers[layers.length - 1] : null;
      const prevBoxes = prevLayer ? [...new Set(prevLayer.map((p) => p.box))] : [0, ...PENTATONIC_BOXES.slice(1)];
      const states: State[] = [];
      for (const { s, fret } of placements[k]) {
        // An open string needs no finger: it can sound from any box the hand already holds.
        const boxes = fret === 0 ? prevBoxes : boxesForFret(fret, opts.maxFret);
        for (const box of boxes) {
          const emit = emitCost(s, fret, box);
          if (Number.isFinite(emit)) states.push({ string: s, fret, box, emit });
        }
      }
      const layerCost: number[] = [];
      const layerBack: number[] = [];
      for (const st of states) {
        if (!prevLayer) {
          layerCost.push(st.emit);
          layerBack.push(-1);
          continue;
        }
        let best = Infinity;
        let bestJ = -1;
        const prevCost = costs[costs.length - 1];
        prevLayer.forEach((p, pj) => {
          const c = prevCost[pj] + transitionCost(p, st, notes[k]);
          if (c < best) {
            best = c;
            bestJ = pj;
          }
        });
        layerCost.push(best + st.emit);
        layerBack.push(bestJ);
      }
      layers.push(states);
      costs.push(layerCost);
      back.push(layerBack);
    }
    const last = costs[costs.length - 1];
    let idx = last.indexOf(Math.min(...last));
    for (let k = to - 1; k >= from; k--) {
      const layer = k - from;
      const st = layers[layer][idx];
      result[k] = { string: st.string, fret: st.fret, box: st.box, finger: fingerFor(st.fret, st.box) };
      idx = back[layer][idx];
    }
  }
}

/** Largest fretted distance between consecutive notes on the same string (non-legato), for tests and QA. */
export function maxSameStringJump(
  notes: FingeringInput[],
  positions: (Pick<FingeringPosition, 'string' | 'fret'> | null)[],
): number {
  let worst = 0;
  for (let k = 1; k < positions.length; k++) {
    const a = positions[k - 1];
    const b = positions[k];
    if (!a || !b || a.string !== b.string || a.fret === 0 || b.fret === 0) continue;
    if (isLegato(notes[k]) || notes[k].slide) continue;
    worst = Math.max(worst, Math.abs(a.fret - b.fret));
  }
  return worst;
}
