import { V13_DARK, V13_LIGHT, type V13Colors } from '../src/theme/v13-tokens';

const rgb = (c: string) => {
  if (c.startsWith('#')) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1);
  return (c.match(/[\d.]+/g) as string[]).map(Number);
};
const over = (top: string, base: number[]) => {
  const t = rgb(top);
  return [0, 1, 2].map((i) => t[i] * t[3] + base[i] * (1 - t[3])).concat(1);
};
const lum = (c: number[]) => {
  const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (fg: number[], bg: number[]) => {
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

describe.each([['dark', V13_DARK as V13Colors], ['light', V13_LIGHT]])('%s text contrast', (_n, c) => {
  const base = rgb(c.bg);
  const surfaces = [c.bg, c.glass1, c.glass2, c.glass3, c.glassBar].map((s) => over(s, base));
  it.each(['text', 'text2', 'text3', 'accent', 'ok', 'warn', 'danger'] as const)('%s >= 4.5:1 on every surface', (k) => {
    for (const s of surfaces) expect(ratio(rgb(c[k]), s)).toBeGreaterThanOrEqual(4.5);
  });
  it('accentInk on accent >= 4.5:1', () => {
    expect(ratio(rgb(c.accentInk), rgb(c.accent))).toBeGreaterThanOrEqual(4.5);
  });
});
