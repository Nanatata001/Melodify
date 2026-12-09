/** Mirror of worker/melodify/events.py. Keep both in sync. */

/** h = hammer-on, p = pull-off, ~ = vibrato, s = slide (into this note from the previous one on the same string). */
export type LegatoMarker = "h" | "p" | "~" | "s" | null;

export interface PitchContourEvent {
  start_ms: number;
  end_ms: number;
  midi_pitch: number;
  confidence: number;
  legato_marker: LegatoMarker;
  legato_confidence?: number | null;
  legato_source?: "ai" | "user" | null;
  /** Editor only: string chosen by the user (1 = highest). Ignored by the worker. */
  string_hint?: number | null;
  /** Which player/instrument line (e.g. two guitars: 0 = high, 1 = low); parts are fingered independently. */
  part?: number | null;
  /** "pair": one of two strings plucked together an octave apart (phin lai). */
  voice_role?: "pair" | null;
}

export interface TranscriptionResult {
  events: PitchContourEvent[];
  instrument: string;
  estimated_bpm: number | null;
  beat_times_ms?: number[];
  timing_warnings?: string[];
  detected_root_midi: number | null;
  timings_ms: Record<string, number>;
}
