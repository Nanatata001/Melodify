import { describe, expect, it } from "vitest";
import type { PitchContourEvent } from "../events";
import { PART_HIGH, PART_LOW, partVisible, splitVoices } from "./voices";

const ev = (start: number, midi: number, dur = 180, extra: Partial<PitchContourEvent> = {}): PitchContourEvent => ({
  start_ms: start,
  end_ms: start + dur,
  midi_pitch: midi,
  confidence: 0.9,
  legato_marker: null,
  ...extra,
});

describe("splitVoices", () => {
  it("separates two interleaved melodic lines", () => {
    const high = [72, 74, 76, 74, 72, 71, 72, 74];
    const low = [48, 50, 52, 50, 48, 47, 48, 50];
    const notes: PitchContourEvent[] = [];
    high.forEach((m, i) => {
      notes.push(ev(i * 400, m, 150), ev(i * 400 + 200, low[i], 150));
    });
    const out = splitVoices(notes);
    out.forEach((n) => expect(n.part).toBe(n.midi_pitch >= 60 ? PART_HIGH : PART_LOW));
  });

  it("puts the top of a chord in the high voice and the bottom in the low voice", () => {
    const out = splitVoices([ev(0, 64), ev(10, 55), ev(500, 67), ev(505, 52)]);
    expect(out.map((n) => n.part)).toEqual([PART_HIGH, PART_LOW, PART_HIGH, PART_LOW]);
  });

  it("sends middle chord notes to the nearer voice", () => {
    const out = splitVoices([ev(0, 72), ev(5, 70), ev(10, 54), ev(15, 56)]);
    expect(out.map((n) => n.part)).toEqual([PART_HIGH, PART_HIGH, PART_LOW, PART_LOW]);
  });

  it("avoids voice crossings when the ranges touch", () => {
    const notes: PitchContourEvent[] = [];
    const high = [64, 65, 67, 65, 64, 62, 64, 65];
    const low = [57, 59, 60, 59, 57, 55, 57, 59];
    high.forEach((m, i) => notes.push(ev(i * 300, m, 280), ev(i * 300 + 150, low[i], 280)));
    const out = splitVoices(notes);
    for (const a of out) {
      for (const b of out) {
        const overlap = a.start_ms < b.end_ms && b.start_ms < a.end_ms;
        if (overlap && a.part === PART_HIGH && b.part === PART_LOW) expect(a.midi_pitch).toBeGreaterThanOrEqual(b.midi_pitch);
      }
    }
  });

  it("keeps a single stepwise line entirely in the high part", () => {
    const line = [60, 62, 64, 65, 67, 65, 64, 62, 60, 59, 60].map((m, i) => ev(i * 300, m));
    expect(splitVoices(line).every((n) => n.part === PART_HIGH)).toBe(true);
  });

  it("keeps a single low line in the high part too (one voice is cheaper than two)", () => {
    const line = [40, 43, 45, 43, 40].map((m, i) => ev(i * 300, m));
    expect(splitVoices(line).every((n) => n.part === PART_HIGH)).toBe(true);
  });

  it("does not mutate its input and preserves order", () => {
    const notes = [ev(0, 72), ev(0, 48), ev(400, 74)];
    const snapshot = JSON.stringify(notes);
    const out = splitVoices(notes);
    expect(JSON.stringify(notes)).toBe(snapshot);
    expect(out).not.toBe(notes);
    expect(out.map((n) => n.midi_pitch)).toEqual([72, 48, 74]);
  });

  it("is deterministic and handles empty input", () => {
    const notes = [ev(0, 72), ev(200, 48), ev(400, 74), ev(600, 50)];
    expect(splitVoices(notes)).toEqual(splitVoices(notes));
    expect(splitVoices([])).toEqual([]);
  });

  it("leaves pair notes with their melody note's part", () => {
    const notes = [ev(0, 72), ev(500, 48), ev(502, 60, 180, { voice_role: "pair" })];
    const out = splitVoices(notes);
    expect(out[2].part).toBe(out[1].part);
    expect(out[2].voice_role).toBe("pair");
  });

  it("scales to large inputs", () => {
    const notes = Array.from({ length: 20000 }, (_, i) => ev(i * 100, i % 2 ? 72 : 48));
    const t = Date.now();
    splitVoices(notes);
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("partVisible", () => {
  it("filters by view", () => {
    expect(partVisible(0, "both")).toBe(true);
    expect(partVisible(1, "high")).toBe(false);
    expect(partVisible(1, "low")).toBe(true);
    expect(partVisible(null, "high")).toBe(true);
  });
});
