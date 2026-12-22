import { tapAlongOffsetMs } from '@/lib/latency';

const clicks = [0, 600, 1200, 1800, 2400, 3000, 3600, 4200];

test('tap-along offset is the median of taps 3 to 8, each against its own click', () => {
  // Warm-up taps 1–2 are ignored even when far off, and one stray tap does not move the median.
  expect(tapAlongOffsetMs(clicks, [900, 1000, 1320, 1910, 2530, 3110, 3720, 4900])).toBe(120);
  expect(tapAlongOffsetMs(clicks, [0, 0, 1150, 1760, 2390])).toBe(-40);
});

test('too few counted taps give no offset', () => {
  expect(tapAlongOffsetMs(clicks, [0, 600, 1210, 1810])).toBeNull();
  expect(tapAlongOffsetMs(clicks.slice(0, 3), [0, 600, 1210, 1810, 2410])).toBeNull();
});
