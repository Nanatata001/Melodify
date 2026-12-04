import { useCallback, useMemo } from 'react';
import { StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';

import { setState, useStore } from '@/state/store';
import { DARK_C, LIGHT_C, shadowsFor, type Colors, type ThemeMode } from './tokens';

export type { Colors, ThemeMode };

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function resolveScheme(
  mode: ThemeMode,
  system: 'light' | 'dark' | null | undefined,
): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  return system === 'dark' ? 'dark' : 'light';
}

export function useTheme() {
  const mode: ThemeMode = useStore((s) => s.themeMode ?? 'system');
  const system = useColorScheme();
  const scheme = resolveScheme(mode, system);
  const isDark = scheme === 'dark';
  const C = isDark ? DARK_C : LIGHT_C;
  const { shadow1, shadow2 } = shadowsFor(isDark);
  const setMode = useCallback((m: ThemeMode) => {
    setState({ themeMode: m });
  }, []);
  return { mode, scheme, isDark, C, shadow1, shadow2, setMode };
}

export function useThemedStyles<T extends NamedStyles<T>>(
  factory: (C: Colors, isDark: boolean) => T,
): T {
  const { C, isDark } = useTheme();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => StyleSheet.create(factory(C, isDark)), [C, isDark]);
}
