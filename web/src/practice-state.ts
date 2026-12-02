/** Playback practice settings that can be persisted independently of track duration.
 * Loop endpoints are fractions of the current segment duration (0..1), so the
 * saved range remains meaningful if the segment is decoded at a different length.
 */

export const PRACTICE_SPEEDS = [0.5, 0.6, 0.75, 0.85, 1, 1.25] as const;
export type PracticeSpeed = (typeof PRACTICE_SPEEDS)[number];

export interface PracticeState {
  speed: PracticeSpeed;
  loopStartRatio: number;
  loopEndRatio: number;
  loopEnabled: boolean;
}

export interface PracticeLoopMs {
  startMs: number;
  endMs: number;
  enabled: boolean;
}

export const DEFAULT_PRACTICE_STATE: Readonly<PracticeState> = Object.freeze({
  speed: 1,
  loopStartRatio: 0,
  loopEndRatio: 1,
  loopEnabled: false,
});

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Validate untrusted settings and return a fresh, duration-independent value. */
export function normalizePracticeState(value: unknown): PracticeState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_PRACTICE_STATE };
  }
  const raw = value as Record<string, unknown>;
  const speed = PRACTICE_SPEEDS.find((candidate) => candidate === raw.speed) ?? DEFAULT_PRACTICE_STATE.speed;
  const start = finiteNumber(raw.loopStartRatio);
  const end = finiteNumber(raw.loopEndRatio);
  let loopStartRatio = start === null ? DEFAULT_PRACTICE_STATE.loopStartRatio : clamp01(start);
  let loopEndRatio = end === null ? DEFAULT_PRACTICE_STATE.loopEndRatio : clamp01(end);
  if (loopStartRatio > loopEndRatio) [loopStartRatio, loopEndRatio] = [loopEndRatio, loopStartRatio];
  return {
    speed,
    loopStartRatio,
    loopEndRatio,
    loopEnabled: raw.loopEnabled === true,
  };
}

/** Convert normalized loop positions to the current segment's millisecond range. */
export function practiceLoopToMs(state: unknown, durationMs: number): PracticeLoopMs {
  const normalized = normalizePracticeState(state);
  const duration = finiteNumber(durationMs);
  const safeDuration = duration === null ? 0 : Math.max(0, duration);
  return {
    startMs: normalized.loopStartRatio * safeDuration,
    endMs: normalized.loopEndRatio * safeDuration,
    enabled: normalized.loopEnabled,
  };
}

/** Convert a loop range from the current segment into duration-independent fractions. */
export function practiceStateFromLoop(
  speed: unknown,
  loop: PracticeLoopMs,
  durationMs: number,
): PracticeState {
  const duration = finiteNumber(durationMs);
  const safeDuration = duration === null ? 0 : Math.max(0, duration);
  if (!safeDuration) {
    return normalizePracticeState({ speed, loopEnabled: loop?.enabled });
  }
  const start = finiteNumber(loop?.startMs) ?? 0;
  const end = finiteNumber(loop?.endMs) ?? safeDuration;
  return normalizePracticeState({
    speed,
    loopStartRatio: clamp01(start / safeDuration),
    loopEndRatio: clamp01(end / safeDuration),
    loopEnabled: loop?.enabled,
  });
}

/** Stable JSON representation, suitable for a persistence layer. */
export function serializePracticeState(value: unknown): string {
  return JSON.stringify(normalizePracticeState(value));
}

/** Parse persisted settings. Invalid or legacy data safely falls back to defaults. */
export function parsePracticeState(serialized: unknown): PracticeState {
  if (typeof serialized !== "string") return { ...DEFAULT_PRACTICE_STATE };
  try {
    return normalizePracticeState(JSON.parse(serialized));
  } catch {
    return { ...DEFAULT_PRACTICE_STATE };
  }
}

function nearestPracticeSpeed(speed: unknown): PracticeSpeed {
  const exact = PRACTICE_SPEEDS.find((candidate) => candidate === speed);
  if (exact !== undefined) return exact;
  const numeric = finiteNumber(speed);
  if (numeric === null) return normalizePracticeState(null).speed;
  let best: PracticeSpeed = PRACTICE_SPEEDS[0];
  let bestDist = Math.abs(numeric - best);
  for (const candidate of PRACTICE_SPEEDS) {
    const dist = Math.abs(numeric - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return normalizePracticeState({ speed: best }).speed;
}

/** Apply a valid/nearest practice playback speed to an audio element with pitch preservation enabled. */
export function applyPlaybackSpeed(
  audio: { playbackRate: number; preservesPitch?: boolean; webkitPreservesPitch?: boolean },
  speed: unknown,
): PracticeSpeed {
  const normalizedSpeed = nearestPracticeSpeed(speed);
  audio.playbackRate = normalizedSpeed;
  audio.preservesPitch = true;
  audio.webkitPreservesPitch = true;
  return normalizedSpeed;
}

/**
 * Convert section-relative loop bounds (0..durationS) into normalized loop ratios.
 * loopStartS and loopEndS are strictly relative to the section start (never subtracting section.start_s).
 */
export function loopFromSectionSeconds(
  loopStartS: number | null | undefined,
  loopEndS: number | null | undefined,
  durationS: number,
): { loopStartRatio: number; loopEndRatio: number; loopEnabled: boolean } {
  const start = finiteNumber(loopStartS);
  const end = finiteNumber(loopEndS);
  const dur = finiteNumber(durationS);
  if (start === null || end === null || dur === null || dur <= 0 || end <= start) {
    return { loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false };
  }
  const loopStartRatio = clamp01(start / dur);
  const loopEndRatio = clamp01(end / dur);
  if (loopEndRatio <= loopStartRatio) {
    return { loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false };
  }
  return { loopStartRatio, loopEndRatio, loopEnabled: true };
}

/** Convert normalized practice loop state into section-relative seconds within [0, durationS]. */
export function loopToSectionSeconds(
  state: PracticeState,
  durationS: number,
): { loop_start_s: number | null; loop_end_s: number | null } {
  const normalized = normalizePracticeState(state);
  const dur = finiteNumber(durationS);
  if (!normalized.loopEnabled || dur === null || dur <= 0) {
    return { loop_start_s: null, loop_end_s: null };
  }
  let loop_start_s = clamp01(normalized.loopStartRatio) * dur;
  let loop_end_s = clamp01(normalized.loopEndRatio) * dur;
  if (loop_end_s <= loop_start_s) {
    const minSpan = Math.min(0.1, dur);
    loop_end_s = Math.min(dur, loop_start_s + minSpan);
    loop_start_s = Math.max(0, loop_end_s - minSpan);
  }
  return { loop_start_s, loop_end_s };
}
