import { maxSameStringJump, type FingeringInput, type FingeringPosition } from '../src/lib/v13/fingering';
import { onsetGroups } from '../src/lib/strings';
import { solveGuitarFingering } from '../src/lib/v13/fingering-guitar';

const OPEN: Record<number, number> = { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40 };
const solve = (notes: FingeringInput[], capo = 0, stats?: { expansions: number }) =>
  solveGuitarFingering(notes, { open: OPEN, maxFret: 19, capo, stats });
const timed = (midis: number[], stepMs = 250): FingeringInput[] =>
  midis.map((midi, i) => ({ midi, startMs: i * stepMs, endMs: i * stepMs + stepMs - 20 }));

/** Plan §6.1 hard rules: exact pitch, valid capo-relative fret, one note per string per onset. */
function expectPlayable(notes: FingeringInput[], pos: (FingeringPosition | null)[], capo = 0) {
  expect(pos).toHaveLength(notes.length);
  pos.forEach((p, i) => {
    expect(p).not.toBeNull();
    expect(OPEN[p!.string] + capo + p!.fret).toBe(notes[i].midi);
    expect(p!.fret).toBeGreaterThanOrEqual(0);
    expect(p!.fret).toBeLessThanOrEqual(19 - capo);
  });
  const byOnset = new Map<number, number[]>();
  notes.forEach((n, i) => byOnset.set(n.startMs ?? -i - 1, [...(byOnset.get(n.startMs ?? -i - 1) ?? []), i]));
  for (const group of byOnset.values()) {
    const strings = group.map((i) => pos[i]!.string);
    expect(new Set(strings).size).toBe(strings.length);
  }
}

const chord = (midis: number[], startMs = 0): FingeringInput[] => midis.map((midi) => ({ midi, startMs, endMs: startMs + 900 }));

