import { Platform, useWindowDimensions, type LayoutChangeEvent, type ViewStyle } from 'react-native';

import { computeLayout, type Layout, type LayoutOptions } from '@/theme/layout';

/**
 * Responsive layout for the current window. Pass `{ hasNav: true }` from screens inside
 * the (tabs) navigator so `contentWidth` excludes the rail/sidebar.
 */
export function useLayout(options?: LayoutOptions): Layout {
  const { width, height, fontScale } = useWindowDimensions();
  return computeLayout({ width, height, fontScale }, options);
}

/** onLayout handler for a measured width. A hidden tab measures 0; keeping the last width saves a full rebuild on return. */
export function onWidth(set: (width: number) => void) {
  return (event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    if (width > 0) set(width);
  };
}

/**
 * Web: the browser skips layout and paint of a row while it is off screen, but keeps it for search, screen
 * readers and scrolling. Only for rows of a fixed height; not for paper, which prints every row.
 */
export const SKIP_OFFSCREEN = (Platform.OS === 'web' ? { contentVisibility: 'auto' } : null) as ViewStyle | null;
