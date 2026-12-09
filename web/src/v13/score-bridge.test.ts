import { describe, expect, it } from "vitest";
import { PROFILES } from "../notemapper/profile";
import type { CompositionItem, StudioProject } from "./types";
import {
  compositionItemsToSheet,
  sheetToCompositionItems,
  syncProjectSheet,
  type BridgeMappedNote,
} from "./score-bridge";

const note = (
  id: string,
  midi: number,
  extra: Partial<Extract<CompositionItem, { type: "note" }>> = {},
): CompositionItem => ({ id, type: "note", midi, dur: 1, ...extra });

const rest = (id: string, dur = 1): CompositionItem => ({ id, type: "rest", dur });

const projectWith = (compositionItems: CompositionItem[], bpm = 120): StudioProject =>
  ({
    id: "p1",
    title: "test",
    composer: "",
    lyrics: "",
    bpm,
    musicalKey: "phin_pentatonic",
    instrument: "phin",
    refVideo: null,
    updatedAt: 0,
    layers: [],
    compositionItems,
  }) as StudioProject;

describe("compositionItemsToSheet", () => {
  it("keeps a variable beat grid after editing and rebuilding a project sheet", () => {
    const grid = [0, 600, 1200, 1600, 2000];
    const items = grid.map((t, i) => note(String(i), 60 + i, { startMs: t, endMs: t + 200 }));
    const cached = compositionItemsToSheet(items, { bpm: 120, beatTimesMs: grid });
    const project = projectWith(items);
    project.sheet = cached;
    project.compositionItems = [...items, note("new", 65, { startMs: 2400, endMs: 2600 })];
    const rebuilt = syncProjectSheet(project);
    expect(rebuilt.beatTimesMs).toEqual(grid);
    expect(rebuilt.bars?.flatMap(b => b.cells).slice(0, 6).map(c => c.notes)).toEqual([[0], [1], [2], [3], [4], [5]]);
  });
  it("builds a renderable timed sheet with 1-based strings, frets, Thai syllables and bars", () => {
    const items: CompositionItem[] = [
      note("a", 60, { stringIdx: 0, fret: 0, tag: null }),
      note("b", 62, { stringIdx: 1, fret: 2, tag: "h" }),
      note("c", 64, { dur: 2, stringIdx: 2, fret: 4, tag: null }),
    ];

    const sheet = compositionItemsToSheet(items, { bpm: 120 });

    expect(sheet.bpm).toBe(120);
    expect(sheet.lines).toBeNull();
    expect(sheet.notes).toHaveLength(3);
    sheet.notes.forEach((n, i) => {
      const item = items[i] as Extract<CompositionItem, { type: "note" }>;
      expect(n.index).toBe(i);
      expect(n.midi).toBe(item.midi);
      expect(n.string).toBe(item.stringIdx! + 1);
      expect(n.fret).toBe(item.fret);
      expect(typeof n.syllable).toBe("string");
      expect((n as BridgeMappedNote).thai.length).toBeGreaterThan(0);
      expect((n as BridgeMappedNote).unsure).toBe(false);
    });
    // ด = C4 by default (BPM 120 -> one beat = 500 ms).
    expect(sheet.notes.map((n) => n.syllable)).toEqual(["ด", "ร", "ม"]);
    expect(sheet.notes.map((n) => n.text)).toEqual(["ด", "ร(h)", "ม"]);
    expect(sheet.notes.map((n) => n.start_ms)).toEqual([0, 500, 1000]);

    expect(sheet.bars).not.toBeNull();
    const cells = sheet.bars!.flatMap((bar) => bar.cells);
    expect(cells).toHaveLength(4);
    expect(cells[0]).toMatchObject({ startMs: 0, notes: [0] });
    expect(cells[1]).toMatchObject({ startMs: 500, notes: [1] });
    expect(cells[2]).toMatchObject({ startMs: 1000, notes: [2] });
    expect(cells[3].notes).toEqual([]);
  });

  it("falls back to Free-Time lines when bpm is 0", () => {
    const sheet = compositionItemsToSheet([note("a", 60), note("b", 62)], { bpm: 0 });
    expect(sheet.bpm).toBeNull();
    expect(sheet.bars).toBeNull();
    expect(sheet.lines).toEqual([[0, 1]]);
  });

  it("floats chord items above the next note without a phantom rest", () => {
    const items: CompositionItem[] = [
      { id: "c", type: "chord", chord: "Am", dur: 2 },
      note("a", 60, { dur: 1 }),
    ];
    const sheet = compositionItemsToSheet(items, { bpm: 120 });
    expect(sheet.notes).toHaveLength(1);
    // The chord no longer advances the cursor, so the note stays on beat 1.
    expect(sheet.notes[0].start_ms).toBe(0);
  });

  it("honours the musical key when choosing ด (doMidi)", () => {
    const items: CompositionItem[] = [note("a", 62, { dur: 1 })];
    const cMajor = compositionItemsToSheet(items, { bpm: 120, musicalKey: "C_major" });
    const dMinor = compositionItemsToSheet(items, { bpm: 120, musicalKey: "D_minor" });
    // D4 is ร (re) relative to C, but ด (do) relative to D minor.
    expect(cMajor.notes[0].syllable).toBe("ร");
    expect(dMinor.notes[0].syllable).toBe("ด");
    expect(dMinor.doMidi).toBe(62);
  });

  it("renders the Em tuning as E4–B3–E3 instead of Gm", () => {
    const sheet = compositionItemsToSheet([note("a", 59, { dur: 1 })], {
      bpm: 120,
      instrument: "phin",
      tuning: "Em",
    });
    const profile = PROFILES.phin;
    expect(sheet.tuning).toBe("Em");
    expect(profile.tunings.Em.strings).toEqual(["E4", "B3", "E3"]);
  });
});

