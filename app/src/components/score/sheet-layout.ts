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

/** True when a single bar's minimum width exceeds the available width and needs horizontal scroll. */
export function needsHScroll(sheetWidth: number, barMin: number): boolean {
  return Number.isFinite(sheetWidth) && Number.isFinite(barMin) && sheetWidth > 0 && barMin > sheetWidth;
}
