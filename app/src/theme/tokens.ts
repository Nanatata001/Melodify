/**
 * Melodify design tokens — light and dark (Deep Indigo Slate) palettes.
 * Use `useTheme()` in components for reactive light/dark colours; static `C` remains
 * exported as `LIGHT_C` for backward compatibility.
 */

export const LIGHT_C = {
  bg: '#f6f6fb',
  surface: '#ffffff',
  surface2: '#f0f0f8',
  line: '#e2e2ee',
  lineStrong: '#c9c9dc',
  lineInput: '#8a8ba5',
  ink: '#17172b',
  muted: '#55576f',
  primary: '#5b4cf0',
  primaryHover: '#4a3be0',
  primaryInk: '#4334d6',
  primarySoft: '#eceafe',
  onPrimary: '#ffffff',
  blue: '#3d6ff5',
  mint: '#34c9a5',
  mintInk: '#08735b',
  mintSoft: '#ddf7ef',
  amberInk: '#835600',
  amberSoft: '#fff1d1',
  roseInk: '#b0244c',
  roseSoft: '#fde8ee',
  focus: '#3d6ff5',
  playBg: '#a7f3d0',
  playBorder: '#059669',
  playInk: '#064e3b',
  playFretBg: '#047857',
  playFretInk: '#ffffff',
  scrim: 'rgba(21, 18, 43, 0.42)',
} as const;

export type Colors = { [K in keyof typeof LIGHT_C]: string };

export const DARK_C: Colors = {
  // Melody Studio v1.3 "Apple Glass": obsidian + matte champagne gold (friend's reference design)
  bg: '#0a0c11',
  surface: '#13161e',
  surface2: '#1b1f2a',
  line: 'rgba(255, 255, 255, 0.10)',
  lineStrong: 'rgba(255, 255, 255, 0.18)',
  lineInput: 'rgba(255, 255, 255, 0.26)',
  ink: '#f1f4f9',
  muted: '#a8b2c4',
  primary: '#d4a857',
  primaryHover: '#e3bc72',
  primaryInk: '#d4a857',
  primarySoft: 'rgba(212, 168, 87, 0.16)',
  onPrimary: '#111318',
  blue: '#7c94c4',
  mint: '#6bc28c',
  mintInk: '#6bc28c',
  mintSoft: 'rgba(107, 194, 140, 0.15)',
  amberInk: '#dda358',
  amberSoft: 'rgba(221, 163, 88, 0.16)',
  roseInk: '#d66f6f',
  roseSoft: 'rgba(214, 111, 111, 0.16)',
  focus: '#e3bc72',
  playBg: 'rgba(212, 168, 87, 0.24)',
  playBorder: '#d4a857',
  playInk: '#f1f4f9',
  playFretBg: '#d4a857',
  playFretInk: '#111318',
  scrim: 'rgba(4, 5, 9, 0.72)',
};

export const C: Colors = LIGHT_C;

export const R = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;

/** 4-pt spacing scale. */
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Thai body font per weight (IBM Plex Sans Thai; numbers in JetBrains Mono) (custom fonts need one family per weight on Android). */
export const F = {
  regular: 'IBMPlexSansThai_400Regular',
  semibold: 'IBMPlexSansThai_600SemiBold',
  bold: 'IBMPlexSansThai_700Bold',
  num: 'JetBrainsMono_600SemiBold',
  numBold: 'JetBrainsMono_700Bold',
} as const;

/** Minimum touch target (project target, above WCAG 2.2 AA 24px). */
export const TOUCH = 44;

export type ShadowStyle = {
  readonly shadowColor: string;
  readonly shadowOpacity: number;
  readonly shadowRadius: number;
  readonly shadowOffset: { readonly width: number; readonly height: number };
  readonly elevation: number;
};

export const shadow1: ShadowStyle = {
  shadowColor: '#17172b',
  shadowOpacity: 0.06,
  shadowRadius: 2,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
};

export const shadow2: ShadowStyle = {
  shadowColor: '#3c30be',
  shadowOpacity: 0.18,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 8 },
  elevation: 4,
};

const darkShadow1: ShadowStyle = {
  shadowColor: '#000000',
  shadowOpacity: 0.28,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
};

const darkShadow2: ShadowStyle = {
  shadowColor: '#000000',
  shadowOpacity: 0.42,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 8 },
  elevation: 5,
};

export function shadowsFor(isDark: boolean): { shadow1: ShadowStyle; shadow2: ShadowStyle } {
  return isDark ? { shadow1: darkShadow1, shadow2: darkShadow2 } : { shadow1, shadow2 };
}

/** Widest content column on tablets/desktop web. */
export const MAX_W = 760;
