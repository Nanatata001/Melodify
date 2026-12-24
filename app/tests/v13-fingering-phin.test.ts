import { semitonesForFret } from '../src/lib/music';
import type { FingeringInput, FingeringOptions } from '../src/lib/v13/fingering';
import { solvePhinFingering } from '../src/lib/v13/fingering-phin';

// Open strings of Yai (Am), Noi (Gm) and Em, string 1 = highest.
const OPEN: Record<string, Record<number, number>> = {
  Am: { 1: 64, 2: 57, 3: 52 }, Gm: { 1: 62, 2: 55, 3: 50 }, Em: { 1: 64, 2: 59, 3: 52 },
};
const optsFor = (tuning: string): FingeringOptions => ({ open: OPEN[tuning], maxFret: 15, phinFrets: true });
const seq = (midis: number[], step = 200): FingeringInput[] =>
  midis.map((midi, i) => ({ midi, startMs: i * step, endMs: i * step + step - 20 }));

/** Hard rules: exact pitch through the real fret map, no invalid fret, no two notes of a chord on one string. */
function expectValid(notes: FingeringInput[], opts: FingeringOptions, out: ReturnType<typeof solvePhinFingering>) {
  expect(out).toHaveLength(notes.length);
  out.forEach((p, i) => {
    if (!p) return;
    expect(opts.open[p.string] + semitonesForFret(p.fret, true)).toBe(notes[i].midi);
    expect(p.fret).toBeGreaterThanOrEqual(0);
    expect(p.fret).toBeLessThanOrEqual(opts.maxFret);
  });
  const byOnset = new Map<number, Set<number>>();
  out.forEach((p, i) => {
    if (!p) return;
    const used = byOnset.get(notes[i].startMs!) ?? new Set<number>();
    expect(used.has(p.string)).toBe(false);
    used.add(p.string);
    byOnset.set(notes[i].startMs!, used);
  });
}

