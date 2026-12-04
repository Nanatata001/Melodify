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

describe('theme tokens and scheme resolution', () => {
  test('DARK_C and LIGHT_C expose the exact same keys', () => {
    expect(Object.keys(DARK_C).sort()).toEqual(Object.keys(LIGHT_C).sort());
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
