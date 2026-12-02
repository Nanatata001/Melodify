/**
 * String choice for a whole phrase (Viterbi), ported from web/src/notemapper/mapper.ts assignStrings.
 * Few hand moves, melody strings, low frets; an h/p note must stay on the string of the note before it
 * when it can (high penalty for changing strings). Reads open strings and max fret from the score
 * context (music.ts setScoreContext), so call it after the context is set.
 */
import { fitGuitarChords } from '../../../profiles/guitar-chords';
import { defString, maxFret, openStrings, type Tag } from './music';

type Pos = { s: number; fret: number };

/** Strings the melody is normally played on (profiles/*.json melody_strings). */
const melodyStrings = (stringCount: number) => new Set(stringCount <= 3 ? [1, 2] : [1, 2, 3]);

/** Penalty for an h/p pair that changes strings; same value as web mapper.ts LEGATO_STRING_PENALTY. */
export const LEGATO_STRING_PENALTY = 20;

export type StringInput = { midi: number; tag: Tag; startMs?: number; /** user-chosen string wins when playable */ hint?: number | null };

export function assignStrings(notes: StringInput[]): number[] {
  const open = openStrings();
  const strings = Object.keys(open).map(Number).sort((a, b) => a - b);
  const top = maxFret();
  const melody = melodyStrings(strings.length);
  const options: Pos[][] = notes.map(({ midi, hint }) => {
    const ps: Pos[] = [];
    for (const s of strings) {
      const fret = midi - open[s];
      if (fret >= 0 && fret <= top) ps.push({ s, fret });
    }
    const forced = ps.filter((p) => p.s === hint);
    return forced.length ? forced : ps;
  });
  const emit = (p: Pos) => p.fret * 0.08 + (melody.has(p.s) ? 0 : 1.0);
  const move = (a: Pos, b: Pos, tag: Tag) => {
    let c = 0;
    if (a.s !== b.s) c += 0.6;
    if (a.fret > 0 && b.fret > 0) c += Math.abs(a.fret - b.fret) * 0.3;
    if ((tag === 'h' || tag === 'p') && a.s !== b.s) c += LEGATO_STRING_PENALTY;
    return c;
  };

  const costs: number[][] = [];
  const back: number[][] = [];
  let prev: Pos[] = [];
  let prevCost: number[] = [];
  notes.forEach((n, i) => {
    const opts = options[i];
    const cost: number[] = [];
    const bp: number[] = [];
    for (const p of opts) {
      let best = 0;
      let bestJ = -1;
      if (prev.length) {
        best = Infinity;
        prev.forEach((q, j) => {
          const c = prevCost[j] + move(q, p, n.tag);
          if (c < best) {
            best = c;
            bestJ = j;
          }
        });
      } else if (prevCost.length === 1 && Number.isFinite(prevCost[0])) {
        best = prevCost[0]; // previous note was unplayable: no transition cost
      }
      cost.push(best + emit(p));
      bp.push(bestJ);
    }
    costs.push(cost);
    back.push(bp);
    if (opts.length) {
      prev = opts;
      prevCost = cost;
    } else {
      // unplayable note: carry the best cost forward, reset positions
      prevCost = [prevCost.length ? Math.min(...prevCost) : 0];
      prev = [];
    }
  });

  // backtrack segment by segment (segments are split by unplayable notes)
  const out: number[] = notes.map((n) => defString(n.midi));
  let i = notes.length - 1;
  while (i >= 0) {
    if (!options[i].length) {
      i--;
      continue;
    }
    let k = costs[i].indexOf(Math.min(...costs[i]));
    while (i >= 0 && options[i].length) {
      out[i] = options[i][k].s;
      k = back[i][k];
      i--;
      if (k < 0) break;
    }
  }
  if (strings.length !== 6) return out;
  const candidates = options.map((list) => list.map(({ s, fret }) => ({ string: s, fret })));
  return fitGuitarChords(notes.map((note) => note.startMs), candidates,
    candidates.map((list, i) => list.find((pos) => pos.string === out[i]) ?? null))
    .map((position) => position?.string ?? 0);
}
