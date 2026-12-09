import { describe, expect, it } from "vitest";
import type { PitchContourEvent } from "../events";
import { isLegatoUnsure, needsReview, noteFlag } from "../sheetview";
import { fitGuitarChords } from "../../../profiles/guitar-chords";
import { assignStrings, BASE_HAND, detectDoPc, LEGATO_STRING_PENALTY, mapSheet, moveCost, PHIN_HAND, sheetToText } from "./mapper";
import type { InstrumentProfile } from "./profile";
import { noteNameToMidi } from "./pitch";
import { PROFILES } from "./profile";

const ev = (midi: number, start: number, dur = 400, tag: PitchContourEvent["legato_marker"] = null): PitchContourEvent => ({
  start_ms: start,
  end_ms: start + dur,
  midi_pitch: midi,
  confidence: 0.9,
  legato_marker: tag,
});

const seq = (names: string[], stepMs = 500) => names.map((n, i) => ev(noteNameToMidi(n), i * stepMs, stepMs - 50));

it("places accelerating notes using beat anchors while retaining real timestamps", () => {
  const times = [0, 600, 1200, 1600, 2000];
  const sheet = mapSheet(times.map((t, i) => ev(60 + i, t, 200)), {
    profile: PROFILES.phin, lai: "yai", bpm: 120, beatTimesMs: times,
  });
  expect(sheet.bars?.flatMap(b => b.cells).slice(0, 5).map(c => c.notes)).toEqual([[0], [1], [2], [3], [4]]);
  expect(sheet.notes.map(n => n.start_ms)).toEqual(times);
});

describe("mapSheet: solfege", () => {
  it("maps lai yai (ด = C) and keeps the A-home notes readable", () => {
    const s = mapSheet(seq(["A3", "C4", "D4", "E4", "G4", "A4", "C5"]), { profile: PROFILES.phin, lai: "yai" });
    expect(s.notes.map((n) => n.text).join(" ")).toBe("ล, ด ร ม ซ ล ด'");
    expect(s.notes.every((n) => n.inScale)).toBe(true);
  });

  it("applies the semitone offset", () => {
    const s = mapSheet(seq(["C#4", "D#4"]), { profile: PROFILES.phin, lai: "yai", offset: 1 });
    expect(s.notes.map((n) => n.syllable)).toEqual(["ด", "ร"]);
  });

  it("flags notes outside the lai scale", () => {
    const s = mapSheet(seq(["C4", "F4"]), { profile: PROFILES.phin, lai: "yai" });
    expect(s.notes.map((n) => n.inScale)).toEqual([true, false]);
  });

  it("writes tags into the text", () => {
    const s = mapSheet([ev(60, 0), ev(62, 300, 300, "h"), ev(64, 600, 300, "~")], { profile: PROFILES.phin, lai: "yai" });
    expect(s.notes.map((n) => n.text)).toEqual(["ด", "ร(h)", "ม(~)"]);
  });

  it("propagates legato confidence/source and flags uncertain AI tags for review", () => {
    const events: PitchContourEvent[] = [
      { ...ev(60, 0, 250, null) },
      { ...ev(62, 300, 250, "h"), legato_confidence: 0.3, legato_source: "ai" },
      { ...ev(64, 600, 250, "p"), legato_confidence: 0.85, legato_source: "ai" },
      { ...ev(67, 900, 250, "h"), legato_confidence: 0.2, legato_source: "user" },
    ];
    const s = mapSheet(events, { profile: PROFILES.phin, lai: "yai" });
    expect(s.notes[0].legatoConfidence).toBeNull();
    expect(s.notes[0].legatoSource).toBeNull();
    expect(s.notes[1]).toMatchObject({ legatoConfidence: 0.3, legatoSource: "ai" });

    expect(isLegatoUnsure(s.notes[0])).toBe(false);
    expect(isLegatoUnsure(s.notes[1])).toBe(true);
    expect(needsReview(s.notes[1])).toBe(true);
    expect(noteFlag(s.notes[1])).toBe("unsure");

    expect(isLegatoUnsure(s.notes[2])).toBe(false);
    expect(isLegatoUnsure(s.notes[3])).toBe(false);
  });

  it("detects ด automatically for guitar auto key", () => {
    const g = seq(["G3", "A3", "B3", "C4", "D4", "E4", "F#4", "G4", "D4", "G3"]);
    expect(detectDoPc(g)).toBe(7); // G major
    const s = mapSheet(g, { profile: PROFILES.guitar, lai: "auto" });
    expect(s.notes[0].text).toBe("ด");
  });
});

