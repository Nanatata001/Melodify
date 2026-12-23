import { describe, expect, it } from "vitest";
import { attackTimes, DEFAULT_CONFIG, reattackFrames, refineOnsets, resolveProfile, sameString, tagLegato } from "./pipeline";
import type { Note } from "./notes";

const note = (start: number, end: number, pitch: number): Note => ({ start, end, pitch, amp: 0.8, bends: null, tag: null });

describe("same-string legato (pipeline.same_string / tag_legato)", () => {
  const phin = resolveProfile("phin", "yai");
  it("resolves the tuning's open strings and max fret", () => {
    const noi = resolveProfile("phin", "yai", "noi");
    expect(noi.range).toEqual([50, 86]);
    expect(noi.doPc).toBe(10);
    expect(phin.strings).toEqual([64, 57, 52]);
    expect(phin.maxFret).toBe(24); // fret 15 on scale frets = 24 semitones
  });
  it("checks one string can play both pitches", () => {
    expect(sameString(67, 68, phin.strings, phin.maxFret, phin.fretSteps)).toBe(false);
    expect(sameString(67, 69, phin.strings, phin.maxFret, phin.fretSteps)).toBe(true);
    expect(sameString(64, 66, phin.strings, phin.maxFret)).toBe(true);
    expect(sameString(88, 90, phin.strings, phin.maxFret)).toBe(false);
    expect(sameString(50, 52, phin.strings, phin.maxFret)).toBe(false);
  });
  it("skips impossible pairs, keeps playable ones", () => {
    const ok = [note(0, 10, 64), note(10, 20, 66)];
    tagLegato(ok, [], DEFAULT_CONFIG, null, phin.strings, phin.maxFret);
    expect(ok[1].tag).toBe("h");
    expect(ok[1].legatoConf).toBeGreaterThanOrEqual(0.6);
    const high = [note(0, 10, 88), note(10, 20, 90)];
    tagLegato(high, [], DEFAULT_CONFIG, null, phin.strings, phin.maxFret);
    expect(high[1].tag).toBeNull();
  });
  it("does not infer legato across an octave-paired melody note", () => {
    const notes = [note(0, 10, 64), { ...note(10, 20, 66), paired: true }, note(20, 30, 68)];
    tagLegato(notes, [], DEFAULT_CONFIG, null, phin.strings, phin.maxFret, []);
    expect(notes.map((n) => n.tag)).toEqual([null, null, null]);
  });
  it("finds the same broadband reattacks as the Python worker", () => {
    const sr = 22050, y = new Float32Array(8192);
    for (let i = 0; i < 1024; i++) y[3072 + i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr);
    const times = Float64Array.from({ length: 33 }, (_, i) => i * 256 / sr);
    expect(reattackFrames(y, times, sr, 2)).toEqual([9, 10, 11, 12, 13, 14]);
  });
});

describe("onset refinement (pipeline.refine_onsets)", () => {
  it("moves to the strongest attack within the window", () => {
    expect(refineOnsets([1.0], [2.0], [0.97, 0.99, 1.03, 1.06], [5, 1, 3, 9], 0.04)[0]).toBeCloseTo(0.97);
    expect(refineOnsets([3.0], [4.0], [0.97], [5], 0.04)).toEqual([3.0]);
  });
  it("never passes the previous start or its own end", () => {
    const out = refineOnsets([0.98, 1.0], [1.0, 2.0], [0.97, 0.99], [9, 1], 0.04);
    expect(out[0]).toBeCloseTo(0.97);
    expect(out[1]).toBeCloseTo(0.99);
    expect(refineOnsets([1.0], [1.02], [1.03], [1], 0.04)).toEqual([1.0]);
  });
  it("parabolic attack time minus lag", () => {
    const env = new Float64Array(20);
    env[9] = 1;
    env[10] = 2;
    env[11] = 1;
    const { times, strength } = attackTimes(env, [10], 22050, 0);
    expect(times[0]).toBeCloseTo((10 * 256) / 22050, 9);
    expect(strength[0]).toBe(2);
  });
});
