import { fretForSemitones, PHIN_FRET_STEPS } from '../music';
import { onsetGroups } from '../strings';
import { fingerFor, PREFERENCE_BOX, type FingeringInput, type FingeringOptions, type FingeringPosition } from './fingering';

type Placement = { index: number; string: number; fret: number };
type State = {
  cost: number; anchor: number; melody?: Placement; ends: number[];
  shape: Placement[]; previous?: State;
};

// Retain the largest playable subset. Trying locks first also reserves their strings in overfull groups.
function shapesFor(group: number[], notes: FingeringInput[], opts: FingeringOptions): Placement[][] {
  const order = [...group].sort((a, b) => Number(notes[b].lockString != null) - Number(notes[a].lockString != null)
    || (notes[b].confidence ?? 1) - (notes[a].confidence ?? 1) || notes[b].midi - notes[a].midi);
  let shapes: Placement[][] = [[]];
  for (const index of order) {
    const n = notes[index];
    const next: Placement[][] = [];
    for (let string = 1; string <= 3; string++) {
      const fret = fretForSemitones(n.midi - opts.open[string], true);
      if (!Number.isFinite(fret) || fret > opts.maxFret || (n.lockString != null && n.lockString !== string)
        || (n.lockFret != null && n.lockFret !== fret)) continue;
      for (const shape of shapes) {
        if (shape.every((p) => p.string !== string)) next.push([...shape, { index, string, fret }]);
      }
    }
    if (next.length) shapes = next;
    if (shapes[0].length === 3) break;
  }
  const span = (s: Placement[]) => {
    const frets = s.map(p => p.fret).filter(Boolean);
    return Math.max(...frets) - Math.min(...frets);
  };
  const narrow = shapes.filter(s => span(s) <= 4);
  if (narrow.length) return narrow;
  // Every complete shape overstretches: keep the largest reachable subsets, the dropped notes stay unresolved.
  const subsets = shapes.flatMap(s => Array.from({ length: 1 << s.length }, (_, m) => s.filter((_p, i) => m >> i & 1)))
    .filter(s => s.length && span(s) <= 4);
  const most = Math.max(...subsets.map(s => s.length));
  return subsets.filter(s => s.length === most);
}

/** Widest h/p reach in frets: both fingers are down at once, so both frets must sit in one four-fret box. */
const LEGATO_REACH = 3;
const isHp = (n: FingeringInput) => n.tag === 'h' || n.tag === 'p';
/** Open strings need no finger, so a pull-off to one (or a hammer from one) reaches any fret. */
const holds = (a: number, b: number) => !a || !b || Math.abs(a - b) <= LEGATO_REACH;

const MAX_STATES = 48; // shortcut: heavy overlap keeps only the cheapest histories, raise if real songs lose quality