describe("assignStrings", () => {
  it("keeps a phin melody on the melody strings with small hand moves", () => {
    const melody = ["E4", "G4", "A4", "C5", "A4", "G4", "E4", "D4", "C4", "A3"].map((n) => ({ midi: noteNameToMidi(n), tag: null }));
    const pos = assignStrings(melody, PROFILES.phin, "yai");
    expect(pos.every((p) => p && [1, 2].includes(p.string))).toBe(true);
    expect(pos[0]).toEqual({ string: 1, fret: 0 });
  });

  it("returns null for notes the instrument cannot play and continues after them", () => {
    const pos = assignStrings(
      [30, 64, 67].map((midi) => ({ midi, tag: null })),
      PROFILES.phin,
      "yai",
    );
    expect(pos[0]).toBeNull();
    expect(pos[1]).not.toBeNull();
    expect(pos[2]).not.toBeNull();
  });

  it("keeps hammer-ons on the same string", () => {
    const pos = assignStrings(
      [
        { midi: noteNameToMidi("A3"), tag: null },
        { midi: noteNameToMidi("E4"), tag: "h" },
      ],
      PROFILES.phin,
      "yai",
    );
    expect(pos[0]!.string).toBe(pos[1]!.string);
  });

  it("uses 6 strings for guitar", () => {
    const pos = assignStrings([{ midi: noteNameToMidi("E2"), tag: null }], PROFILES.guitar, "standard");
    expect(pos[0]).toEqual({ string: 6, fret: 0 });
  });
});

describe("bars and Free-Time", () => {
  it("lays out 4-beat bars with - for empty beats", () => {
    // 120 BPM -> 500 ms per beat. Notes on beats 0,1,3 then 4 (next bar), two notes in beat 5.
    const e = [ev(60, 0), ev(62, 500), ev(64, 1500), ev(67, 2000), ev(69, 2500, 200), ev(72, 2750, 200)];
    const s = mapSheet(e, { profile: PROFILES.phin, lai: "yai", bpm: 120 });
    expect(sheetToText(s)).toBe("| ด ร - ม | ซ ลด' - - |");
  });

  it("groups Free-Time phrases on long silences", () => {
    const e = [ev(60, 0, 300), ev(62, 400, 300), ev(64, 3000, 300)];
    const s = mapSheet(e, { profile: PROFILES.phin, lai: "yai", bpm: null });
    expect(s.bars).toBeNull();
    expect(sheetToText(s)).toBe("ด ร\nม");
  });

  it("maps all notes in a 30 s clip", () => {
    const names = ["A3", "C4", "D4", "E4", "G4", "A4", "G4", "E4"];
    const e = Array.from({ length: 300 }, (_, i) => ev(noteNameToMidi(names[i % names.length]), i * 100, 90));
    const result = mapSheet(e, { profile: PROFILES.phin, lai: "yai", bpm: 100 });
    expect(result.notes).toHaveLength(e.length);
  });
});

describe("assignStrings: h/p pairs stay on one string", () => {
  const open = PROFILES.guitar.tunings.standard.strings.map(noteNameToMidi);
  const playable = (m: number) => open.map((o, i) => ({ s: i + 1, f: m - o })).filter((p) => p.f >= 0 && p.f <= PROFILES.guitar.max_fret);
  const strings = (a: number, b: number, tag: PitchContourEvent["legato_marker"]) =>
    assignStrings(
      [
        { midi: a, tag: null },
        { midi: b, tag },
      ],
      PROFILES.guitar,
      "standard",
    ).map((p) => p?.string);

  it("keeps the pair on the same string whenever both notes are playable there", () => {
    let untaggedMoved = 0;
    for (let a = 52; a <= 76; a++) {
      for (let b = a - 4; b <= a + 4; b++) {
        if (a === b) continue;
        const common = playable(a).some((p) => playable(b).some((q) => q.s === p.s));
        if (!common) continue;
        for (const tag of ["h", "p"] as const) {
          const [x, y] = strings(a, b, tag);
          expect(y).toBe(x);
        }
        const [x0, y0] = strings(a, b, null);
        if (x0 !== y0) untaggedMoved++;
      }
    }
    expect(untaggedMoved).toBeGreaterThan(0); // the penalty is what keeps them together
  });
});

it("maps a capo chord to separate strings with capo-relative frets", () => {
  const pitches = [57, 62, 66, 69];
  const events = pitches.map((midi) => ev(midi, 0, 200));
  const notes = mapSheet(events, { profile: PROFILES.guitar, lai: "auto", capo: 2 }).notes;
  expect(new Set(notes.map((note) => note.string)).size).toBe(pitches.length);
  for (const note of notes) {
    const open = PROFILES.guitar.tunings.standard.strings[note.string! - 1];
    expect(noteNameToMidi(open) + 2 + note.fret!).toBe(note.midi);
  }
});

