import { afterEach, expect, it, vi } from "vitest";
import { exportRealMidi, playScoreSequence, stopScorePlayback } from "./audio-engine";
import type { CompositionItem } from "./types";

vi.mock("./storage-db", () => ({ downloadBlob: vi.fn() }));

afterEach(() => { stopScorePlayback(); vi.useRealTimers(); });

it("schedules timed composition steps from recorded timestamps", () => {
  vi.useFakeTimers();
  const times = [0, 600, 1200, 1600];
  const items: CompositionItem[] = times.map((t, i) => ({ id: String(i), type: "rest", dur: 1, startMs: t, endMs: t + 200 }));
  const observed: number[] = [];
  playScoreSequence(items, 120, "phin", (idx) => observed.push(idx));
  vi.advanceTimersByTime(599);
  expect(observed).toEqual([0]);
  vi.advanceTimersByTime(601);
  expect(observed).toEqual([0, 1, 2]);
  vi.advanceTimersByTime(400);
  expect(observed).toEqual([0, 1, 2, 3]);
});

it("exports tempo changes to MIDI for timestamped notes", async () => {
  const times = [0, 600, 1200, 1600, 2000];
  const items: CompositionItem[] = times.map((t, i) => ({ id: String(i), type: "note", midi: 60 + i, dur: 1, startMs: t, endMs: t + 200 }));
  const bytes = new Uint8Array(await exportRealMidi(items, 120, "score.mid", times).arrayBuffer());
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  expect(hex).toContain("ff51030927c0"); // 600 ms / beat
  expect(hex).toContain("ff5103061a80"); // 400 ms / beat
});
