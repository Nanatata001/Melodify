/**
 * Single source of truth for responsive layout.
 *
 * Screens decide layout from `useLayout()` (src/hooks/use-layout.ts), never from raw
 * window widths. Window classes follow Material's window size classes.
 */

import { Platform } from 'react-native';

export type WindowClass = 'compact' | 'medium' | 'expanded';

/** Window width (dp/px) where each class starts. */
export const BREAKPOINT = { medium: 600, expanded: 1024 } as const;


/** Forms, settings, reading text. */
export const MAX_W_READ = 760;
/** Score workspace (section screen) column. */
export const MAX_W_WORK = 1280;
/** Note editor / proposal panel docked beside the score on expanded windows. */
export const SIDE_PANEL_W = 360;

/** Minimum width of a list tile before the grid drops a column. */
export const LIST_TILE_MIN_W = 340;
export const LIST_MAX_COLS = 3;

/** Narrowest a single note may be drawn in the score; hitSlop tops it up to TOUCH. */
export const MIN_NOTE_W = 32;
/** Share of the visible height the score must keep on the practice / edit screen. */
export const SCORE_MIN_HEIGHT_RATIO = 0.45;

/** Windows shorter than this get compact chrome (collapsed controls, peek editor). */
export const SHORT_H = 700;
export const SIDEWAYS_H = 500;
/** Fixed-height boxes scale with the system font up to this factor. */
export const MAX_FONT_SCALE = 1.6;

export type LayoutInput = { width: number; height: number; fontScale: number };
export type LayoutOptions = { /** Screen sits inside the (tabs) navigator, beside a rail/sidebar. */ hasNav?: boolean };

export type Layout = {
  width: number;
  height: number;
  windowClass: WindowClass;
  isCompact: boolean;
  isMedium: boolean;
  isExpanded: boolean;
  /** Width taken by the rail/sidebar beside the content (0 on phones and stack screens). */
  navWidth: number;
  /** Width left for the screen's own content. */
  contentWidth: number;
  isLandscape: boolean;
  isShort: boolean;
  /** A phone on its side (or as low a window): every pinned bar takes from the little height there is. */
  isSideways: boolean;
  /** System font scale, capped to MAX_FONT_SCALE. Multiply fixed heights by this. */
  fontScale: number;
};

export function windowClassFor(width: number): WindowClass {
  if (width >= BREAKPOINT.expanded) return 'expanded';
  if (width >= BREAKPOINT.medium) return 'medium';
  return 'compact';
}

// v1.3 shell puts navigation in a top bar, so tabs no longer lose a side column.
function navWidthFor(_windowClass: WindowClass): number {
  return 0;
}

function clampFontScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(scale, MAX_FONT_SCALE);
}

export function computeLayout({ width, height, fontScale }: LayoutInput, { hasNav = false }: LayoutOptions = {}): Layout {
  const windowClass = windowClassFor(width);
  const navWidth = hasNav ? navWidthFor(windowClass) : 0;
  return {
    width,
    height,
    windowClass,
    isCompact: windowClass === 'compact',
    isMedium: windowClass === 'medium',
    isExpanded: windowClass === 'expanded',
    navWidth,
    contentWidth: Math.max(0, width - navWidth),
    isLandscape: width > height,
    isShort: height < SHORT_H,
    isSideways: height < SIDEWAYS_H && width >= BREAKPOINT.medium,
    fontScale: clampFontScale(fontScale),
  };
}

/** Columns for a card/tile grid that fills `contentWidth`. */
export function listColumns(contentWidth: number): number {
  const cols = Math.floor(contentWidth / LIST_TILE_MIN_W);
  return Math.min(LIST_MAX_COLS, Math.max(1, cols));
}

/** Touch-first device: native, or a browser whose main pointer is coarse (phones, tablets). Hide mouse and keyboard hints there. */
export function isTouchDevice(): boolean {
  if (Platform.OS !== 'web') return true;
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}
