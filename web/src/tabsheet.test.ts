import { afterEach, describe, expect, it, vi } from "vitest";
import type { PitchContourEvent } from "./events";
import { docHeadLines, type ExportDoc } from "./export";
import { mapSheet } from "./notemapper/mapper";
import { noteNameToMidi } from "./notemapper/pitch";
import { PROFILES } from "./notemapper/profile";
import { renderTabSheet, slidePath, tabRows, tupletBracketPath, tupletCount } from "./tabsheet";

const ev = (name: string, start: number): PitchContourEvent => ({
  start_ms: start,
  end_ms: start + 200,
  midi_pitch: noteNameToMidi(name),
  confidence: 0.9,
  legato_marker: null,
});

// 120 BPM: beat = 500 ms. Beat 1: one note, beat 2: two notes, beat 3: empty, beat 4: four notes.
const events = [ev("A3", 0), ev("C4", 500), ev("D4", 750), ev("E4", 1500), ev("A4", 1625), ev("C5", 1750), ev("E4", 1875)];
const sheet = mapSheet(events, { profile: PROFILES.phin, lai: "yai", bpm: 120 });

describe("tabRows", () => {
  it("makes one slot per note and one per empty beat, grouped by beat for beams", () => {
    const [row] = tabRows(sheet);
    expect(row.bars).toEqual([{ at: 0, number: 1 }]);
    expect(row.slots.map((s) => s.kind)).toEqual(["note", "note", "note", "rest", "note", "note", "note", "note"]);
    const of = row.slots.map((s) => (s.kind === "note" ? s.of : 0));
    expect(of).toEqual([1, 2, 2, 0, 4, 4, 4, 4]);
  });

  it("lays Free-Time phrases out without bars", () => {
    const free = mapSheet(events, { profile: PROFILES.phin, lai: "yai", bpm: null });
    const rows = tabRows(free);
    expect(rows.every((r) => r.bars.length === 0)).toBe(true);
    expect(rows.flatMap((r) => r.slots)).toHaveLength(events.length);
  });
});

describe("tabRows layout", () => {
  const many = Array.from({ length: 24 }, (_, i) => ev(["A3", "C4", "D4", "E4"][i % 4], i * 500));
  const long = mapSheet(many, { profile: PROFILES.phin, lai: "yai", bpm: 120 });

  it("groups exactly barsPerRow bars and records time spans", () => {
    for (const per of [1, 2]) {
      const rows = tabRows(long, { barsPerRow: per });
      expect(rows.length).toBeGreaterThan(1);
      expect(rows.slice(0, -1).every((r) => r.bars.length === per)).toBe(true);
      expect(rows[0].firstBar).toBe(0);
      expect(rows[1].startMs).toBe(rows[0].endMs);
      expect(rows[1].firstNote).toBeGreaterThan(rows[0].firstNote);
    }
  });

  it("splits Free-Time phrases by notesPerRow", () => {
    const free = mapSheet(many, { profile: PROFILES.phin, lai: "yai", bpm: null });
    const rows = tabRows(free, { notesPerRow: 5 });
    expect(rows.every((r) => r.slots.length <= 5)).toBe(true);
    expect(rows.flatMap((r) => r.slots)).toHaveLength(many.length);
    expect(rows[0].firstBar).toBe(-1);
  });

  it("works for 6-string guitar", () => {
    const g = mapSheet(many, { profile: PROFILES.guitar, lai: "yai", bpm: 120 });
    const rows = tabRows(g, { barsPerRow: 2 });
    expect(rows.flatMap((r) => r.slots.filter((s) => s.kind === "note"))).toHaveLength(many.length);
  });
});

describe("docHeadLines", () => {
  it("shows tempo and the open strings like a tab book page", () => {
    const d: ExportDoc = {
      title: "t",
      instrument: "พิณ 3 สาย",
      lai: "ลายใหญ่",
      tuning: "ลายใหญ่ (Am)",
      tuningNotes: ["E4", "A3", "E3"],
      offset: 0,
      pos: "tab",
      strings: 3,
      sheet,
    };
    const [, second] = docHeadLines(d);
    expect(second).toBe("♩ = 120 · ตั้งสาย ลายใหญ่ (Am): E4 A3 E3");
  });
});

