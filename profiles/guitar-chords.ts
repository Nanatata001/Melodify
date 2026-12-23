/** Refit near-simultaneous attacks as guitar chords, preferring a compact fingering. */
export function fitGuitarChords<P extends { string: number; fret: number }>(
  startTimes: readonly (number | undefined)[],
  options: readonly P[][],
  preferred: readonly (P | null)[],
): (P | null)[] {
  const result = [...preferred];
  for (let first = 0; first < startTimes.length;) {
    const start = startTimes[first];
    let end = first + 1;
    while (start !== undefined && end < startTimes.length && (startTimes[end] ?? Infinity) - start <= 40) end++;
    if (end - first > 1) {
      const indices = Array.from({ length: end - first }, (_, offset) => first + offset);
      indices.sort((a, b) => (options[a].length || Infinity) - (options[b].length || Infinity));
      const candidates = indices.slice(0, 6);
      const fingering = fitChord(candidates.map((index) => options[index]), candidates.map((index) => preferred[index]));
      for (const index of indices) result[index] = null;
      candidates.forEach((index, i) => { result[index] = fingering[i]; });
    }
    first = end;
  }
  return result;
}

function fitChord<P extends { string: number; fret: number }>(options: P[][], preferred: (P | null)[]): (P | null)[] {
  let bestCost = Infinity;
  let best: (P | null)[] = options.map(() => null);
  const visit = (i: number, used: number, low: number, high: number, cost: number, path: (P | null)[]) => {
    if (cost >= bestCost) return;
    if (i === options.length) {
      bestCost = cost;
      best = path;
      return;
    }
    for (const position of options[i]) {
      const bit = 1 << position.string;
      if (used & bit) continue;
      const nextLow = position.fret ? Math.min(low, position.fret) : low;
      const nextHigh = Math.max(high, position.fret);
      const stretch = Math.max(0, nextHigh - nextLow - 3);
      const oldStretch = Math.max(0, high - low - 3);
      visit(i + 1, used | bit, nextLow, nextHigh,
        cost + (stretch - oldStretch) * 2 + position.fret * 0.05 + (preferred[i]?.string === position.string ? 0 : 0.25),
        [...path, position]);
    }
    visit(i + 1, used, low, high, cost + 100, [...path, null]);
  };
  visit(0, 0, Infinity, 0, 0, []);
  return best;
}

/**
 * Every string-disjoint way to place simultaneous notes (string bitmask, most constrained note first),
 * within `budget` search steps. A note is left null only when no complete placement was found.
 */
export function chordAssignments<P extends { string: number; fret: number }>(
  options: readonly (readonly P[])[],
  budget = 256,
): { picks: (P | null)[][]; expansions: number } {
  const order = options.map((_, i) => i).sort((a, b) => options[a].length - options[b].length);
  const picks: (P | null)[][] = [];
  const path: (P | null)[] = options.map(() => null);
  let best = 0;
  let expansions = 0;
  const visit = (k: number, used: number, placed: number) => {
    if (expansions >= budget) return;
    expansions++;
    if (k === order.length) {
      if (placed > best) { best = placed; picks.length = 0; }
      if (placed === best) picks.push([...path]);
      return;
    }
    const i = order[k];
    for (const position of options[i]) {
      const bit = 1 << position.string;
      if (used & bit) continue;
      path[i] = position;
      visit(k + 1, used | bit, placed + 1);
    }
    path[i] = null;
    if (placed + order.length - k - 1 >= best) visit(k + 1, used, placed);
  };
  visit(0, 0, 0);
  return { picks, expansions };
}
