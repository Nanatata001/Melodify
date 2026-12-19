import { useMemo } from 'react';
import { StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';

import { DARK_C, shadowsFor, type Colors } from './tokens';

export type { Colors };

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

// The Melody Studio v1.3 design is dark-only (obsidian glass), so there is no scheme switch.
const THEME = { scheme: 'dark' as const, isDark: true, C: DARK_C, ...shadowsFor(true) };

export function useTheme() {
  return THEME;
}

export function useThemedStyles<T extends NamedStyles<T>>(
  factory: (C: Colors, isDark: boolean) => T,
): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => StyleSheet.create(factory(DARK_C, true)), []);
}
