import { splitSize } from '@/components/v13/score/practice-split';

describe('practice split clamp', () => {
  it('keeps both panes above their minimums', () => {
    expect(splitSize(0.4, 1400, false)).toBe(560);
    expect(splitSize(0, 1400, false)).toBe(240); // video min
    expect(splitSize(1, 1400, false)).toBe(1400 - 36 - 320); // score min
    expect(splitSize(1, 800, true)).toBe(800 - 36 - 200);
  });

  it('favours the score when there is no room for both minimums', () => {
    expect(splitSize(0.5, 500, false)).toBe(500 - 36 - 320);
  });
});
