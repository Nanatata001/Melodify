/**
 * Playback timing rules shared by the score, timeline and overview (docs/plans/SYNC-HP-PLAN.md).
 * Pure functions so the highlight and the playhead can never disagree.
 */

export interface TimedNote {
  start_ms: number;
  end_ms: number;
}

export const LATENCY_STEP_MS = 10;
export const LATENCY_MAX_MS = 500;

/**
 * t (ms in the segment) = (player time - segment start) * 1000 - latency * rate.
 * Latency is device time, but the player clock runs at playbackRate, so the delay in media time is latency * rate.
 * Positive latency = highlight later.
 */
export function soundingTimeMs(audioTimeSec: number, segStartSec: number, latencyMs: number, playbackRate = 1): number {
  return (audioTimeSec - segStartSec) * 1000 - latencyMs * playbackRate;
}

/** Index of the sounding note at t: startMs <= t < endMs, latest start wins; -1 when none. */
export function soundingIndex(notes: readonly TimedNote[], t: number): number {
  let best = -1;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.start_ms <= t && t < n.end_ms && (best < 0 || n.start_ms >= notes[best].start_ms)) best = i;
  }
  return best;
}

/** Start of the latest note that has begun by t; 0 before the first note. */
export function lastOnsetAt(notes: readonly TimedNote[], t: number): number {
  let onset = 0;
  for (const n of notes) if (n.start_ms <= t && n.start_ms > onset) onset = n.start_ms;
  return onset;
}

export interface Anchor {
  ms: number;
  x: number;
}

/** Strictly increasing (ms, x) anchors: points that would run backwards are skipped. */
export function monotoneAnchors(points: Anchor[]): Anchor[] {
  const out: Anchor[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || (p.ms > last.ms && p.x > last.x)) out.push(p);
  }
  return out;
}

/** x for time ms: linear between anchors, clamped at both ends. */
export function playheadX(anchors: readonly Anchor[], ms: number): number | null {
  if (!anchors.length) return null;
  if (ms <= anchors[0].ms) return anchors[0].x;
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (ms <= b.ms) return a.x + ((ms - a.ms) / (b.ms - a.ms)) * (b.x - a.x);
  }
  return anchors[anchors.length - 1].x;
}

/** Latency rounded to a 10 ms step and clamped to +-500 ms. */
export function clampLatency(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.max(-LATENCY_MAX_MS, Math.min(LATENCY_MAX_MS, Math.round(ms / LATENCY_STEP_MS) * LATENCY_STEP_MS));
}

/** Default latency from AudioContext.outputLatency + baseLatency (seconds), else 0. */
export function defaultLatencyMs(c: { outputLatency?: number; baseLatency?: number } | null | undefined): number {
  if (!c) return 0;
  const s = (c.outputLatency ?? 0) + (c.baseLatency ?? 0);
  return Number.isFinite(s) && s > 0 ? clampLatency(s * 1000) : 0;
}