interface MockSvgNode {
  tagName: string;
  attrs: Record<string, string>;
  classes: Set<string>;
  textContent: string;
  children: MockSvgNode[];
  setAttribute(k: string, v: string): void;
  appendChild(child: MockSvgNode): MockSvgNode;
  classList: { add(c: string): void; contains(c: string): boolean };
}

function makeMockSvgNode(tagName: string): MockSvgNode {
  const classes = new Set<string>();
  const attrs: Record<string, string> = {};
  const node: MockSvgNode = {
    tagName,
    attrs,
    classes,
    textContent: "",
    children: [],
    setAttribute(k: string, v: string) {
      attrs[k] = v;
      if (k === "class") {
        classes.clear();
        for (const c of v.split(/\s+/).filter(Boolean)) classes.add(c);
      }
    },
    appendChild(child: MockSvgNode) {
      node.children.push(child);
      return child;
    },
    classList: {
      add(c: string) {
        classes.add(c);
        attrs.class = [...classes].join(" ");
      },
      contains(c: string) {
        return classes.has(c);
      },
    },
  };
  return node;
}

describe("renderTabSheet legato-unsure indicators", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders H?/P? with legato-unsure classes and title warning for uncertain AI tags, but hides them in print", () => {
    vi.stubGlobal("document", {
      createElementNS: (_ns: string, tag: string) => makeMockSvgNode(tag),
    });

    const tagEvents: PitchContourEvent[] = [
      { start_ms: 0, end_ms: 200, midi_pitch: noteNameToMidi("A3"), confidence: 0.9, legato_marker: null },
      { start_ms: 250, end_ms: 450, midi_pitch: noteNameToMidi("C4"), confidence: 0.9, legato_marker: "h", legato_confidence: 0.3, legato_source: "ai" },
      { start_ms: 500, end_ms: 700, midi_pitch: noteNameToMidi("A3"), confidence: 0.9, legato_marker: "p", legato_confidence: 0.2, legato_source: "ai" },
      { start_ms: 750, end_ms: 950, midi_pitch: noteNameToMidi("C4"), confidence: 0.9, legato_marker: "h", legato_confidence: 1, legato_source: "user" },
    ];
    const tagSheet = mapSheet(tagEvents, { profile: PROFILES.phin, lai: "yai", bpm: null });

    const [svg] = renderTabSheet(tagSheet, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    const noteGroups = svg.children.filter((c) => c.tagName === "g" && c.classList.contains("n"));
    expect(noteGroups).toHaveLength(4);

    // AI-uncertain H
    expect(noteGroups[1].classList.contains("legato-unsure")).toBe(true);
    const hTag = noteGroups[1].children.find((c) => c.tagName === "text" && c.classList.contains("tag"));
    expect(hTag?.textContent).toBe("H?");
    expect(hTag?.classList.contains("legato-unsure")).toBe(true);
    const hTitle = noteGroups[1].children.find((c) => c.tagName === "title");
    expect(hTitle?.textContent).toContain(" · เทคนิค AI ไม่แน่ใจ (ควรตรวจ)");

    // AI-uncertain P
    expect(noteGroups[2].classList.contains("legato-unsure")).toBe(true);
    const pTag = noteGroups[2].children.find((c) => c.tagName === "text" && c.classList.contains("tag"));
    expect(pTag?.textContent).toBe("P?");
    expect(pTag?.classList.contains("legato-unsure")).toBe(true);

    // User-confirmed H
    expect(noteGroups[3].classList.contains("legato-unsure")).toBe(false);
    const userTag = noteGroups[3].children.find((c) => c.tagName === "text" && c.classList.contains("tag"));
    expect(userTag?.textContent).toBe("H");
    expect(userTag?.classList.contains("legato-unsure")).toBe(false);
    const userTitle = noteGroups[3].children.find((c) => c.tagName === "title");
    expect(userTitle?.textContent).not.toContain("เทคนิค AI ไม่แน่ใจ");

    // Print mode suppresses unsure markers
    const [printSvg] = renderTabSheet(tagSheet, { strings: 3, staff: true, print: true }) as unknown as MockSvgNode[];
    const printGroups = printSvg.children.filter((c) => c.tagName === "g" && c.classList.contains("n"));
    expect(printGroups[1].classList.contains("legato-unsure")).toBe(false);
    const printHTag = printGroups[1].children.find((c) => c.tagName === "text" && c.classList.contains("tag"));
    expect(printHTag?.textContent).toBe("H");
    expect(printHTag?.classList.contains("legato-unsure")).toBe(false);
  });

  it("sets accessibility attributes on interactive rows/notes and omits them in print mode", () => {
    vi.stubGlobal("document", {
      createElementNS: (_ns: string, tag: string) => makeMockSvgNode(tag),
    });

    const a11yEvents: PitchContourEvent[] = [
      { start_ms: 0, end_ms: 200, midi_pitch: noteNameToMidi("A3"), confidence: 0.9, legato_marker: null },
      { start_ms: 500, end_ms: 700, midi_pitch: noteNameToMidi("C#4"), confidence: 0.2, legato_marker: "h", legato_confidence: 0.3, legato_source: "ai" },
    ];
    const a11ySheet = mapSheet(a11yEvents, { profile: PROFILES.phin, lai: "yai", bpm: null });

    const [svg] = renderTabSheet(a11ySheet, { strings: 3, staff: true, selected: 1 }) as unknown as MockSvgNode[];
    expect(svg.attrs.role).toBe("group");

    const noteGroups = svg.children.filter((c) => c.tagName === "g" && c.classList.contains("n"));
    expect(noteGroups).toHaveLength(2);

    expect(noteGroups[0].attrs.tabindex).toBe("0");
    expect(noteGroups[0].attrs.role).toBe("button");
    expect(noteGroups[0].attrs["aria-pressed"]).toBe("false");
    expect(noteGroups[0].attrs["aria-label"]).toContain("โน้ต");
    expect(noteGroups[0].attrs["aria-label"]).toContain("เวลา 0.00 วินาที");

    expect(noteGroups[1].attrs.tabindex).toBe("0");
    expect(noteGroups[1].attrs.role).toBe("button");
    expect(noteGroups[1].attrs["aria-pressed"]).toBe("true");
    expect(noteGroups[1].attrs["aria-label"]).toContain("เทคนิค h");
    expect(noteGroups[1].attrs["aria-label"]).toContain("AI ไม่แน่ใจควรตรวจ");
    expect(noteGroups[1].attrs["aria-label"]).toContain("ไม่แน่ใจ");
    expect(noteGroups[1].attrs["aria-label"]).toContain("นอกบันไดเสียง");

    const [printSvg] = renderTabSheet(a11ySheet, { strings: 3, staff: true, print: true, selected: 1 }) as unknown as MockSvgNode[];
    expect(printSvg.attrs.role).toBe("img");
    const printGroups = printSvg.children.filter((c) => c.tagName === "g" && c.classList.contains("n"));
    for (const g of printGroups) {
      expect(g.attrs.tabindex).toBeUndefined();
      expect(g.attrs.role).toBeUndefined();
      expect(g.attrs["aria-pressed"]).toBeUndefined();
      expect(g.attrs["aria-label"]).toBeUndefined();
    }
  });
});

