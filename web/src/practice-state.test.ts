import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRACTICE_STATE,
  applyPlaybackSpeed,
  loopFromSectionSeconds,
  loopToSectionSeconds,
  normalizePracticeState,
  parsePracticeState,
  practiceLoopToMs,
  practiceStateFromLoop,
  serializePracticeState,
} from "./practice-state";

describe("practice state", () => {
  it("uses immutable-safe defaults for missing or invalid values", () => {
    expect(normalizePracticeState(null)).toEqual(DEFAULT_PRACTICE_STATE);
    expect(normalizePracticeState({ speed: 9, loopStartRatio: Infinity, loopEndRatio: "bad", loopEnabled: 1 }))
      .toEqual(DEFAULT_PRACTICE_STATE);
    expect(parsePracticeState("not json")).toEqual(DEFAULT_PRACTICE_STATE);
    expect(parsePracticeState(null)).toEqual(DEFAULT_PRACTICE_STATE);
  });

  it("bounds and orders normalized loop positions and validates speed", () => {
    expect(normalizePracticeState({
      speed: 0.75,
      loopStartRatio: 1.4,
      loopEndRatio: -0.2,
      loopEnabled: true,
    })).toEqual({ speed: 0.75, loopStartRatio: 0, loopEndRatio: 1, loopEnabled: true });
  });

  it("converts loop fractions relative to segment duration", () => {
    const state = { speed: 0.6, loopStartRatio: 0.2, loopEndRatio: 0.7, loopEnabled: true };
    expect(practiceLoopToMs(state, 20_000)).toEqual({ startMs: 4_000, endMs: 14_000, enabled: true });
    expect(practiceLoopToMs(state, -1)).toEqual({ startMs: 0, endMs: 0, enabled: true });
  });

  it("converts loop milliseconds back to normalized positions", () => {
    expect(practiceStateFromLoop(1.25, { startMs: 4_000, endMs: 14_000, enabled: true }, 20_000))
      .toEqual({ speed: 1.25, loopStartRatio: 0.2, loopEndRatio: 0.7, loopEnabled: true });
    expect(practiceStateFromLoop(1, { startMs: 5, endMs: 10, enabled: true }, 0))
      .toEqual({ ...DEFAULT_PRACTICE_STATE, loopEnabled: true });
  });

  it("round trips through stable JSON and sanitizes serialized data", () => {
    const state = { speed: 0.85, loopStartRatio: 0.15, loopEndRatio: 0.9, loopEnabled: true };
    const serialized = serializePracticeState(state);
    expect(serialized).toBe('{"speed":0.85,"loopStartRatio":0.15,"loopEndRatio":0.9,"loopEnabled":true}');
    expect(parsePracticeState(serialized)).toEqual(state);
    expect(parsePracticeState('{"speed":3,"loopStartRatio":-5,"loopEndRatio":5,"loopEnabled":"yes"}'))
      .toEqual(DEFAULT_PRACTICE_STATE);
  });

  it("applyPlaybackSpeed sets normalized speed and pitch-preservation flags on audio", () => {
    const audio: { playbackRate: number; preservesPitch?: boolean; webkitPreservesPitch?: boolean } = {
      playbackRate: 1,
      preservesPitch: false,
      webkitPreservesPitch: false,
    };
    expect(applyPlaybackSpeed(audio, 0.75)).toBe(0.75);
    expect(audio).toEqual({ playbackRate: 0.75, preservesPitch: true, webkitPreservesPitch: true });

    expect(applyPlaybackSpeed(audio, 0.2)).toBe(0.5);
    expect(audio.playbackRate).toBe(0.5);

    expect(applyPlaybackSpeed(audio, 2.5)).toBe(1.25);
    expect(audio.playbackRate).toBe(1.25);

    expect(applyPlaybackSpeed(audio, 0.72)).toBe(0.75);
    expect(applyPlaybackSpeed(audio, "bad")).toBe(1);
    expect(audio).toEqual({ playbackRate: 1, preservesPitch: true, webkitPreservesPitch: true });
  });

  it("loopFromSectionSeconds treats bounds strictly as section-relative and clamps invalid ranges", () => {
    // Mid-song section (e.g. 42s..52s) has durationS=10 and loop 2..6 -> ratios 0.2..0.6
    expect(loopFromSectionSeconds(2, 6, 10)).toEqual({
      loopStartRatio: 0.2,
      loopEndRatio: 0.6,
      loopEnabled: true,
    });

    // Clamps out-of-range bounds into [0, 1]
    expect(loopFromSectionSeconds(-2, 5, 10)).toEqual({
      loopStartRatio: 0,
      loopEndRatio: 0.5,
      loopEnabled: true,
    });
    expect(loopFromSectionSeconds(5, 15, 10)).toEqual({
      loopStartRatio: 0.5,
      loopEndRatio: 1,
      loopEnabled: true,
    });

    // Invalid, null, zero duration, or non-increasing bounds disable loop
    expect(loopFromSectionSeconds(null, 6, 10)).toEqual({ loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false });
    expect(loopFromSectionSeconds(2, undefined, 10)).toEqual({ loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false });
    expect(loopFromSectionSeconds(2, 6, 0)).toEqual({ loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false });
    expect(loopFromSectionSeconds(6, 2, 10)).toEqual({ loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false });
    expect(loopFromSectionSeconds(4, 4, 10)).toEqual({ loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false });
    expect(loopFromSectionSeconds(12, 15, 10)).toEqual({ loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false });
  });

  it("loopToSectionSeconds round-trips with loopFromSectionSeconds and guards invalid/disabled states", () => {
    expect(loopToSectionSeconds({ speed: 0.85, loopStartRatio: 0.2, loopEndRatio: 0.6, loopEnabled: false }, 10))
      .toEqual({ loop_start_s: null, loop_end_s: null });
    expect(loopToSectionSeconds({ speed: 0.85, loopStartRatio: 0.2, loopEndRatio: 0.6, loopEnabled: true }, 0))
      .toEqual({ loop_start_s: null, loop_end_s: null });

    const sectionDuration = 10;
    const fromApi = loopFromSectionSeconds(2, 6, sectionDuration);
    const toApi = loopToSectionSeconds({ speed: 0.75, ...fromApi }, sectionDuration);
    expect(toApi.loop_start_s).toBeCloseTo(2);
    expect(toApi.loop_end_s).toBeCloseTo(6);

    const backFromApi = loopFromSectionSeconds(toApi.loop_start_s, toApi.loop_end_s, sectionDuration);
    expect(backFromApi.loopEnabled).toBe(true);
    expect(backFromApi.loopStartRatio).toBeCloseTo(0.2);
    expect(backFromApi.loopEndRatio).toBeCloseTo(0.6);

    // Zero-width enabled loop still guarantees 0 <= start < end <= durationS
    const degenerate = loopToSectionSeconds({ speed: 1, loopStartRatio: 1, loopEndRatio: 1, loopEnabled: true }, 10);
    expect(degenerate.loop_start_s).not.toBeNull();
    expect(degenerate.loop_end_s).not.toBeNull();
    expect(degenerate.loop_start_s!).toBeGreaterThanOrEqual(0);
    expect(degenerate.loop_end_s!).toBeLessThanOrEqual(10);
    expect(degenerate.loop_end_s!).toBeGreaterThan(degenerate.loop_start_s!);
  });
});
