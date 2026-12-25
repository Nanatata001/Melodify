import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';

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
