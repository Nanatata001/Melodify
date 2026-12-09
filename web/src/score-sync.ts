/**
 * Score view ↔ real audio sync helpers: a per-project offset (ms) between the audio and the notes,
 * and an A–B loop measured in seconds from the clip start. Pure, so the playhead, the highlight
 * and the loop all agree and can be unit-tested.
 */

export const OFFSET_LIMIT_MS = 10_000;
export const MIN_LOOP_SEC = 0.1;

/** Clamp and round an offset typed by the user (ms). Non-numbers become 0. */
export function clampOffsetMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.round(Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, ms)));
}

/**
 * Note time (ms on the sheet) at a position in the audio (sec from the clip start).
 * A positive offset means the audio runs ahead of the notes, e.g. +1500 for a 1.5 s intro the
 * transcription does not contain.
 */
export function noteTimeMs(audioRelSec: number, offsetMs: number): number {
  return audioRelSec * 1000 - offsetMs;
}

const offsetKey = (projectId: string) => `melodify.scoreSyncOffset.${projectId}`;

export function loadOffsetMs(projectId: string, store: Pick<Storage, "getItem"> | null = safeStorage()): number {
  try {
    return clampOffsetMs(Number(store?.getItem(offsetKey(projectId)) ?? 0));
  } catch {
    return 0;
  }
}

export function saveOffsetMs(projectId: string, ms: number, store: Pick<Storage, "setItem" | "removeItem"> | null = safeStorage()): void {
  try {
    const v = clampOffsetMs(ms);
    if (v === 0) store?.removeItem(offsetKey(projectId));
    else store?.setItem(offsetKey(projectId), String(v));
  } catch {
    /* private mode / quota: the offset just is not remembered */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export interface AbLoop {
  a: number | null; // sec from the clip start
  b: number | null;
}

export const NO_LOOP: AbLoop = { a: null, b: null };

/** Set point A or B. A B at or before A (or an A at or after B) drops the other point. */
export function setLoopPoint(loop: AbLoop, which: "a" | "b", sec: number): AbLoop {
  const t = Math.max(0, Math.round(sec * 100) / 100);
  if (which === "a") return { a: t, b: loop.b !== null && loop.b > t + MIN_LOOP_SEC ? loop.b : null };
  const a = loop.a ?? 0;
  if (t <= a + MIN_LOOP_SEC) return { a: loop.a, b: null };
  return { a, b: t };
}

export function loopActive(loop: AbLoop): loop is { a: number; b: number } {
  return loop.a !== null && loop.b !== null && loop.b > loop.a + MIN_LOOP_SEC;
}

/** Where playback should be: jump back to A when it reaches B or sits outside [A, B). null = keep going. */
export function loopTarget(loop: AbLoop, relSec: number): number | null {
  if (!loopActive(loop)) return null;
  return relSec >= loop.b || relSec < loop.a - 0.05 ? loop.a : null;
}

export function loopLabel(loop: AbLoop, fmt: (sec: number) => string): string {
  if (loopActive(loop)) return `${fmt(loop.a)}–${fmt(loop.b)}`;
  if (loop.a !== null) return `A ${fmt(loop.a)} → ตั้ง B`;
  return "ไม่วนลูป";
}

/**
 * Where to put the audio when the user clicks a note: inverse of noteTimeMs, clamped to the clip.
 * relSec is seconds from the clip start; audioSec adds the clip start (position in the audio element).
 */
export function seekTargetForNote(
  noteStartMs: number,
  offsetMs: number,
  clipStartSec: number,
  clipDurSec: number,
): { relSec: number; audioSec: number } {
  const raw = (Number.isFinite(noteStartMs) ? noteStartMs : 0) / 1000 + offsetMs / 1000;
  const relSec = Math.max(0, Math.min(Math.max(0, clipDurSec), raw));
  return { relSec, audioSec: clipStartSec + relSec };
}

/** True when a position (sec from the clip start) is inside the active A–B loop (no loop = always true). */
export function loopContains(loop: AbLoop, relSec: number): boolean {
  if (!loopActive(loop)) return true;
  return relSec >= loop.a - 0.05 && relSec < loop.b;
}

/** Index of the last item whose start is at or before ms (0 when ms precedes every item). */
export function itemIndexAtMs(starts: readonly number[], ms: number): number {
  let idx = 0;
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] <= ms) idx = i;
    else break;
  }
  return idx;
}
