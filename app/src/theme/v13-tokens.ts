/**
 * Melody Studio v1.3 — Apple-Style Frosted Glass Design System Tokens (React Native + Web)
 * Ported directly from web/src/styles/v13-glass.css (Obsidian + Matte Champagne Gold)
 * plus crisp White-Paper / Black-Ink tokens for Guitar Pro TAB & 8-Room Thai Notation.
 */

export const V13_DARK = {
  bg: '#0a0c11',
  bgDeep: '#07090d',

  // Apple-style layered glass surfaces
  glass1: 'rgba(24, 28, 38, 0.62)',
  glass2: 'rgba(33, 38, 52, 0.72)',
  glass3: 'rgba(45, 52, 70, 0.78)',
  glassBar: 'rgba(18, 21, 29, 0.76)',
  glassModal: 'rgba(18, 21, 29, 0.92)',

  border: 'rgba(255, 255, 255, 0.10)',
  borderStrong: 'rgba(255, 255, 255, 0.18)',
  specular: 'rgba(255, 255, 255, 0.14)',
  specularSoft: 'rgba(255, 255, 255, 0.08)',

  // Typography
  text: '#f1f4f9',
  text2: '#a8b2c4',
  text3: '#8a94a9', // friend's #768096 lifted to pass WCAG AA (4.6:1) on glass3

  // Signature matte champagne gold accent
  accent: '#d4a857',
  accentHover: '#e3bc72',
  accentInk: '#111318',
  accentSoft: 'rgba(212, 168, 87, 0.16)',
  accentBorder: 'rgba(212, 168, 87, 0.46)',

  // Semantic colors
  ok: '#6bc28c',
  okSoft: 'rgba(107, 194, 140, 0.15)',
  warn: '#dda358',
  warnSoft: 'rgba(221, 163, 88, 0.16)',
  danger: '#e07b7b',
  dangerSoft: 'rgba(214, 111, 111, 0.16)',

  // Crisp White-Paper / Black-Ink tokens for Guitar Pro TAB & 8-Room Thai Table
  paperBg: '#ffffff',
  paperInk: '#111111',
  paperLine: '#222222',
  paperMuted: '#555555',
  paperGridBorder: '#cbd5e1',
  paperActiveBg: 'rgba(212, 168, 87, 0.24)',
  paperPlayhead: '#d4a857',
} as const;

export type V13Colors = { [K in keyof typeof V13_DARK]: string };

export const V13_LIGHT: V13Colors = {
  bg: '#f5f6fa',
  bgDeep: '#eaedf4',

  glass1: 'rgba(255, 255, 255, 0.78)',
  glass2: 'rgba(255, 255, 255, 0.88)',
  glass3: 'rgba(244, 246, 251, 0.94)',
  glassBar: 'rgba(255, 255, 255, 0.86)',
  glassModal: 'rgba(255, 255, 255, 0.97)',

  border: 'rgba(15, 23, 42, 0.10)',
  borderStrong: 'rgba(15, 23, 42, 0.18)',
  specular: 'rgba(255, 255, 255, 0.90)',
  specularSoft: 'rgba(255, 255, 255, 0.60)',

  text: '#111318',
  text2: '#475569',
  text3: '#5b6a80',

  accent: '#8a6116',
  accentHover: '#755011',
  accentInk: '#ffffff',
  accentSoft: 'rgba(182, 134, 46, 0.14)',
  accentBorder: 'rgba(182, 134, 46, 0.42)',

  ok: '#17794a',
  okSoft: 'rgba(31, 143, 83, 0.12)',
  warn: '#8f5a10',
  warnSoft: 'rgba(180, 116, 29, 0.14)',
  danger: '#c24141',
  dangerSoft: 'rgba(194, 65, 65, 0.12)',

  paperBg: '#ffffff',
  paperInk: '#111111',
  paperLine: '#222222',
  paperMuted: '#555555',
  paperGridBorder: '#cbd5e1',
  paperActiveBg: 'rgba(182, 134, 46, 0.22)',
  paperPlayhead: '#b6862e',
};

export const V13_RADIUS = {
  sm: 10,
  md: 14,
  lg: 20,
  pill: 999,
} as const;

export const V13_SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const V13_LAYER_COLORS = [
  '#d4a857', // champagne gold
  '#6bc28c', // mint emerald
  '#7c94c4', // slate blue
  '#dda358', // warm amber
  '#d66f6f', // coral rose
  '#a78bfa', // lavender
] as const;

export const V13_MAX_PLAYBACK_RATE = 1.25;
export const V13_MIN_PLAYBACK_RATE = 0.5;

/** The v1.3 prototype's gold button (`.btn-primary`): top-lit gradient, inner highlight and a soft gold glow. */
export const V13_GOLD_AURA = {
  borderColor: 'rgba(255,255,255,0.25)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 3px 12px rgba(212,168,87,0.24)',
  experimental_backgroundImage: 'linear-gradient(180deg, #e0b768 0%, #c89a47 100%)',
  // react-native-web reads the plain CSS name.
  backgroundImage: 'linear-gradient(180deg, #e0b768 0%, #c89a47 100%)',
} as object;
