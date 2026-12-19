import { router } from 'expo-router';
import { type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { MAX_W_READ } from '@/theme/layout';
import { S, TOUCH } from '@/theme/tokens';
import { V13_DARK } from '@/theme/v13-tokens';
import { useTheme } from '@/theme/use-theme';
import { IconButton } from './button';
import { useSafeInsets } from './primitives';
import { T } from './text';

/** Header for stack screens: back button, optional overline + title, trailing actions. */
export function TopBar({
  title,
  overline,
  right,
  onBack,
  maxWidth = MAX_W_READ,
  safeTop,
  onOverlinePress,
}: {
  title: string;
  overline?: string;
  right?: ReactNode;
  onBack?: () => void;
  maxWidth?: number;
  safeTop?: boolean;
  onOverlinePress?: () => void;
}) {
  const { C } = useTheme();
  const { t } = useI18n();
  const insets = useSafeInsets();
  return (
    <View style={{ backgroundColor: V13_DARK.glassBar, borderBottomWidth: 1, borderBottomColor: V13_DARK.border, paddingTop: safeTop ? insets.top : undefined }}>
      <View style={{ width: '100%', maxWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingHorizontal: S.sm, paddingVertical: S.xs }}>
        <IconButton icon="left" label={t('sectionBack')} onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))} />
        <View style={{ flex: 1, minWidth: 0 }}>
          {overline ? (
            onOverlinePress ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={overline}
                hitSlop={8}
                onPress={onOverlinePress}
                style={({ pressed }) => ({ alignSelf: 'flex-start', maxWidth: '100%', minHeight: TOUCH, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
                <T v="label" color={C.primaryInk} numberOfLines={1}>{overline}</T>
              </Pressable>
            ) : (
              <T v="label" muted numberOfLines={1}>{overline}</T>
            )
          ) : null}
          <T v="h3" numberOfLines={1} accessibilityRole="header">{title}</T>
        </View>
        {right}
      </View>
    </View>
  );
}
