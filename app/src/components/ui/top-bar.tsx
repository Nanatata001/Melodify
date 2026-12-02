import { router } from 'expo-router';
import { type ReactNode } from 'react';
import { View } from 'react-native';

import { C, MAX_W, S } from '@/theme/tokens';
import { IconButton } from './button';
import { T } from './text';

/** Header for stack screens: back button, optional overline + title, trailing actions. */
export function TopBar({ title, overline, right, onBack }: { title: string; overline?: string; right?: ReactNode; onBack?: () => void }) {
  return (
    <View style={{ backgroundColor: C.bg }}>
      <View style={{ width: '100%', maxWidth: MAX_W, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingHorizontal: S.sm, paddingVertical: S.xs }}>
        <IconButton icon="left" label="กลับ" onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))} />
        <View style={{ flex: 1, minWidth: 0 }}>
          {overline ? <T v="label" muted numberOfLines={1}>{overline}</T> : null}
          <T v="h3" numberOfLines={1} accessibilityRole="header">{title}</T>
        </View>
        {right}
      </View>
    </View>
  );
}