/** The per-note Viterbi as it was before onset groups; single-note sequences must still match it exactly. */
function legacyAssign(
  notes: { midi: number; tag: PitchContourEvent["legato_marker"]; startMs?: number; stringHint?: number | null }[],
  profile: InstrumentProfile,
  tuningId: string,
) {
  type Pos = { string: number; fret: number };
  const open = profile.tunings[tuningId].strings.map((n) => noteNameToMidi(n));
  const melody = new Set(profile.melody_strings);
  const options: Pos[][] = notes.map(({ midi, stringHint }) => {
    const ps: Pos[] = [];
    open.forEach((o, i) => {
      const fret = midi - o;
      if (fret >= 0 && fret <= profile.max_fret) ps.push({ string: i + 1, fret });
    });
    const forced = ps.filter((p) => p.string === stringHint);
    return forced.length ? forced : ps;
  });
  const emit = (p: Pos) => p.fret * 0.08 + (melody.has(p.string) ? 0 : 1.0);
  const move = (a: Pos, b: Pos, tag: PitchContourEvent["legato_marker"]) => {
    let c = 0;
    if (a.string !== b.string) c += 0.6;
    if (a.fret > 0 && b.fret > 0) c += Math.abs(a.fret - b.fret) * 0.3;
    if ((tag === "h" || tag === "p") && a.string !== b.string) c += LEGATO_STRING_PENALTY;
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
      } else if (prevCost.length === 1 && Number.isFinite(prevCost[0])) best = prevCost[0];
      cost.push(best + emit(p));
      bp.push(bestJ);
    }
    costs.push(cost);
    back.push(bp);
    if (opts.length) {
      prev = opts;
      prevCost = cost;
    } else {
      prevCost = [prevCost.length ? Math.min(...prevCost) : 0];
      prev = [];
    }
  });
  const out: (Pos | null)[] = new Array(notes.length).fill(null);
  let i = notes.length - 1;
  while (i >= 0) {
    if (!options[i].length) {
      i--;
      continue;
    }
    let k = costs[i].indexOf(Math.min(...costs[i]));
    while (i >= 0 && options[i].length) {
      out[i] = options[i][k];
      k = back[i][k];
      i--;
      if (k < 0) break;
    }
  }
  return profile.id === "guitar" ? fitGuitarChords(notes.map((n) => n.startMs), options, out) : out;
}

let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

describe("assignStrings: phin hand model (W2-7)", () => {
  const phinOpen = PROFILES.phin.tunings.yai.strings.map(noteNameToMidi);
  const at = (midi: number, startMs: number, tag: PitchContourEvent["legato_marker"] = null, stringHint: number | null = null) => ({ midi, tag, startMs, stringHint });
  const fretsOf = (midi: number) => phinOpen.map((o, i) => ({ string: i + 1, fret: midi - o })).filter((p) => p.fret >= 0 && p.fret <= PROFILES.phin.max_fret);

  it("moveCost: base is 0.3 per fret; phin scales by 1/(1+fret/12) so high-neck moves are cheaper", () => {
    const a = { string: 1, fret: 2 };
    expect(moveCost(a, { string: 1, fret: 4 }, null, BASE_HAND)).toBeCloseTo(0.6);
    expect(moveCost(a, { string: 1, fret: 4 }, null, PHIN_HAND)).toBeCloseTo(0.6 / (1 + 3 / 12));
    const low = moveCost({ string: 1, fret: 1 }, { string: 1, fret: 3 }, null, PHIN_HAND);
    const high = moveCost({ string: 1, fret: 13 }, { string: 1, fret: 15 }, null, PHIN_HAND);
    expect(high).toBeLessThan(low);
    expect(moveCost({ string: 1, fret: 0 }, { string: 1, fret: 9 }, null, PHIN_HAND)).toBe(0); // open strings: no fret distance
  });

  it("charges extra per fret above 7 (prefers the lower fret on another string)", () => {
    // first note forced to string 2 fret 8 (F4); G4 is then string 2 fret 10 (short move) or string 1 fret 3
    const notes = [at(65, 0, null, 2), at(67, 500)];
    expect(assignStrings(notes, PROFILES.phin, "yai")[1]).toEqual({ string: 1, fret: 3 });
    expect(legacyAssign(notes, PROFILES.phin, "yai")[1]).toEqual({ string: 2, fret: 10 });
  });

  it("keeps fretted notes of a group within 4 frets whenever such a fingering exists", () => {
    let checked = 0;
    for (let i = 0; i < 400; i++) {
      const size = 2 + Math.floor(rnd() * 2);
      const midis = Array.from({ length: size }, () => 52 + Math.floor(rnd() * 30));
      const pos = assignStrings(midis.map((m, k) => at(m, k * 5)), PROFILES.phin, "yai");
      // brute force: does a distinct-string all-placed fingering within 4 frets exist?
      const reachable = (k: number, used: number[], frets: number[]): boolean =>
        k === midis.length ||
        fretsOf(midis[k]).some((p) => {
          if (used.includes(p.string)) return false;
          const f = p.fret > 0 ? [...frets, p.fret] : frets;
          return (f.length < 2 || Math.max(...f) - Math.min(...f) <= 4) && reachable(k + 1, [...used, p.string], f);
        });
      if (!reachable(0, [], [])) continue;
      checked++;
      const fretted = pos.map((p) => p!.fret).filter((f) => f > 0);
      if (fretted.length > 1) expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(4);
    }
    expect(checked).toBeGreaterThan(50);
  });

  it("falls back to the widest-needed fingering when no 4-fret shape exists", () => {
    const pos = assignStrings([at(52 + 12, 0), at(52 + 13, 5), at(52 + 24, 10)], PROFILES.phin, "yai"); // C4... high E5: no shape
    expect(pos.every(Boolean)).toBe(true);
  });

  it("keeps h/p notes on the previous note's string whenever both are playable there", () => {
    let kept = 0;
    for (let a = 52; a <= 76; a++) {
      for (let b = a - 5; b <= a + 5; b++) {
        if (a === b) continue;
        const common = fretsOf(a).some((p) => fretsOf(b).some((q) => q.string === p.string));
        if (!common) continue;
        for (const tag of ["h", "p"] as const) {
          const [x, y] = assignStrings([at(a, 0), at(b, 500, tag)], PROFILES.phin, "yai");
          expect(y!.string).toBe(x!.string);
          kept++;
        }
      }
    }
    expect(kept).toBeGreaterThan(50);
  });

  it("falls back gracefully when an h/p note cannot share the previous string", () => {
    // E5 is playable only on string 1, so the h note cannot share string 3 with E3
    const pos = assignStrings([at(noteNameToMidi("E3"), 0), at(noteNameToMidi("E5"), 500, "h")], PROFILES.phin, "yai");
    expect(pos.every(Boolean)).toBe(true);
  });
});

