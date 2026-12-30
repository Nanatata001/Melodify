import type { ReactNode } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { V13_DARK } from '@/theme/v13-tokens';

// The router draws nothing while it downloads a page, and takes no fallback of ours in this mode, so CSS says so
// for as long as the page's own box is empty. The delay keeps it from flashing on a quick connection.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const style = document.createElement('style');
  style.textContent = `[data-loading]:empty::after{content:attr(data-loading);margin:auto;color:${V13_DARK.text2};font:14px ${F.regular},sans-serif;animation:page-loading 1ms 300ms both}
@keyframes page-loading{from{opacity:0}to{opacity:1}}`;
  document.head.appendChild(style);
}

/** The box a page is drawn in; on the web it says the page is opening until there is something to see. */
export function PageLoading({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { t } = useI18n();
  return <View {...({ dataSet: { loading: t('pageLoading') } } as object)} style={[{ flex: 1 }, style]}>{children}</View>;
}