import { arcClass, arcPath, arcSpans, setScorePlayhead, techniqueLabel } from "./tabsheet";

describe("H/P arc helpers", () => {
  it("classes: solid when sure or user-confirmed, dashed amber (unsure) for AI guesses, plain in print", () => {
    expect(arcClass("h", false)).toBe("arc arc-h");
    expect(arcClass("p", false)).toBe("arc arc-p");
    expect(arcClass("h", true)).toBe("arc arc-h unsure");
    expect(arcClass("p", false, true)).toBe("arc arc-p print");
  });

  it("same-row pair is one arc; cross-row is a half arc out plus a half arc in", () => {
    expect(arcSpans(true, 50, 120, 40, 900)).toEqual([{ x1: 50, x2: 120 }]);
    expect(arcSpans(false, 800, 90, 40, 900)).toEqual([
      { x1: 800, x2: 900, half: "out" },
      { x1: 40, x2: 90, half: "in" },
    ]);
  });

  it("arc starts and ends on the notes and peaks between them", () => {
    const a = arcPath(100, 160, 87);
    expect(a.d.startsWith("M100 87 Q130 ")).toBe(true);
    expect(a.d.endsWith(" 160 87")).toBe(true);
    expect(a.apexX).toBe(130);
    expect(a.apexY).toBeLessThan(87);
  });

  it("spoken names follow the spec", () => {
    expect(techniqueLabel("h", "ล", false)).toBe("ตีขึ้นจาก ล");
    expect(techniqueLabel("p", "ด", false)).toBe("ดึงลงจาก ด");
    expect(techniqueLabel("~", null, false)).toBe("สั่นสาย");
    expect(techniqueLabel("h", "ล", true)).toBe("ตีขึ้นจาก ล AI เดา");
    expect(techniqueLabel(null, null, false)).toBe("");
  });
});