describe("assignStrings: onset groups", () => {
  const at = (name: string, startMs: number, tag: PitchContourEvent["legato_marker"] = null) => ({ midi: noteNameToMidi(name), tag, startMs });

  it("puts a phin octave pair (A3 + A4 together) on two different strings", () => {
    const [a, b] = assignStrings([at("A3", 0), at("A4", 10)], PROFILES.phin, "yai");
    expect(a && b).toBeTruthy();
    expect(a!.string).not.toBe(b!.string);
  });

  it("gives a three-note group on the 3-string phin three distinct strings", () => {
    const pos = assignStrings([at("E3", 0), at("A3", 5), at("E4", 30)], PROFILES.phin, "yai");
    expect(pos.every(Boolean)).toBe(true);
    expect(new Set(pos.map((p) => p!.string)).size).toBe(3);
  });

  it("keeps the hand in place for the melody after a pair", () => {
    const pos = assignStrings([at("A3", 0), at("E4", 0), at("G4", 500)], PROFILES.phin, "yai");
    expect(pos[1]).toEqual({ string: 1, fret: 0 });
    expect(pos[2]).toEqual({ string: 1, fret: 3 });
  });

  it("leaves notes beyond the string count unassigned and a note 41 ms later separate", () => {
    const four = assignStrings([at("E3", 0), at("A3", 1), at("E4", 2), at("A4", 3)], PROFILES.phin, "yai");
    expect(four.filter(Boolean)).toHaveLength(3);
    const apart = assignStrings([at("A3", 0), at("A3", 41)], PROFILES.phin, "yai");
    expect(apart[0]).toEqual(apart[1]);
  });

  it("guitar is unchanged: matches the per-note Viterbi exactly for single-note sequences", () => {
    const notes = Array.from({ length: 300 }, (_, i) => ({
      midi: 38 + Math.floor(rnd() * 40) - 3,
      tag: ([null, null, "h", "p", "~"] as const)[Math.floor(rnd() * 5)],
      startMs: i * 120,
      stringHint: rnd() < 0.1 ? 1 + Math.floor(rnd() * 3) : null,
    }));
    expect(assignStrings(notes, PROFILES.guitar, "standard")).toEqual(legacyAssign(notes, PROFILES.guitar, "standard"));
  });

  it("fingers notes of different parts independently", () => {
    const together = [at("A4", 0), at("A4", 0)];
    const [x, y] = assignStrings(together, PROFILES.phin, "yai");
    expect(x!.string).not.toBe(y!.string);
    const parted = assignStrings(together.map((n, i) => ({ ...n, part: i })), PROFILES.phin, "yai");
    expect(parted[0]).toEqual(parted[1]);
  });
});
