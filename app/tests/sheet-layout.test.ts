import {
  barMinWidth,
  barsPerRow,
  densestSlots,
  needsHScroll,
} from '@/components/score/sheet-layout';
import { MIN_NOTE_W } from '@/theme/layout';

describe('sheet-layout', () => {
  describe('densestSlots', () => {
    it('returns the maximum slot count in a bar with a minimum of 1', () => {
      expect(densestSlots([1, 2, 4, 1])).toBe(4);
      expect(densestSlots([1, 1, 1, 1])).toBe(1);
      expect(densestSlots([])).toBe(1);
      expect(densestSlots([0, -2, Number.NaN])).toBe(1);
    });
  });

  describe('barMinWidth', () => {
    it('computes beats * slots * minNoteW + gutter', () => {
      expect(barMinWidth(1)).toBe(4 * 1 * MIN_NOTE_W); // 128 (quarter-note bar)
      expect(barMinWidth(2)).toBe(4 * 2 * MIN_NOTE_W); // 256 (8th-note bar)
      expect(barMinWidth(4)).toBe(4 * 4 * MIN_NOTE_W); // 512 (16th-note bar)
      expect(barMinWidth(0)).toBe(4 * 1 * MIN_NOTE_W);
    });

    it('includes guitar string-label gutter (22px)', () => {
      expect(barMinWidth(1, 4, MIN_NOTE_W, 22)).toBe(4 * 1 * MIN_NOTE_W + 22); // 150
      expect(barMinWidth(2, 4, MIN_NOTE_W, 22)).toBe(4 * 2 * MIN_NOTE_W + 22); // 278
    });
  });

  describe('barsPerRow & needsHScroll', () => {
    it('renders 16th-note dense bar on 343px as 1 bar/row with horizontal scroll', () => {
      const denseBar = barMinWidth(4); // 512px
      expect(barsPerRow(343, [denseBar])).toBe(1);
      expect(needsHScroll(343, denseBar)).toBe(true);
    });

    it('renders 8th-note bar on 343px as 1 bar/row without horizontal scroll', () => {
      const eighthBar = barMinWidth(2); // 256px
      expect(barsPerRow(343, [eighthBar])).toBe(1);
      expect(needsHScroll(343, eighthBar)).toBe(false);
    });

    it('renders quarter-note bars on 1240px as 4 bars/row', () => {
      const quarterBar = barMinWidth(1); // 128px
      expect(barsPerRow(1240, [quarterBar, quarterBar, quarterBar, quarterBar])).toBe(4);
    });

    it('renders 2 bars/row on 768px when bars need 384px', () => {
      const tripletBar = barMinWidth(3); // 4 * 3 * 32 = 384px
      expect(barsPerRow(768, [tripletBar, tripletBar, tripletBar, tripletBar])).toBe(2);
    });

    it('accounts for guitar gutter 22px across rows', () => {
      const guitarEighth = barMinWidth(2, 4, MIN_NOTE_W, 22); // 278px
      expect(barsPerRow(1240, [guitarEighth, guitarEighth])).toBe(4);
      expect(barsPerRow(343, [guitarEighth])).toBe(1);
      expect(needsHScroll(343, guitarEighth)).toBe(false);
      expect(needsHScroll(270, guitarEighth)).toBe(true);
    });

    it('handles edge cases (width=0, empty array, non-positive widths)', () => {
      expect(barsPerRow(0, [128, 128])).toBe(1);
      expect(barsPerRow(-100, [128])).toBe(1);
      expect(barsPerRow(1240, [])).toBe(1);
      expect(needsHScroll(0, 512)).toBe(false);
      expect(needsHScroll(343, 343)).toBe(false);
    });
  });
});