describe('phin DP fingering', () => {
  it('puts simultaneous 64 + 67 on distinct strings (was string 1 frets 0 and 3)', () => {
    const opts = optsFor('Am');
    const notes: FingeringInput[] = [{ midi: 64, startMs: 0, endMs: 400 }, { midi: 67, startMs: 10, endMs: 400 }];
    const out = solvePhinFingering(notes, opts);
    expectValid(notes, opts, out);
    expect(out[0]!.string).not.toBe(out[1]!.string);
  });

  it('keeps every note playable on Yai, Noi and Em, and reports null for an impossible pitch', () => {
    for (const tuning of ['Am', 'Gm', 'Em']) {
      const opts = optsFor(tuning);
      const open = opts.open;
      const notes = seq([open[1], open[1] + 3, open[1] + 5, open[2], open[2] + 7, open[3], open[3] + 12, open[1] + 1, 20]);
      const out = solvePhinFingering(notes, opts);
      expectValid(notes, opts, out);
      expect(out[8]).toBeNull();
    }
  });

  it('plays a Yai phrase and its Noi transposition with the same strings and frets', () => {
    const phrase = [57, 60, 62, 64, 67, 69, 67, 64, 62, 60, 57, 52, 57, 64, 69];
    const yai = solvePhinFingering(seq(phrase), optsFor('Am'));
    const noi = solvePhinFingering(seq(phrase.map(m => m - 2)), optsFor('Gm'));
    expect(noi.map(p => p && [p.string, p.fret])).toEqual(yai.map(p => p && [p.string, p.fret]));
    // home-note and E4 land on the open strings
    expect(yai[0]).toMatchObject({ string: 2, fret: 0 });
    expect(yai[3]).toMatchObject({ string: 1, fret: 0 });
  });

  it('keeps locked notes exactly where they are and drops invalid locks', () => {
    const opts = optsFor('Am');
    const notes = seq([64, 67, 69]);
    notes[0] = { ...notes[0], lockString: 3, lockFret: 8 }; // E4 on string 3 fret 8 is valid
    notes[2] = { ...notes[2], lockString: 1, lockFret: 5 }; // wrong fret for A4
    const out = solvePhinFingering(notes, opts);
    expect(out[0]).toMatchObject({ string: 3, fret: 8 });
    expect(out[2]).toBeNull();
    expectValid(notes, opts, out);
  });

  it('keeps a hammer-on chain on one string and repeated pitches in place', () => {
    const opts = optsFor('Am');
    const notes: FingeringInput[] = [
      { midi: 64, startMs: 0, endMs: 100 }, { midi: 67, startMs: 100, endMs: 200, tag: 'h' },
      { midi: 69, startMs: 200, endMs: 300, tag: 'h' },
      ...[1000, 1100, 1200].map(startMs => ({ midi: 69, startMs, endMs: startMs + 90 })),
    ];
    const out = solvePhinFingering(notes, opts);
    expectValid(notes, opts, out);
    expect(new Set(out.slice(0, 3).map(p => p!.string)).size).toBe(1);
    expect(new Set(out.slice(3).map(p => `${p!.string}:${p!.fret}`)).size).toBe(1);
  });

  it('is deterministic on a fast lai pattern from eval/truth (Tey Khong, 100 ms steps)', () => {
    const solfege: Record<string, number> = { ด: 60, ร: 62, ม: 64, ซ: 67, ล: 69 };
    const text = 'ม ม ซ ล ซ ม ซ ล ล ซ ล ล ด\' ล ร\' ล ด\' ซ ล ม ซ ล ล ม ซ ล ล ซ ม ซ ล ล ด ร ม ล, ซ,';
    const midis = text.split(' ').map(t => solfege[t[0]] + (t.includes("'") ? 12 : 0) - (t.includes(',') ? 12 : 0));
    const opts = optsFor('Am');
    const notes = seq(midis, 100);
    const a = solvePhinFingering(notes, opts);
    expectValid(notes, opts, a);
    expect(a.every(Boolean)).toBe(true);
    expect(solvePhinFingering(notes, opts)).toEqual(a);
    const crossings = a.filter((p, i) => i && p!.string !== a[i - 1]!.string).length;
    expect(crossings).toBeLessThan(notes.length * 0.6);
  });

  it.each([1440, 2000])('solves %i notes quickly', (count) => {
    const opts = optsFor('Am');
    const phrase = [57, 59, 60, 62, 64, 67, 69, 67, 64, 62, 60, 57];
    const notes: FingeringInput[] = Array.from({ length: count }, (_, i) => ({
      midi: phrase[i % phrase.length], startMs: i * 125, endMs: i * 125 + 110,
    }));
    const runs: number[] = [];
    for (let r = 0; r < 5; r++) {
      const t = performance.now();
      const out = solvePhinFingering(notes, opts);
      runs.push(performance.now() - t);
      if (r === 0) expectValid(notes, opts, out);
    }
    runs.sort((x, y) => x - y);
    console.log(`phin ${count} notes median ${runs[2].toFixed(1)} ms`);
    // shortcut: loose bound because parallel jest workers share the CPU.
    expect(runs[2]).toBeLessThan(1500);
  });

  it('keeps a playable subset of a chord that overstretches (Yai 53 + 88)', () => {
    const opts = optsFor('Am');
    const notes: FingeringInput[] = [{ midi: 53, startMs: 0, endMs: 400 }, { midi: 88, startMs: 0, endMs: 400 }];
    const out = solvePhinFingering(notes, opts);
    expectValid(notes, opts, out);
    expect(out.filter(Boolean)).toHaveLength(1);
  });

  it('avoids cutting a held string when another one fits, and still places an unavoidable cut', () => {
    const opts = optsFor('Am');
    const held: FingeringInput[] = [{ midi: 57, startMs: 0, endMs: 1000 }, { midi: 59, startMs: 100, endMs: 600 }];
    const a = solvePhinFingering(held, opts);
    expectValid(held, opts, a);
    expect(a[1]!.string).not.toBe(a[0]!.string);
    const drone: FingeringInput[] = [{ midi: 52, startMs: 0, endMs: 1000 }, { midi: 53, startMs: 100, endMs: 600 }];
    expect(solvePhinFingering(drone, opts).every(Boolean)).toBe(true);
  });

  it('keeps the hand anchor for a reachable hammer-on and gives it a new finger (Yai 71 -> 74)', () => {
    const opts = optsFor('Am');
    const notes: FingeringInput[] = [{ midi: 71, startMs: 0, endMs: 100 }, { midi: 74, startMs: 100, endMs: 200, tag: 'h' }];
    const out = solvePhinFingering(notes, opts);
    expect(out[1]!.box).toBe(out[0]!.box);
    expect(out[1]!.finger).not.toBe(out[0]!.finger);
  });

  it('stays fast on 60 heavily overlapping attacks', () => {
    const opts = optsFor('Am');
    const notes: FingeringInput[] = Array.from({ length: 60 }, (_, i) => ({ midi: 64, startMs: i * 50, endMs: i * 50 + 10000 }));
    const t = performance.now();
    const out = solvePhinFingering(notes, opts);
    expect(performance.now() - t).toBeLessThan(500); // shortcut: loose bound for shared CI CPUs, target ~100 ms
    expectValid(notes, opts, out);
  });

  it('does not force one string on a pull-off the hand cannot hold there', () => {
    const opts = optsFor('Am');
    // A4 locked on string 2 fret 7, then B3: fret 2 there is five frets away, so it crosses to string 3.
    const notes: FingeringInput[] = [
      { midi: 69, startMs: 0, endMs: 150, lockString: 2 }, { midi: 59, startMs: 150, endMs: 300, tag: 'p' },
    ];
    const out = solvePhinFingering(notes, opts);
    expectValid(notes, opts, out);
    expect(out[1]).toMatchObject({ string: 3, fret: 5 });
    // G4 then D4: the higher note is free, so it sits low on string 1 rather than at fret 7 on string 2.
    const free: FingeringInput[] = [{ midi: 67, startMs: 0, endMs: 150 }, { midi: 62, startMs: 150, endMs: 300, tag: 'p' }];
    const a = solvePhinFingering(free, opts);
    expectValid(free, opts, a);
    expect(a[0]).toMatchObject({ string: 1, fret: 3 });
  });

  it('keeps one hand position and rising fingers across a pull-off (string 2 fret 7 -> 4)', () => {
    const opts = optsFor('Am');
    const notes: FingeringInput[] = [
      { midi: 67, startMs: 0, endMs: 150, lockString: 2 }, { midi: 62, startMs: 150, endMs: 300, tag: 'p' },
    ];
    const out = solvePhinFingering(notes, opts);
    expectValid(notes, opts, out);
    expect(out[0]).toMatchObject({ string: 2, fret: 7, box: 4, finger: 4 });
    expect(out[1]).toMatchObject({ string: 2, fret: 4, box: 4, finger: 1 });
  });

  it('never inverts finger order inside one hand box', () => {
    const opts = optsFor('Am');
    const phrase = [67, 62, 69, 64, 60, 67, 65, 62, 57, 71, 74, 69, 62, 67];
    const notes = seq(phrase, 150).map((n, i): FingeringInput => ({ ...n, tag: i % 2 ? (phrase[i] > phrase[i - 1] ? 'h' : 'p') : null }));
    const out = solvePhinFingering(notes, opts);
    expectValid(notes, opts, out);
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1]!, b = out[i]!;
      if (a.box !== b.box || !a.fret || !b.fret) continue;
      expect((b.finger - a.finger) * (b.fret - a.fret)).toBeGreaterThanOrEqual(0);
    }
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1]!, b = out[i]!;
      if (!notes[i].tag || a.string !== b.string || !a.fret || !b.fret) continue;
      expect(Math.abs(a.fret - b.fret)).toBeLessThanOrEqual(3);
      expect(b.box).toBe(a.box);
    }
  });
});
