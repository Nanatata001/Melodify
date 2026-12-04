/**
 * Melodify design tokens — light and dark (Deep Indigo Slate) palettes.
 * Use `useTheme()` in components for reactive light/dark colours; static `C` remains
 * exported as `LIGHT_C` for backward compatibility.
 */
export type ThemeMode = 'system' | 'light' | 'dark';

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
  bg: '#0f101a',
  surface: '#181a28',
  surface2: '#222538',
  line: '#2c3047',
  lineStrong: '#3f4463',
  lineInput: '#6c7293',
  ink: '#f1f2fa',
  muted: '#9ca0bd',
  primary: '#6556f2',
  primaryHover: '#6d5ff5',
  primaryInk: '#b8b1ff',
  primarySoft: '#262350',
  onPrimary: '#ffffff',
  blue: '#6ea0ff',
  mint: '#34d399',
  mintInk: '#6ee7b7',
  mintSoft: '#12352c',
  amberInk: '#fcd34d',
  amberSoft: '#362a12',
  roseInk: '#fda4af',
  roseSoft: '#3b1925',
  focus: '#7ca8ff',
  playBg: '#0d4a3a',
  playBorder: '#34d399',
  playInk: '#ecfdf5',
  playFretBg: '#10b981',
  playFretInk: '#022c22',
  scrim: 'rgba(4, 5, 12, 0.68)',
};

export const C: Colors = LIGHT_C;

export const R = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;

/** 4-pt spacing scale. */
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Thai body font per weight (custom fonts need one family per weight on Android). */
export const F = {
  regular: 'NotoSansThaiLooped_400Regular',
  semibold: 'NotoSansThaiLooped_600SemiBold',
  bold: 'NotoSansThaiLooped_700Bold',
  num: 'Inter_600SemiBold',
  numBold: 'Inter_700Bold',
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