describe("sheetToCompositionItems", () => {
  it("preserves midi, 0-based stringIdx, fret and tag, and restores rests", () => {
    const items: CompositionItem[] = [
      note("a", 64, { stringIdx: 0, fret: 0, tag: "h" }),
      rest("r", 1),
      note("b", 67, { stringIdx: 1, fret: 3, tag: null }),
    ];

    const sheet = compositionItemsToSheet(items, { bpm: 120 });
    const back = sheetToCompositionItems(sheet);
    const notes = back.filter((i): i is Extract<CompositionItem, { type: "note" }> => i.type === "note");
    const rests = back.filter((i): i is Extract<CompositionItem, { type: "rest" }> => i.type === "rest");

    expect(notes.map((n) => n.midi)).toEqual([64, 67]);
    expect(notes.map((n) => n.stringIdx)).toEqual([0, 1]);
    expect(notes.map((n) => n.fret)).toEqual([0, 3]);
    expect(notes.map((n) => n.tag)).toEqual(["h", null]);
    expect(notes.map((n) => [n.startMs, n.endMs])).toEqual([
      [0, 500],
      [1000, 1500],
    ]);

    expect(rests).toHaveLength(1);
    expect(rests[0]).toMatchObject({ dur: 1, startMs: 500, endMs: 1000 });
  });

  it("uses dur 1 for every note on a Free-Time sheet", () => {
    const sheet = compositionItemsToSheet([note("a", 60, { startMs: 0, endMs: 900 })], { bpm: 0 });
    const [item] = sheetToCompositionItems(sheet);
    expect(item).toMatchObject({ type: "note", midi: 60, dur: 1 });
  });
});

describe("round-trip compositionItems -> Sheet -> compositionItems", () => {
  it("keeps the pitch sequence and legato techniques", () => {
    const tags: (null | "h" | "p" | "~")[] = [null, "h", "p", "~"];
    const items: CompositionItem[] = [60, 62, 64, 65].map((midi, i) =>
      note(`n${i}`, midi, {
        dur: 1,
        stringIdx: 0,
        fret: i,
        tag: tags[i] ?? null,
      }),
    );

    const sheet = compositionItemsToSheet(items, { bpm: 100 });
    const back = sheetToCompositionItems(sheet);
    const notes = back.filter((i): i is Extract<CompositionItem, { type: "note" }> => i.type === "note");

    expect(notes.map((n) => n.midi)).toEqual([60, 62, 64, 65]);
    expect(notes.map((n) => n.tag)).toEqual([null, "h", "p", "~"]);
    expect(notes.map((n) => n.dur)).toEqual([1, 1, 1, 1]);
    expect(notes.map((n) => n.stringIdx)).toEqual([0, 0, 0, 0]);
    expect(notes.map((n) => n.fret)).toEqual([0, 1, 2, 3]);
  });
});

describe("syncProjectSheet", () => {
  it("rebuilds a missing sheet and reuses a matching cached one", () => {
    const project = projectWith([note("a", 60), note("b", 62)], 120);
    const built = syncProjectSheet(project);
    expect(built.notes.map((n) => n.midi)).toEqual([60, 62]);
    expect(built.bpm).toBe(120);

    const cached = syncProjectSheet({ ...project, sheet: built });
    expect(cached).toBe(built);
  });

  it("rebuilds when the cached sheet is stale", () => {
    const project = projectWith([note("a", 60)], 120);
    const stale = compositionItemsToSheet([note("x", 72)], { bpm: 120 });
    const rebuilt = syncProjectSheet({ ...project, sheet: stale });
    expect(rebuilt).not.toBe(stale);
    expect(rebuilt.notes.map((n) => n.midi)).toEqual([60]);
  });
});
