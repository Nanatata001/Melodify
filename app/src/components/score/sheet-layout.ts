import { MIN_NOTE_W } from '@/theme/layout';

/**
 * Pure layout math for ScoreSheet (no React / react-native imports so Jest can test directly).
 */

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

/** Largest bar count per row (`1..max`) where every bar fits within `sheetWidth / n`. */
export function barsPerRow(
  sheetWidth: number,
  minBarWidths: readonly number[],
  max = 4,
): number {
  if (!Number.isFinite(sheetWidth) || sheetWidth <= 0 || minBarWidths.length === 0) {
    return 1;
  }
  const upper = Math.max(1, Math.floor(max));
  for (let n = upper; n >= 1; n--) {
    const colWidth = sheetWidth / n;
    if (minBarWidths.every((w) => w <= colWidth)) {
      return n;
    }
  }
  return 1;
}

/** True when a single bar's minimum width exceeds the available width and needs horizontal scroll. */
export function needsHScroll(sheetWidth: number, barMin: number): boolean {
  return Number.isFinite(sheetWidth) && Number.isFinite(barMin) && sheetWidth > 0 && barMin > sheetWidth;
}
