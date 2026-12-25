import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useI18n } from '@/lib/v13/i18n';
import { useStore } from '@/state/store';
import { S } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

/** For screens that need the account's own drafts and jobs: wait until the saved sign-in has been checked. */
export function SessionGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { C } = useTheme();
  const ready = useStore((s) => s.sessionReady);
  if (ready) return children;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg }}>
      <Card style={{ width: '100%', maxWidth: 420, alignItems: 'center', gap: S.md }}>
        <ActivityIndicator color={C.primary} />
        <T v="body" center accessibilityLiveRegion="polite">{t('sessionConnecting')}</T>
        <Button kind="ghost" label={t('processingBackToHome')} onPress={() => router.replace('/')} />
      </Card>
    </View>
  );
}
