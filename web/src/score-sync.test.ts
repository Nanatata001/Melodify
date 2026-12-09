import { describe, expect, it } from "vitest";
import { clampOffsetMs, loadOffsetMs, loopActive, loopLabel, loopTarget, NO_LOOP, noteTimeMs, saveOffsetMs, setLoopPoint } from "./score-sync";

describe("offset", () => {
  it("moves note time back by a positive offset (audio intro)", () => {
    expect(noteTimeMs(2, 1500)).toBe(500);
    expect(noteTimeMs(1, -200)).toBe(1200);
  });

  it("clamps and rounds typed values", () => {
    expect(clampOffsetMs(12.6)).toBe(13);
    expect(clampOffsetMs(99_999)).toBe(10_000);
    expect(clampOffsetMs(Number.NaN)).toBe(0);
  });

  it("remembers the offset per project and forgets 0", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    saveOffsetMs("p1", 250, store);
    expect(loadOffsetMs("p1", store)).toBe(250);
    expect(loadOffsetMs("p2", store)).toBe(0);
    saveOffsetMs("p1", 0, store);
    expect(m.size).toBe(0);
  });
});

describe("A–B loop", () => {
  it("needs B after A", () => {
    const a = setLoopPoint(NO_LOOP, "a", 4);
    expect(loopActive(a)).toBe(false);
    expect(loopActive(setLoopPoint(a, "b", 3))).toBe(false);
    const ab = setLoopPoint(a, "b", 8);
    expect(ab).toEqual({ a: 4, b: 8 });
    // moving A past B drops B
    expect(setLoopPoint(ab, "a", 9)).toEqual({ a: 9, b: null });
  });

  it("B without A loops from the start", () => {
    expect(setLoopPoint(NO_LOOP, "b", 5)).toEqual({ a: 0, b: 5 });
  });

  it("jumps back to A at B, or when outside the loop", () => {
    const ab = { a: 4, b: 8 };
    expect(loopTarget(ab, 6)).toBeNull();
    expect(loopTarget(ab, 8)).toBe(4);
    expect(loopTarget(ab, 1)).toBe(4);
    expect(loopTarget(NO_LOOP, 100)).toBeNull();
  });

  it("labels the loop state", () => {
    const f = (s: number) => `${s}s`;
    expect(loopLabel(NO_LOOP, f)).toBe("ไม่วนลูป");
    expect(loopLabel({ a: 2, b: null }, f)).toBe("A 2s → ตั้ง B");
    expect(loopLabel({ a: 2, b: 6 }, f)).toBe("2s–6s");
  });
});

import { seekTargetForNote, loopContains, itemIndexAtMs } from "./score-sync";

describe("click-to-seek helpers", () => {
  it("inverts noteTimeMs and clamps to the clip", () => {
    expect(seekTargetForNote(30_000, 0, 2, 120)).toEqual({ relSec: 30, audioSec: 32 });
    expect(seekTargetForNote(30_000, 1500, 0, 120).relSec).toBeCloseTo(31.5);
    expect(seekTargetForNote(500, -2000, 0, 120).relSec).toBe(0);
    expect(seekTargetForNote(500_000, 0, 1, 60)).toEqual({ relSec: 60, audioSec: 61 });
    expect(seekTargetForNote(NaN, 0, 0, 10).relSec).toBe(0);
  });
  it("detects whether a position is inside the A-B loop", () => {
    expect(loopContains(NO_LOOP, 99)).toBe(true);
    const loop = { a: 10, b: 20 };
    expect(loopContains(loop, 15)).toBe(true);
    expect(loopContains(loop, 5)).toBe(false);
    expect(loopContains(loop, 20)).toBe(false);
  });
  it("finds the item index at a time", () => {
    expect(itemIndexAtMs([0, 500, 1000], 700)).toBe(1);
    expect(itemIndexAtMs([100, 500], 0)).toBe(0);
    expect(itemIndexAtMs([], 5)).toBe(0);
  });
});
