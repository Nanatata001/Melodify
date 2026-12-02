import type { PitchContourEvent } from "./events";

/** Musical grid for composing a score without an audio recording. */
export interface ManualScoreOptions {
  bpm?: number;
  beatsPerBar?: number;
  subdivision?: number;
  bars?: number;
}

export interface ManualScore {
  bpm: number;
  beatsPerBar: number;
  subdivision: number;
  bars: number;
  events: PitchContourEvent[];
}

const positive = (value: number | undefined, fallback: number, minimum: number, maximum: number) =>
  Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, value!)) : fallback;

export function normalizeManualOptions(options: ManualScoreOptions = {}) {
  return {
    bpm: positive(options.bpm, 120, 20, 300),
    beatsPerBar: Math.round(positive(options.beatsPerBar, 4, 1, 16)),
    subdivision: Math.round(positive(options.subdivision, 4, 1, 16)),
    bars: Math.round(positive(options.bars, 4, 1, 256)),
  };
}

export function createManualScore(options: ManualScoreOptions = {}): ManualScore {
  return { ...normalizeManualOptions(options), events: [] };
}

export function beatToMs(beat: number, bpm = 120): number {
  const safeBpm = positive(bpm, 120, 20, 300);
  return Math.max(0, Math.round((Math.max(0, Number.isFinite(beat) ? beat : 0) * 60_000) / safeBpm));
}

export function manualNoteAtBeat(
  beat: number,
  midi: number,
  durationBeats = 1,
  options: ManualScoreOptions = {},
): PitchContourEvent {
  const { bpm } = normalizeManualOptions(options);
  const start_ms = beatToMs(beat, bpm);
  const end_ms = Math.max(start_ms + 10, beatToMs(Math.max(0, beat) + Math.max(0.01, Number.isFinite(durationBeats) ? durationBeats : 1), bpm));
  return {
    start_ms,
    end_ms,
    midi_pitch: Math.max(21, Math.min(108, Math.round(Number.isFinite(midi) ? midi : 60))),
    confidence: 1,
    legato_marker: null,
  };
}
