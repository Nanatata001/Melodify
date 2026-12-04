/// <reference types="jest" />
import { getState, setState } from '@/state/store';
import { DARK_C, LIGHT_C, shadowsFor } from '@/theme/tokens';
import { resolveScheme } from '@/theme/use-theme';

jest.mock('@/state/persistence', () => ({
  readSavedState: jest.fn().mockResolvedValue(null),
  writeSavedState: jest.fn().mockResolvedValue(undefined),
  parseThemeMode: (v: unknown) => (v === 'system' || v === 'light' || v === 'dark' ? v : 'system'),
}));
jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: {} }));

/** WCAG 2.x relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('theme tokens and scheme resolution', () => {
  test('DARK_C and LIGHT_C expose the exact same keys', () => {
    expect(Object.keys(DARK_C).sort()).toEqual(Object.keys(LIGHT_C).sort());
  });

  test.each([
    ['light', LIGHT_C],
    ['dark', DARK_C],
  ])('%s primary buttons and playing fret digits meet WCAG AA (4.5:1)', (_name, colors) => {
    expect(contrast(colors.onPrimary, colors.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.playFretInk, colors.playFretBg)).toBeGreaterThanOrEqual(4.5);
  });

  test('light playing fret uses white digits on a background passing AA', () => {
    expect(contrast('#ffffff', LIGHT_C.playFretBg)).toBeGreaterThanOrEqual(4.5);
  });

  test('resolveScheme resolves system, light, and dark modes', () => {
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('system', undefined)).toBe('light');
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });

  test('shadowsFor returns darker shadows for dark mode', () => {
    expect(shadowsFor(false).shadow1.shadowColor).toBe('#17172b');
    expect(shadowsFor(true).shadow1.shadowColor).toBe('#000000');
    expect(shadowsFor(true).shadow2.shadowColor).toBe('#000000');
  });

  test('store updates themeMode via setState', () => {
    expect(getState().themeMode).toBe('system');
    setState({ themeMode: 'dark' });
    expect(getState().themeMode).toBe('dark');
    setState({ themeMode: 'light' });
    expect(getState().themeMode).toBe('light');
    setState({ themeMode: 'system' });
    expect(getState().themeMode).toBe('system');
  });
});