describe('solveGuitarFingering', () => {
  test('simultaneous 64 + 67 take two strings', () => {
    const notes = chord([64, 67]);
    expectPlayable(notes, solve(notes));
  });

  test('out-of-range MIDI 90 and 30 stay unresolved instead of fret 26 / -10', () => {
    expect(solve(timed([90, 64, 30]))).toEqual([null, expect.objectContaining({ fret: 0 }), null]);
  });

  test('a locked position is kept exactly; a lock that cannot sound the pitch is not corrected', () => {
    const notes = timed([64, 67, 69, 67]);
    notes[1] = { ...notes[1], lockString: 2, lockFret: 8 };
    const pos = solve(notes);
    expectPlayable(notes, pos);
    expect(pos[1]).toMatchObject({ string: 2, fret: 8 });
    expect(solve([{ midi: 67, lockString: 2, lockFret: 5 }])).toEqual([null]);
  });

  test('8 → 6 → 11 → 8 → 8 stays in one box by crossing strings', () => {
    const notes = timed([8, 6, 11, 8, 8].map((f) => OPEN[2] + f));
    const pos = solve(notes);
    expectPlayable(notes, pos);
    expect(maxSameStringJump(notes, pos)).toBeLessThanOrEqual(4);
    const frets = pos.map((p) => p!.fret).filter((f) => f > 0);
    expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(3);
  });

  test('open E 0-2-2-1-0-0 gets distinct fingers', () => {
    const notes = chord([40, 47, 52, 56, 59, 64]);
    const pos = solve(notes);
    expectPlayable(notes, pos);
    expect(pos.map((p) => [p!.string, p!.fret, p!.finger])).toEqual([
      [6, 0, 0], [5, 2, 2], [4, 2, 3], [3, 1, 1], [2, 0, 0], [1, 0, 0],
    ]);
  });

  test('F barre 1-3-3-2-1-1: index barre on fret 1, other fingers distinct', () => {
    const notes = chord([41, 48, 53, 57, 60, 65]);
    const pos = solve(notes);
    expectPlayable(notes, pos);
    expect(pos.filter((p) => p!.fret === 1).every((p) => p!.finger === 1)).toBe(true);
    const others = pos.filter((p) => p!.fret > 1).map((p) => p!.finger);
    expect(new Set(others).size).toBe(others.length);
    expect(others.every((f) => f >= 2 && f <= 4)).toBe(true);
  });

  test.each([0, 2, 5, 7])('capo %i: capo-relative frets, same shapes', (capo) => {
    const melody = timed([64, 66, 68, 69, 71, 73, 76, 73, 71].map((m) => m + capo));
    expectPlayable(melody, solve(melody, capo), capo);
    const e = chord([40, 47, 52, 56, 59, 64].map((m) => m + capo));
    const pos = solve(e, capo);
    expectPlayable(e, pos, capo);
    expect(pos.map((p) => p!.fret)).toEqual([0, 2, 2, 1, 0, 0]);
    expect(solve([{ midi: 84 }], capo)).toEqual([null]); // above fret 19 - capo on string 1
  });

  test('a fast run stays playable without long same-string jumps', () => {
    const scale = [55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 74, 72, 71, 69, 67, 65, 64];
    const notes = timed(scale, 70);
    const pos = solve(notes);
    expectPlayable(notes, pos);
    expect(maxSameStringJump(notes, pos)).toBeLessThanOrEqual(4);
  });

  test('h/p chain stays on one string; a sustained bass keeps its string', () => {
    const chain: FingeringInput[] = [
      { midi: 69, startMs: 0, endMs: 100 },
      { midi: 71, startMs: 100, endMs: 200, tag: 'h' },
      { midi: 72, startMs: 200, endMs: 300, tag: 'h' },
    ];
    const pc = solve(chain);
    expectPlayable(chain, pc);
    expect(new Set(pc.map((p) => p!.string)).size).toBe(1);

    const withBass: FingeringInput[] = [{ midi: 45, startMs: 0, endMs: 2000 }, ...timed([57, 59, 60, 62, 64, 62, 60, 57]).map((n) => ({ ...n, startMs: n.startMs! + 1 }))];
    const pb = solve(withBass);
    expectPlayable(withBass, pb);
    expect(pb.slice(1).every((p) => p!.string !== pb[0]!.string)).toBe(true);
  });

  test.each([1440, 2000])('speed: %i sixteenth notes', (count) => {
    const phrase = [57, 59, 60, 62, 64, 65, 67, 69, 72, 69, 67, 64];
    const notes = timed(Array.from({ length: count }, (_, i) => phrase[i % phrase.length]), 125);
    const times: number[] = [];
    const counts: number[] = [];
    for (let run = 0; run < 5; run++) {
      const stats = { expansions: 0 };
      const start = performance.now();
      const pos = solve(notes, 0, stats);
      times.push(performance.now() - start);
      counts.push(stats.expansions);
      if (run === 0) expectPlayable(notes, pos);
    }
    const median = [...times].sort((a, b) => a - b)[2];
    console.log(`guitar ${count} notes: median ${median.toFixed(1)} ms, ${counts[0]} expansions`);
    // shortcut: loose budget because parallel jest workers share the CPU; use a benchmark job for real perf numbers.
    expect(median).toBeLessThan(3000);
    expect(new Set(counts).size).toBe(1);
    expect(counts[0]).toBeLessThanOrEqual(count * (256 + 16 * 24));
  });

  describe('review regressions', () => {
    test('1: a locked playable chord uses lower fingers instead of throwing', () => {
      const notes: FingeringInput[] = [[41, 6, 1], [49, 5, 4], [54, 4, 4], [59, 3, 4]]
        .map(([midi, lockString, lockFret]) => ({ midi, startMs: 0, endMs: 900, lockString, lockFret }));
      const pos = solve(notes);
      expect(pos.map((p) => [p!.string, p!.fret])).toEqual([[6, 1], [5, 4], [4, 4], [3, 4]]);
      expect(new Set(pos.map((p) => p!.finger)).size).toBe(4);
    });

    test('5: the partial-shape fallback keeps every note that fits', () => {
      const notes = chord([41, 46, 51, 59, 64, 69]);
      expect(solve(notes).filter(Boolean).length).toBeGreaterThanOrEqual(5);
    });

    test('7: a held E4 is not cut by F4 when another string is free', () => {
      const pos = solve([{ midi: 64, startMs: 0, endMs: 1000 }, { midi: 65, startMs: 100, endMs: 600 }]);
      expect(pos[1]).toMatchObject({ string: 2, fret: 6 });
      expect(pos[0]!.string).not.toBe(2);
    });

    test('8: an h/p chain ending on a locked note stays on that string', () => {
      const notes: FingeringInput[] = Array.from({ length: 20 }, (_, i) => ({
        midi: 58 + (i % 2), startMs: i * 100, endMs: i * 100 + 90, ...(i ? { tag: i % 2 ? 'h' : 'p' } : {}),
      } as FingeringInput));
      notes[19] = { ...notes[19], lockString: 6, lockFret: 19 };
      const pos = solve(notes);
      expect(new Set(pos.map((p) => p!.string))).toEqual(new Set([6]));
    });

    test('10: clearly separate fast attacks are not one chord', () => {
      const pos = solve([{ midi: 64, startMs: 0, endMs: 15 }, { midi: 64, startMs: 30, endMs: 55 }, { midi: 40, startMs: 30, endMs: 55 }]);
      expect(pos.every(Boolean)).toBe(true);
      expect(onsetGroups([{ startMs: 0, endMs: 15 }, { startMs: 30, endMs: 55 }], true)).toEqual([[0], [1]]);
    });
  });
});
