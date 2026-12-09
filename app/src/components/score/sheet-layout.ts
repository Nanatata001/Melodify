import { MIN_NOTE_W } from '@/theme/layout';

/**
 * Pure layout math for ScoreSheet (no React / react-native imports so Jest can test directly).
 */

/** Proportional slot weight of each H/P follower inside a compact 2–4 note legato cluster. */
export const CLUSTER_FOLLOWER_WEIGHT = 0.55;

/** Max note slots in any beat of a bar (minimum 1). */
export function densestSlots(beatSlotCounts: readonly number[]): number {
  let max = 1;
  for (const count of beatSlotCounts) {
    if (Number.isFinite(count) && count > max) max = count;
  }
  return max;
}

/** Minimum pixel width required by one bar so no note shrinks below `minNoteW`. */
export function barMinWidth(
  slots: number,
  beatsPerBar = 4,
  minNoteW = MIN_NOTE_W,
  gutter = 0,
): number {
  const safeSlots = Number.isFinite(slots) ? Math.max(1, slots) : 1;
  const safeBeats = Number.isFinite(beatsPerBar) ? Math.max(1, beatsPerBar) : 4;
  return safeBeats * safeSlots * minNoteW + gutter;
}

/**
 * Minimum pixel width for one proportional-flex bar given each beat's weighted slot count
 * (normal note/hold = 1.0, legato cluster follower = CLUSTER_FOLLOWER_WEIGHT = 0.55).
 * Each beat contributes at least 1.0 slot; empty input defaults to 4 quarter-note beats.
 */
export function barMinWidthFromBeats(
  beatSlotWeights: readonly number[],
  minNoteW = MIN_NOTE_W,
  gutter = 0,
): number {
  const safeMinNoteW = Number.isFinite(minNoteW) && minNoteW > 0 ? minNoteW : MIN_NOTE_W;
  const safeGutter = Number.isFinite(gutter) ? Math.max(0, gutter) : 0;
  if (beatSlotWeights.length === 0) {
    return 4 * safeMinNoteW + safeGutter;
  }
  let totalWeight = 0;
  for (const weight of beatSlotWeights) {
    totalWeight += Number.isFinite(weight) ? Math.max(1, weight) : 1;
  }
  return totalWeight * safeMinNoteW + safeGutter;
}

/**
 * Target bar count per row (`1..max`) using the 75th-percentile bar width so one
 * super-dense 16th-note bar doesn't collapse an entire desktop/tablet sheet to 1 bar/row
 * (any bar wider than `sheetWidth / n` still gets its own horizontal scroll via `needsHScroll`).
 */
export function barsPerRow(
  sheetWidth: number,
  minBarWidths: readonly number[],
  max = 4,
): number {
  if (!Number.isFinite(sheetWidth) || sheetWidth <= 0 || minBarWidths.length === 0) {
    return 1;
  }
  const sorted = [...minBarWidths].sort((a, b) => a - b);
  const targetWidth = sorted[Math.floor((sorted.length - 1) * 0.75)];
  const upper = Math.max(1, Math.floor(max));
  for (let n = upper; n >= 1; n--) {
    const colWidth = sheetWidth / n;
    if (targetWidth <= colWidth) {
      return n;
    }
  }
  return 1;
}

/** A beat split into this many notes needs a tuplet number (3, 5, 6, 7...); 2, 4 and 8 are plain. */
export function tupletCount(of: number): number | null {
  return Number.isFinite(of) && of >= 3 && of !== 4 && of !== 8 ? of : null;
}

/** Tuplet bracket "└─ 6 ─┘": two hooks (pointing up) and a gap for the number. Empty when too narrow. */
export function tupletBracketPath(x1: number, x2: number, y: number, gapHalf = 6): string {
  const mid = (x1 + x2) / 2;
  const hook = 3;
  if (x2 - x1 < gapHalf * 2 + 4) return '';
  return `M${x1} ${y - hook} L${x1} ${y} L${mid - gapHalf} ${y} M${mid + gapHalf} ${y} L${x2} ${y} L${x2} ${y - hook}`;
}

/**
 * Slide line between two fret numbers on one string: rising when the pitch goes up, falling when
 * it goes down. With no usable previous note a short lead-in line ends at the fret.
 */
export function slidePath(fromX: number | null, toX: number, y: number, up: boolean, fretHalfW = 7): string {
  const x2 = toX - fretHalfW;
  const x1 = fromX !== null && fromX + fretHalfW < x2 - 4 ? fromX + fretHalfW : x2 - 12;
  const dy = up ? 3.5 : -3.5;
  return `M${x1.toFixed(1)} ${(y + dy).toFixed(1)} L${x2.toFixed(1)} ${(y - dy).toFixed(1)}`;
}

export type BeatSpan = { hold: number; weights: readonly number[]; plain: boolean };
export type TupletSpan = { beat: number; count: number; x1: number; x2: number };

/**
 * Where each tuplet bracket sits, as fractions (0..1) of the bar's beat area. A beat holds
 * `weights.length` note columns; `plain` is false for beats packed as a legato cluster (no bracket).
 */
export function tupletSpans(beats: readonly BeatSpan[]): TupletSpan[] {
  const totals = beats.map((b) => Math.max(1, b.hold + b.weights.reduce((s, w) => s + w, 0)));
  const all = totals.reduce((s, t) => s + t, 0) || 1;
  const out: TupletSpan[] = [];
  let offset = 0;
  beats.forEach((b, beat) => {
    const count = b.plain ? tupletCount(b.weights.length) : null;
    if (count !== null) {
      const inner = b.hold + b.weights.reduce((s, w) => s + w, 0);
      const scale = inner > 0 ? totals[beat] / inner : 1;
      out.push({ beat, count, x1: (offset + b.hold * scale) / all, x2: (offset + inner * scale) / all });
    }
    offset += totals[beat];
  });
  return out;
}

/** True when a single bar's minimum width exceeds the available width and needs horizontal scroll. */
export function needsHScroll(sheetWidth: number, barMin: number): boolean {
  return Number.isFinite(sheetWidth) && Number.isFinite(barMin) && sheetWidth > 0 && barMin > sheetWidth;
}
