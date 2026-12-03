import { useWindowDimensions } from 'react-native';

import { computeLayout, type Layout, type LayoutOptions } from '@/theme/layout';

/**
 * Responsive layout for the current window. Pass `{ hasNav: true }` from screens inside
 * the (tabs) navigator so `contentWidth` excludes the rail/sidebar.
 */
export function useLayout(options?: LayoutOptions): Layout {
  const { width, height, fontScale } = useWindowDimensions();
  return computeLayout({ width, height, fontScale }, options);
}
