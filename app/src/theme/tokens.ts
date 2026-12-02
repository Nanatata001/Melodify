/**
 * Melodify design tokens — the purple theme from docs/ux-redesign (DESIGN-DIRECTION.md §4,
 * prototype/styles.css :root). Use these instead of literal colours or sizes.
 */
export const C = {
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
} as const;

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

export const shadow1 = {
  shadowColor: '#17172b',
  shadowOpacity: 0.06,
  shadowRadius: 2,
  shadowOffset: { width: 0, height: 1 },
  elevation: 1,
} as const;

export const shadow2 = {
  shadowColor: '#3c30be',
  shadowOpacity: 0.18,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 8 },
  elevation: 4,
} as const;

/** Widest content column on tablets/desktop web. */
export const MAX_W = 760;
