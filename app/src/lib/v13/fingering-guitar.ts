/**
 * Guitar auto-fingering: bounded beam DP over hand shapes (plan §3.3–3.5).
 *
 * Why not the shared Viterbi in fingering.ts: it fingers one note at a time, so simultaneous notes can
 * share a string or a finger and a 70 ms move costs the same as a two-second one. Here each onset group
 * (notes within 40 ms, legato chains excluded) becomes one hand shape: distinct strings, at most four
 * fretting fingers (or an index barre), a box (index-finger fret, 0 = open position). Movement costs scale
 * with speed, sustained notes keep their string, and a rest of 400 ms or more starts a fresh phrase.
 *
 * Frets are capo-relative: pass the standard `open` and `maxFret` with `capo`, or capo-shifted ones without.
 * Pure TypeScript, no React Native imports.
 */

import { onsetGroups } from '@/lib/strings';
import { resolveCapo } from '@/lib/music';
import { chordAssignments } from '../../../../profiles/guitar-chords';
import {
  boxRange, PENTATONIC_BOXES, PREFERENCE_BOX,
  type FingerNumber, type FingeringInput, type FingeringOptions, type FingeringPosition,
} from './fingering';

const W = {
  shift: 2.2, shiftPerFret: 0.3, cross: 0.25, jump: 8, jumpPerFret: 0.8, extension: 0.9, span: 2,
  sameFinger: 0.35, barre: 1.5, barrePerString: 0.25, perFret: 0.04, open: -0.3, familiar: -0.15,
  reuse: -0.35, slideShift: 0.4, slidePerFret: 0.05, preference: 0.6, nonMelody: 1, bump: 0.3,
  /** Cutting a note that is still sounding (same string, or its finger has to leave). */
  cut: 3,
  /** Broken h/p or slide chain: effectively forbidden while any path keeps it. */
  broken: 1000,
} as const;
const BEAM = 16;
const CANDIDATES = 24;
const CHORD_BUDGET = 256;
const LOOKAHEAD = 4;
const RELEASE_MS = 30;
const REST_MS = 400;
const MAX_CHORD_SPAN = 5;

interface Opt { string: number; fret: number }
interface Group { notes: number[]; start: number; end: number; ends: number[]; chain: boolean; slide: boolean }
interface Shape {
  pos: (Opt | null)[];
  fingers: FingerNumber[];
  /** -1 = only open strings: the hand stays wherever it is. */
  box: number;
  emit: number;
  /** Index in `pos` of the highest placed pitch (the melody note). */
  mel: number;
  opens: number;
}
interface Held { string: number; fret: number; until: number }
interface State { shape: Shape; box: number; cost: number; back: number; held: Held[] }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const inReach = (fret: number, box: number) => {
  const [lo, hi] = boxRange(box);
  return fret >= lo - 1 && fret <= hi + 1;
};
const shiftCost = (a: number, b: number) => W.shift + W.shiftPerFret * Math.abs(a - b);

