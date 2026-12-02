import { describe, expect, it } from "vitest";
import { clampLatency, defaultLatencyMs, lastOnsetAt, monotoneAnchors, playheadX, soundingIndex, soundingTimeMs } from "./timing";

const notes = [
  { start_ms: 0, end_ms: 400 },
  { start_ms: 300, end_ms: 800 }, // overlaps the first
  { start_ms: 1000, end_ms: 1200 },
];

describe("sounding note rule", () => {
  it("uses startMs <= t < endMs and the latest start wins on overlap", () => {
    expect(soundingIndex(notes, 0)).toBe(0);
    expect(soundingIndex(notes, 350)).toBe(1);
    expect(soundingIndex(notes, 399)).toBe(1);
    expect(soundingIndex(notes, 800)).toBe(-1); // end is exclusive
    expect(soundingIndex(notes, 900)).toBe(-1);
    expect(soundingIndex(notes, 1000)).toBe(2);
    expect(soundingIndex(notes, 1200)).toBe(-1);
    expect(soundingIndex(notes, -1)).toBe(-1);
  });

  it("applies latency: positive latency lights the note later", () => {
    const t = (sec: number, lat: number) => soundingTimeMs(sec, 10, lat);
    expect(t(11, 0)).toBe(1000);
    expect(t(11, 120)).toBe(880);
    expect(soundingIndex(notes, t(11.0, 0))).toBe(2);
    expect(soundingIndex(notes, t(11.0, 120))).toBe(-1);
    expect(soundingIndex(notes, t(11.13, 120))).toBe(2);
  });

  it("scales latency by playback rate, since the clock runs slower or faster", () => {
    // 120 ms of device latency is 60 ms of media time at half speed
    expect(soundingTimeMs(11, 10, 120, 0.5)).toBe(940);
    expect(soundingTimeMs(11, 10, 120, 1)).toBe(880);
    expect(soundingTimeMs(11, 10, 120)).toBe(880);
  });

  it("lastOnsetAt is the latest started note, 0 before the first", () => {
    expect(lastOnsetAt(notes, -5)).toBe(0);
    expect(lastOnsetAt(notes, 299)).toBe(0);
    expect(lastOnsetAt(notes, 300)).toBe(300);
    expect(lastOnsetAt(notes, 5000)).toBe(1000);
    expect(lastOnsetAt([{ start_ms: 200, end_ms: 300 }], 100)).toBe(0);
  });
});

describe("playhead x interpolation", () => {
  const a = monotoneAnchors([
    { ms: 0, x: 10 },
    { ms: 1000, x: 110 },
    { ms: 900, x: 130 }, // goes back in time: skipped
    { ms: 2000, x: 60 }, // goes back in x: skipped
    { ms: 3000, x: 210 },
  ]);
  it("skips anchors that run backwards", () => {
    expect(a).toEqual([
      { ms: 0, x: 10 },
      { ms: 1000, x: 110 },
      { ms: 3000, x: 210 },
    ]);
  });
  it("is linear between anchors and clamped outside", () => {
    expect(playheadX(a, -50)).toBe(10);
    expect(playheadX(a, 500)).toBe(60);
    expect(playheadX(a, 1000)).toBe(110);
    expect(playheadX(a, 2000)).toBe(160);
    expect(playheadX(a, 9999)).toBe(210);
    expect(playheadX([], 10)).toBeNull();
  });
});

describe("latency helpers", () => {
  it("rounds to 10 ms and clamps", () => {
    expect(clampLatency(14)).toBe(10);
    expect(clampLatency(16)).toBe(20);
    expect(clampLatency(9999)).toBe(500);
    expect(clampLatency(NaN)).toBe(0);
  });
  it("defaults to output + base latency, else 0", () => {
    expect(defaultLatencyMs({ outputLatency: 0.081, baseLatency: 0.011 })).toBe(90);
    expect(defaultLatencyMs({ baseLatency: 0.01 })).toBe(10);
    expect(defaultLatencyMs({})).toBe(0);
    expect(defaultLatencyMs(null)).toBe(0);
  });
});