export function solvePhinFingering(notes: FingeringInput[], opts: FingeringOptions): (FingeringPosition | null)[] {
  const result: (FingeringPosition | null)[] = Array(notes.length).fill(null);
  let states: State[] = [{ anchor: 0, ends: [0, 0, 0], shape: [], cost: 0 }];
  let lastStart = -Infinity;
  const target = opts.preference && opts.preference !== 'auto' ? PREFERENCE_BOX[opts.preference] : undefined;
  for (const group of onsetGroups(notes, true)) {
    const start = notes[group[0]].startMs ?? group[0] * 500;
    const fast = start - lastStart < 150;
    const best = new Map<string, State>();
    for (const shape of shapesFor(group, notes, opts)) {
      if (!shape.length) continue;
      const melody = shape.reduce((a, b) => notes[a.index].midi >= notes[b.index].midi ? a : b);
      const frets = shape.map(p => p.fret).filter(Boolean);
      const note = notes[melody.index];
      const hp = isHp(note);
      let local = 0;
      for (const p of shape) {
        local += 0.06 * p.fret + 0.3 * Math.max(0, p.fret - 7) + (p.fret === 0 ? -0.3 : 0);
        if (p === melody && p.string === 3) local += 1;
        if (target !== undefined) local += 0.3 * Math.max(0, target - p.fret, p.fret - target - 4);
        if (p.string === 3 && shape.some(q => q.string === 1 && p.fret === q.fret)) local -= 0.25;
      }
      for (const previous of states) {
        if (opts.stats) opts.stats.expansions++;
        let cost = previous.cost + local;
        const old = previous.melody;
        const oldEnd = old && notes[old.index].endMs;
        // A rest of 400 ms or more lets the hand reset; without end times only a long start gap counts.
        const rested = old && (oldEnd != null ? start - oldEnd >= 400 : start - lastStart >= 1000);
        // The hand stays put while every fretted note is within its four-fret box.
        const lo = previous.anchor || 1;
        const reach = frets.every(f => f >= lo && f < lo + 4);
        const anchor = !frets.length || (old && reach && !rested) ? previous.anchor : Math.min(...frets);
        const a = PHIN_FRET_STEPS[anchor], b = PHIN_FRET_STEPS[previous.anchor];
        // h/p binds to the previous string only when one hand can reach it there; a slide travels, so it always does.
        let legato = note.slide === true;
        if (old && hp && !legato) {
          const f = fretForSemitones(note.midi - opts.open[old.string], true);
          legato = f <= opts.maxFret && holds(old.fret, f);
        }
        if (old && !rested) {
          cost += (fast ? 1.75 : 1) * 0.30 * Math.abs(a - b) / (1 + (a + b) / 24);
          if (notes[old.index].midi === note.midi && (old.string !== melody.string || old.fret !== melody.fret)) cost += 2;
          if (old.string !== melody.string) {
            cost += legato ? 1000 : 0.6;
          } else if (!legato && Math.abs(old.fret - melody.fret) > (hp ? LEGATO_REACH : 4)) {
            cost += 4 + 0.5 * Math.max(0, Math.abs(old.fret - melody.fret) - 4);
          }
        }
        const ends = previous.ends.map(end => end > start + 30 ? end : 0);
        for (const p of shape) {
          if (ends[p.string - 1] && !(legato && old?.string === p.string)) cost += 20;
          ends[p.string - 1] = notes[p.index].endMs ?? 0;
        }
        const key = [melody.string, melody.fret, anchor, ...ends].join(',');
        if (!best.has(key) || cost < best.get(key)!.cost)
          best.set(key, { cost, melody, anchor, shape, ends, previous });
      }
    }
    if (best.size) {
      states = [...best.values()].sort((x, y) => x.cost - y.cost).slice(0, MAX_STATES);
      lastStart = start;
    }
  }
  let tail: State | undefined = states.reduce((a, b) => a.cost <= b.cost ? a : b);
  const path: State[] = [];
  for (; tail?.melody; tail = tail.previous) path.unshift(tail);
  const frettedOf = (s: State) => s.shape.map(p => p.fret).filter(Boolean);
  for (let i = 0, end = 0; i < path.length; i = end) {
    let frets = frettedOf(path[i]);
    for (end = i + 1; end < path.length; end++) {
      const a = path[end - 1].melody!, b = path[end].melody!;
      const all = [...frets, ...frettedOf(path[end])];
      if (!isHp(notes[b.index]) || a.string !== b.string || Math.max(...all) - Math.min(...all) > LEGATO_REACH) break;
      frets = all;
    }
    // One h/p run is one hand position: if the anchors moved inside it, re-anchor on its lowest fret.
    const run = path.slice(i, end);
    const lo = run[0].anchor || 1;
    const moved = run.some(s => s.anchor !== run[0].anchor) || frets.some(f => f < lo || f > lo + LEGATO_REACH);
    const shared = run.length > 1 && frets.length && moved ? Math.min(...frets) : undefined;
    for (const s of run) {
      const box = shared ?? s.anchor;
      for (const p of s.shape) result[p.index] = { string: p.string, fret: p.fret, box, finger: fingerFor(p.fret, box) };
    }
  }
  return result;
}
