import { wavePath } from '@/components/v13/score/wave-path';

test('the waveform keeps the loudest peak of each column, mirrored around the middle', () => {
  // 4 peaks into 2 columns (3 px wide): max(0.1, 1) and max(0.2, 0.2), 10 px of half-height each side of y=11.
  expect(wavePath([0.1, 1, 0.2, 0.2], 3, 22)).toBe('M0 11L0.8 1.0L2.3 9.0L3 11L2.3 13.0L0.8 21.0Z');
  expect(wavePath([], 100, 40)).toBe('');
});