export function solveGuitarFingering(
  notes: FingeringInput[],
  opts: FingeringOptions & { capo?: number },
): (FingeringPosition | null)[] {
  const capo = resolveCapo('guitar', opts.capo);
  const open: Record<number, number> = {};
  for (const [s, midi] of Object.entries(opts.open)) open[Number(s)] = midi + capo;
  const maxFret = opts.maxFret - capo;
  const strings = Object.keys(open).map(Number).sort((a, b) => a - b);
  const melody = new Set(opts.melodyStrings ?? [1, 2, 3]);
  const target = !opts.preference || opts.preference === 'auto' ? null : PREFERENCE_BOX[opts.preference];
  const stats = opts.stats;
  const result: (FingeringPosition | null)[] = notes.map(() => null);

  const optionsFor = (n: FingeringInput): Opt[] => {
    const midi = Math.round(n.midi);
    const valid = (s: number, fret: number) =>
      s in open && Number.isInteger(fret) && fret >= 0 && fret <= maxFret && open[s] + fret === midi;
    if (n.lockString != null) {
      const fret = n.lockFret ?? midi - open[n.lockString];
      return valid(n.lockString, fret) ? [{ string: n.lockString, fret }] : [];
    }
    return strings.filter((s) => valid(s, midi - open[s])).map((s) => ({ string: s, fret: midi - open[s] }));
  };
  const options = notes.map(optionsFor);

  const parts = new Map<number, number[]>();
  notes.forEach((n, i) => {
    if (!options[i].length) return;
    const key = n.part ?? 0;
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key)!.push(i);
  });
  for (const idx of parts.values()) solvePart(idx);
  return result;

  function solvePart(idx: number[]) {
    // Untimed notes keep their place after the previous note.
    const timeOf = (i: number) => (Number.isFinite(notes[i].startMs) ? (notes[i].startMs as number) : undefined);
    let key = -Infinity;
    const keys = new Map(idx.map((i) => [i, (key = timeOf(i) ?? key)]));
    const ord = [...idx].sort((a, b) => keys.get(a)! - keys.get(b)! || 0);
    const groups: Group[] = onsetGroups(
      ord.map((i) => ({ startMs: timeOf(i), endMs: notes[i].endMs, tag: notes[i].slide ? 'h' : notes[i].tag, legatoGroupId: notes[i].legatoGroupId })),
      true,
    ).map((g) => {
      const members = g.map((k) => ord[k]);
      const start = timeOf(members[0]) ?? NaN;
      const ends = members.map((i) => {
        const end = notes[i].endMs;
        return Number.isFinite(end) ? (end as number) : start;
      });
      const first = notes[members[0]];
      return {
        notes: members, start, ends, end: Math.max(...ends),
        chain: members.length === 1 && (first.tag === 'h' || first.tag === 'p'),
        slide: members.length === 1 && first.slide === true,
      };
    });

    // An h/p or slide chain stays on one string: drop every string some note of the chain cannot play,
    // so a locked note at the end of the chain constrains the whole run before beam pruning.
    for (let g = 0; g < groups.length; ) {
      let e = g + 1;
      while (e < groups.length && (groups[e].chain || groups[e].slide)) e++;
      const run = groups.slice(g, e).filter((x) => x.notes.length === 1).map((x) => x.notes[0]);
      if (e - g > 1) {
        const ok = (s: number) => run.every((i) => options[i].some((o) => o.string === s));
        if (strings.some(ok)) for (const i of run) options[i] = options[i].filter((o) => ok(o.string));
      }
      g = e;
    }

    let layers: State[][] = [];
    let lastStart = NaN;
    let soundingUntil = -Infinity;
    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];
      const rest = !layers.length || group.start - soundingUntil >= REST_MS;
      if (rest && layers.length) {
        backtrack(layers, groups, g - layers.length);
        layers = [];
      }
      const interval = group.start - lastStart;
      const speed = Number.isFinite(interval) && interval > 0 ? clamp(200 / interval, 1, 2.5) : 1;
      const prev = layers.length ? layers[layers.length - 1] : null;
      const shapes = buildShapes(groups, g);
      const states: State[] = [];
      for (const shape of shapes) {
        if (!prev) {
          const box = shape.box < 0 ? 0 : shape.box;
          states.push({ shape, box, cost: shape.emit + (shape.box < 0 ? W.open * shape.opens : 0), back: -1, held: shape.pos.flatMap((c, j) => (c ? [{ string: c.string, fret: c.fret, until: group.ends[j] }] : [])) });
          continue;
        }
        // An open-only shape keeps each previous box; a fretted one takes the best predecessor.
        const best = new Map<number, { cost: number; back: number }>();
        prev.forEach((p, pi) => {
          if (stats) stats.expansions++;
          const box = shape.box < 0 ? p.box : shape.box;
          const cost = p.cost + shape.emit + transition(p, shape, box, group, speed);
          const slot = shape.box < 0 ? box : 0;
          const cur = best.get(slot);
          if (!cur || cost < cur.cost) best.set(slot, { cost, back: pi });
        });
        for (const { cost, back } of best.values()) {
          const p = prev[back];
          const box = shape.box < 0 ? p.box : shape.box;
          states.push({ shape, box, cost, back, held: heldAfter(p, shape, box, group) });
        }
      }
      if (!states.length) {
        // No hand shape at all for this group: leave it unresolved and start a fresh phrase.
        if (layers.length) backtrack(layers, groups, g - layers.length);
        layers = [];
        continue;
      }
      const ahead = lookahead(groups, g);
      states.sort((a, b) => a.cost + ahead(a.shape, a.box) - (b.cost + ahead(b.shape, b.box)));
      layers.push(states.slice(0, BEAM));
      if (Number.isFinite(group.start)) lastStart = group.start;
      if (Number.isFinite(group.end)) soundingUntil = Math.max(soundingUntil, group.end);
    }
    if (layers.length) backtrack(layers, groups, groups.length - layers.length);
  }

  function backtrack(layers: State[][], groups: Group[], first: number) {
    let k = layers.length - 1;
    let state: State | undefined = layers[k].reduce((a, b) => (b.cost < a.cost ? b : a));
    while (state) {
      const group = groups[first + k];
      const { shape, box } = state;
      shape.pos.forEach((p, j) => {
        if (p) result[group.notes[j]] = { string: p.string, fret: p.fret, box, finger: shape.fingers[j] };
      });
      state = state.back >= 0 ? layers[k - 1][state.back] : undefined;
      k--;
    }
  }

  /** Feasible hand shapes for one onset group, cheapest (with look-ahead) first, at most CANDIDATES. */
  function buildShapes(groups: Group[], g: number): Shape[] {
    const group = groups[g];
    const { picks, expansions } = chordAssignments(group.notes.map((i) => options[i]), CHORD_BUDGET);
    if (stats) stats.expansions += expansions;
    const single = group.notes.length === 1;
    const shapes: Shape[] = [];
    for (const pos of picks) addShapes(pos);
    // No playable hand shape (span or finger count): keep the most notes that fit in one box,
    // locked notes first, then the melody note.
    if (!shapes.length) {
      const fits = new Map<number, (Opt | null)[][]>();
      for (const pos of picks) {
        const idx = pos.map((_, j) => j).filter((j) => pos[j]);
        const top = idx.reduce((a, j) => (notes[group.notes[j]].midi > notes[group.notes[a]].midi ? j : a), idx[0]);
        for (let mask = 1; mask < 1 << idx.length; mask++) {
          const keep = idx.filter((_, b) => mask >> b & 1);
          const frets = keep.map((j) => pos[j]!.fret).filter((f) => f > 0);
          if (frets.length > 4 || (frets.length && Math.max(...frets) - Math.min(...frets) > 3)) continue;
          const locked = keep.filter((j) => notes[group.notes[j]].lockString != null).length;
          const rank = locked * 100 + keep.length * 10 + (keep.includes(top) ? 1 : 0);
          fits.set(rank, [...(fits.get(rank) ?? []), pos.map((p, j) => (keep.includes(j) ? p : null))]);
        }
      }
      for (const rank of [...fits.keys()].sort((a, b) => b - a)) {
        for (const kept of fits.get(rank)!) addShapes(kept);
        if (shapes.length) break;
      }
    }
    const ahead = lookahead(groups, g);
    shapes.sort((a, b) => a.emit + ahead(a, a.box) - (b.emit + ahead(b, b.box)));
    return shapes.slice(0, CANDIDATES);

    function addShapes(pos: (Opt | null)[]) {
      const placed = pos.filter((p): p is Opt => !!p);
      const fretted = placed.filter((p) => p.fret > 0);
      let mel = -1;
      pos.forEach((p, j) => { if (p && (mel < 0 || notes[group.notes[j]].midi > notes[group.notes[mel]].midi)) mel = j; });
      const opens = placed.length - fretted.length;
      const base = (single && !melody.has(placed[0].string) ? W.nonMelody : 0) + (target !== null && target > 0 ? opens * 0.4 : 0);
      if (!fretted.length) {
        shapes.push({ pos, fingers: pos.map(() => 0 as FingerNumber), box: -1, emit: base, mel, opens });
        return;
      }
      const lo = Math.min(...fretted.map((p) => p.fret));
      const hi = Math.max(...fretted.map((p) => p.fret));
      if (hi - lo > MAX_CHORD_SPAN) return;
      const boxes = hi <= 5 ? [0] : [];
      for (let b = Math.max(2, hi - 4); b <= Math.min(lo + 1, maxFret); b++) boxes.push(b);
      for (const box of boxes) {
        const [bl, bh] = boxRange(box);
        if (lo < bl - 1 || hi > bh + 1 || (lo < bl && hi > bh)) continue;
        let emit = base + (hi - lo > 3 ? W.span * (hi - lo - 3) ** 2 : 0);
        if ((PENTATONIC_BOXES as readonly number[]).includes(box)) emit += W.familiar;
        if (box === 0) emit += W.open * opens;
        if (target !== null) {
          const [tl, th] = boxRange(target);
          emit += Math.abs(box - target) * W.preference * 0.25;
          for (const p of fretted) emit += (p.fret < tl ? tl - p.fret : p.fret > th ? p.fret - th : 0) * W.preference;
        }
        for (const p of fretted) emit += W.perFret * p.fret + (p.fret < bl || p.fret > bh ? W.extension : 0);
        const plain = fingersFor(pos, bl, false);
        if (plain) shapes.push({ pos, fingers: plain.fingers, box, emit: emit + plain.extra, mel, opens });
        if (lo === bl && fretted.filter((p) => p.fret === lo).length >= 2) {
          const barre = fingersFor(pos, bl, true);
          if (barre) shapes.push({ pos, fingers: barre.fingers, box, emit: emit + barre.extra, mel, opens });
        }
      }
    }
  }

  /**
   * Distinct fingers in fret order (low strings first on the same fret), index finger on `bl`:
   * open E 0-2-2-1-0-0 gets G=1, A=2, D=3. With `barre` the index covers every note on fret `bl`.
   */
  function fingersFor(pos: (Opt | null)[], bl: number, barre: boolean): { fingers: FingerNumber[]; extra: number } | null {
    const fingers = pos.map(() => 0 as FingerNumber);
    const order = pos.map((p, j) => j).filter((j) => pos[j] && pos[j]!.fret > 0)
      .sort((a, b) => pos[a]!.fret - pos[b]!.fret || pos[b]!.string - pos[a]!.string);
    let extra = 0;
    let prevFinger = 0;
    if (barre) {
      const covered = order.filter((j) => pos[j]!.fret === bl).map((j) => pos[j]!.string);
      const top = Math.min(...covered);
      const bottom = Math.max(...covered);
      // The barre would mute an open or lower-fretted string inside it.
      if (pos.some((p) => p && p.string >= top && p.string <= bottom && p.fret < bl)) return null;
      for (const j of order) if (pos[j]!.fret === bl) fingers[j] = 1;
      extra += W.barre + W.barrePerString * (bottom - top - 1);
      prevFinger = 1;
    }
    const rest = order.filter((j) => !(barre && pos[j]!.fret === bl));
    const natural = rest.map((j) => clamp(pos[j]!.fret - bl + 1, barre ? 2 : 1, 4));
    // Forward: distinct, ascending fingers at or above the natural one. Backward: pull back under 4 if it ran past.
    const assigned: number[] = natural.map((n) => (prevFinger = Math.max(prevFinger + 1, n)));
    for (let k = assigned.length - 1, limit = 4; k >= 0; k--) {
      assigned[k] = Math.min(assigned[k], limit);
      limit = assigned[k] - 1;
    }
    // After the pull-back the first finger must still sit above the barre / at least finger 1.
    if (assigned.length && assigned[0] < (barre ? 2 : 1)) return null;
    rest.forEach((j, k) => {
      extra += Math.abs(assigned[k] - natural[k]) * W.bump;
      fingers[j] = assigned[k] as FingerNumber;
    });
    return { fingers, extra };
  }

  function transition(p: State, shape: Shape, box: number, group: Group, speed: number): number {
    const technique = group.chain || group.slide;
    let move = 0;
    let fixed = shape.box < 0 && box === 0 ? W.open * shape.opens : 0;
    if (p.box !== box) {
      const travel = Math.abs(p.box - box);
      move += technique ? W.slideShift + W.slidePerFret * travel : shiftCost(p.box, box);
      // The hand is free to prepare the next position while open strings ring.
      if (p.shape.box < 0) move *= 0.5;
    }
    const pm = p.shape.pos[p.shape.mel]!;
    const cm = shape.pos[shape.mel]!;
    if (pm.string !== cm.string) {
      move += W.cross * Math.abs(pm.string - cm.string);
      if (technique) fixed += W.broken;
    } else if (pm.fret > 0 && cm.fret > 0 && !technique && Math.abs(pm.fret - cm.fret) > 4) {
      move += W.jump + W.jumpPerFret * (Math.abs(pm.fret - cm.fret) - 4);
    }
    if (group.slide && (pm.fret === 0 || cm.fret === 0)) fixed += W.broken;
    if (pm.fret > 0 && cm.fret > 0 && pm.fret !== cm.fret && p.box === box &&
        p.shape.fingers[p.shape.mel] === shape.fingers[shape.mel]) move += W.sameFinger;
    for (const c of shape.pos) {
      if (!c || c.fret === 0) continue;
      for (const q of p.shape.pos) if (q && q.string === c.string && q.fret === c.fret) fixed += W.reuse;
    }
    if (Number.isFinite(group.start)) {
      for (const h of p.held) {
        if (h.until <= group.start + RELEASE_MS) continue;
        if (shape.pos.some((c) => c && c.string === h.string) || (h.fret > 0 && !inReach(h.fret, box))) fixed += W.cut;
      }
    }
    return move * speed + fixed;
  }

  /** Notes still sounding after this group: uncut held notes plus the group's own. */
  function heldAfter(p: State, shape: Shape, box: number, group: Group): Held[] {
    if (!Number.isFinite(group.start)) return [];
    const held = p.held.filter((h) => h.until > group.start + RELEASE_MS &&
      !shape.pos.some((c) => c && c.string === h.string) && (h.fret === 0 || inReach(h.fret, box)));
    shape.pos.forEach((c, j) => { if (c) held.push({ string: c.string, fret: c.fret, until: group.ends[j] }); });
    return held;
  }

  /**
   * Pruning bias toward paths that reach the next constrained notes (within LOOKAHEAD onsets):
   * an h/p or slide chain must fit on this melody string, a locked fret should be within reach.
   */
  function lookahead(groups: Group[], g: number): (shape: Shape, box: number) => number {
    const chain: number[] = [];
    for (let k = g + 1; k < groups.length && k <= g + LOOKAHEAD && (groups[k].chain || groups[k].slide); k++) {
      chain.push(Math.round(notes[groups[k].notes[0]].midi));
    }
    let lock: { fret: number } | null = null;
    for (let k = g + 1; k < groups.length && k <= g + LOOKAHEAD && !lock; k++) {
      for (const i of groups[k].notes) {
        const only = notes[i].lockString != null ? options[i][0] : undefined;
        if (only && only.fret > 0) { lock = only; break; }
      }
    }
    if (!chain.length && !lock) return () => 0;
    return (shape, box) => {
      let penalty = 0;
      const s = shape.pos[shape.mel]!.string;
      if (chain.some((midi) => midi - open[s] < 0 || midi - open[s] > maxFret)) penalty += W.broken;
      if (lock && box >= 0 && !inReach(lock.fret, box)) penalty += shiftCost(box, lock.fret);
      return penalty;
    };
  }
}