describe("renderTabSheet arcs and playhead", () => {
  afterEach(() => vi.unstubAllGlobals());
  const mk = (tag: PitchContourEvent["legato_marker"], conf: number | null, source: "ai" | "user" | null): PitchContourEvent[] => [
    { start_ms: 0, end_ms: 200, midi_pitch: noteNameToMidi("A3"), confidence: 0.9, legato_marker: null },
    { start_ms: 300, end_ms: 500, midi_pitch: noteNameToMidi("C4"), confidence: 0.9, legato_marker: tag, legato_confidence: conf, legato_source: source },
  ];
  const paths = (svg: MockSvgNode) => {
    const all: MockSvgNode[] = [];
    const walk = (n: MockSvgNode) => n.children.forEach((c) => (c.tagName === "path" ? all.push(c) : walk(c)));
    walk(svg);
    return all;
  };
  const stub = () => vi.stubGlobal("document", { createElementNS: (_n: string, t: string) => makeMockSvgNode(t) });

  it("draws solid H, dashed unsure P and nothing for confirmed-by-user as unsure", () => {
    stub();
    const hs = mapSheet(mk("h", 0.9, "ai"), { profile: PROFILES.phin, lai: "yai", bpm: null });
    const [h] = renderTabSheet(hs, { strings: 3, staff: true, vibrato: true }) as unknown as MockSvgNode[];
    expect(paths(h).map((p) => p.attrs.class)).toEqual(["arc arc-h"]);
    const ps = mapSheet(mk("p", 0.2, "ai"), { profile: PROFILES.phin, lai: "yai", bpm: null });
    const [p] = renderTabSheet(ps, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    expect(paths(p).map((x) => x.attrs.class)).toEqual(["arc arc-p unsure"]);
    const us = mapSheet(mk("p", 0.2, "user"), { profile: PROFILES.phin, lai: "yai", bpm: null });
    const [u] = renderTabSheet(us, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    expect(paths(u).map((x) => x.attrs.class)).toEqual(["arc arc-p"]);
    const [pr] = renderTabSheet(ps, { strings: 3, staff: true, print: true }) as unknown as MockSvgNode[];
    expect(paths(pr).map((x) => x.attrs.class)).toEqual(["arc arc-p print"]);
  });

  it("cross-row pair: half arc out on the first row, half arc in on the next", () => {
    stub();
    const evs: PitchContourEvent[] = [];
    const names = ["A3", "C4"];
    for (let i = 0; i < 8; i++) evs.push({ start_ms: i * 500, end_ms: i * 500 + 200, midi_pitch: noteNameToMidi(names[i % 2]), confidence: 0.9, legato_marker: null });
    // note 5 (index 4) is the first of row 2 with notesPerRow = 4; tag it
    evs[4] = { ...evs[4], legato_marker: "h", legato_confidence: 0.9, legato_source: "ai" };
    const sheet = mapSheet(evs, { profile: PROFILES.phin, lai: "yai", bpm: null, freeTimeGapMs: 99999 });
    const rows = renderTabSheet(sheet, { strings: 3, staff: true, notesPerRow: 4 }) as unknown as MockSvgNode[];
    expect(rows.length).toBeGreaterThan(1);
    const [r0, r1] = rows;
    expect(paths(r0).filter((x) => x.attrs.class.includes("arc-h"))).toHaveLength(1);
    expect(paths(r1).filter((x) => x.attrs.class.includes("arc-h"))).toHaveLength(1);
  });

  it("playhead line exists on screen rows, not in print, and starts hidden", () => {
    stub();
    const s = mapSheet(mk(null, null, null), { profile: PROFILES.phin, lai: "yai", bpm: null });
    const [scr] = renderTabSheet(s, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    expect(scr.children.some((c) => c.tagName === "line" && c.attrs.class === "playhead" && c.attrs.visibility === "hidden")).toBe(true);
    const [prt] = renderTabSheet(s, { strings: 3, staff: true, print: true }) as unknown as MockSvgNode[];
    expect(prt.children.some((c) => c.attrs.class === "playhead")).toBe(false);
  });

  it("setScorePlayhead jumps to the note x and interpolates between notes when paused", () => {
    stub();
    const s = mapSheet(mk(null, null, null), { profile: PROFILES.phin, lai: "yai", bpm: null });
    const [svg] = renderTabSheet(s, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    const line = svg.children.find((c) => c.attrs.class === "playhead")!;
    Object.assign(svg, { getAttribute: (k: string) => svg.attrs[k], querySelector: () => line });
    const root = { querySelectorAll: () => [svg] };
    const noteX = svg.children.filter((c) => c.tagName === "g").map((g) => Number(g.children.find((c) => c.tagName === "text" && c.classList.contains("syl"))!.attrs.x));
    setScorePlayhead(root as never, 300);
    expect(Number(line.attrs.x1)).toBeCloseTo(noteX[1]);
    setScorePlayhead(root as never, 150);
    expect(Number(line.attrs.x1)).toBeCloseTo((noteX[0] + noteX[1]) / 2);
    setScorePlayhead(root as never, null);
    expect(line.attrs.visibility).toBe("hidden");
  });
});

describe("simultaneous notes", () => {
  const pair = mapSheet([ev("A3", 0), ev("A4", 20), ev("C4", 500), ev("E4", 560)], { profile: PROFILES.phin, lai: "yai", bpm: 120 });

  it("shares one x column between onsets within 40 ms and keeps others apart", () => {
    const [row] = tabRows(pair);
    const cols = row.slots.map((s) => s.col);
    expect(cols.slice(0, 2)).toEqual([0, 0]);
    expect(new Set(cols.slice(2)).size).toBe(row.slots.length - 2);
    const first = row.slots.filter((s) => s.kind === "note" && s.col === 0);
    expect(first.map((s) => (s.kind === "note" ? s.stack : -1))).toEqual([0, 1]);
  });

  const frets = (svg: MockSvgNode) =>
    svg.children.filter((c) => c.tagName === "g").map((g) => g.children.find((c) => c.tagName === "text" && c.classList.contains("fret"))!);

  it("draws a pair at the same x on two different string lines", () => {
    vi.stubGlobal("document", { createElementNS: (_n: string, t: string) => makeMockSvgNode(t) });
    const [svg] = renderTabSheet(pair, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    const [a, b] = frets(svg);
    expect(a.attrs.x).toBe(b.attrs.x);
    expect(a.attrs.y).not.toBe(b.attrs.y);
    vi.unstubAllGlobals();
  });

  it("leaves non-simultaneous notes side by side", () => {
    vi.stubGlobal("document", { createElementNS: (_n: string, t: string) => makeMockSvgNode(t) });
    const [svg] = renderTabSheet(pair, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    expect(new Set(frets(svg).map((t) => t.attrs.x)).size).toBe(3);
    vi.unstubAllGlobals();
  });
});

describe("tuplets, slide and accent", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = () => vi.stubGlobal("document", { createElementNS: (_n: string, t: string) => makeMockSvgNode(t) });
  const all = (svg: MockSvgNode) => {
    const out: MockSvgNode[] = [];
    const walk = (n: MockSvgNode) => n.children.forEach((c) => (out.push(c), walk(c)));
    walk(svg);
    return out;
  };

  it("numbers odd groups and leaves 2, 4 and 8 plain", () => {
    expect([2, 3, 4, 5, 6, 7, 8].map(tupletCount)).toEqual([null, 3, null, 5, 6, 7, null]);
  });

  it("brackets with a gap for the number, and skips a bracket too narrow to read", () => {
    expect(tupletBracketPath(100, 200, 50)).toBe("M100 47 L100 50 L144 50 M156 50 L200 50 L200 47");
    expect(tupletBracketPath(100, 110, 50)).toBe("");
  });

  it("slants the slide line up for a rising slide and down for a falling one", () => {
    expect(slidePath(100, 200, 50, true)).toBe("M107.0 53.5 L193.0 46.5");
    expect(slidePath(100, 200, 50, false)).toBe("M107.0 46.5 L193.0 53.5");
    // no previous note on this row/string: a short lead-in into the fret
    expect(slidePath(null, 200, 50, true)).toBe("M181.0 53.5 L193.0 46.5");
  });

  it("draws a 6 bracket under a sextuplet beat", () => {
    stub();
    // 120 BPM: six notes inside the first beat (0-500 ms)
    const six = ["A3", "C4", "D4", "E4", "G4", "A4"].map((n, i) => ev(n, i * 80));
    const s = mapSheet(six, { profile: PROFILES.phin, lai: "yai", bpm: 120 });
    const [svg] = renderTabSheet(s, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    const nodes = all(svg);
    expect(nodes.filter((n) => n.attrs.class === "tuplet").map((n) => n.textContent)).toEqual(["6"]);
    expect(nodes.filter((n) => n.attrs.class === "tuplet-bracket")).toHaveLength(1);
    expect(nodes.filter((n) => n.attrs.class === "beam")).toHaveLength(2); // sixteenths
  });

  it("draws the slide line and S, and the accent chevron", () => {
    stub();
    const evs: PitchContourEvent[] = [
      { start_ms: 0, end_ms: 200, midi_pitch: noteNameToMidi("A3"), confidence: 0.9, legato_marker: null, string_hint: 1 },
      { start_ms: 300, end_ms: 500, midi_pitch: noteNameToMidi("C4"), confidence: 0.9, legato_marker: "s", legato_source: "user", string_hint: 1 },
    ];
    const s = mapSheet(evs, { profile: PROFILES.phin, lai: "yai", bpm: null });
    s.notes[1].accent = true;
    const [svg] = renderTabSheet(s, { strings: 3, staff: true }) as unknown as MockSvgNode[];
    const nodes = all(svg);
    expect(nodes.filter((n) => n.attrs.class === "slide")).toHaveLength(1);
    expect(nodes.filter((n) => n.attrs.class === "tag tag-s").map((n) => n.textContent)).toEqual(["S"]);
    expect(nodes.filter((n) => n.attrs.class === "accent")).toHaveLength(1);
    expect(techniqueLabel("s", "ล", false)).toBe("สไลด์จาก ล");
  });
});
