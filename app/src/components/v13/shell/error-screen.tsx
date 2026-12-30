import { router, useSegments, type ErrorBoundaryProps } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, ScrollView } from 'react-native';

import { ReportProblem } from '@/components/account/legal';
import { Button } from '@/components/ui/button';
import { Stack as VStack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { GlassCard } from '@/components/v13/glass/primitives';
import { listenForWebErrors, reportClientError } from '@/lib/v13/error-report';
import { useI18n } from '@/lib/v13/i18n';
import { claimAutoReload, isStaleBundleError } from '@/lib/v13/stale-bundle';
import { S } from '@/theme/tokens';
import { V13_DARK } from '@/theme/v13-tokens';

/** The logo drawn by public/index.html while the app loads. */
export function removeWebSplash() {
  if (Platform.OS === 'web' && typeof document !== 'undefined') document.getElementById('splash')?.remove();
}

/** What shows in place of a page that failed to open. `shown` is false while its tab is out of sight. */
export function ErrorScreen({ error, retry, shown = true }: ErrorBoundaryProps & { shown?: boolean }) {
  const { t } = useI18n();
  const route = `/${useSegments().join('/')}`;
  const chunk = isStaleBundleError(error) && Platform.OS === 'web';
  const [offline, setOffline] = useState(false);

  useEffect(removeWebSplash, []);

  useEffect(() => {
    void reportClientError(error, route);
    return listenForWebErrors(route);
  }, [error, route]);

  /** Only once the site answers: without a connection a reload ends on the browser's own error page. */
  const reload = useCallback((asked: boolean) => {
    void fetch('/', { method: 'HEAD', cache: 'no-store' }).then(() => {
      if (asked || claimAutoReload(window.sessionStorage, Date.now())) window.location.reload();
    }).catch(() => setOffline(true));
  }, []);

  useEffect(() => {
    if (!chunk || !shown) return;
    const auto = () => reload(false);
    auto();
    window.addEventListener('online', auto);
    return () => window.removeEventListener('online', auto);
  }, [chunk, reload, shown]);

  return (
    <ScrollView role="alert" style={{ backgroundColor: V13_DARK.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: S.lg }}>
      <GlassCard elevated style={{ width: '100%', maxWidth: 420, backgroundColor: V13_DARK.glassModal }}>
        <VStack gap={S.md}>
          <T v="h3">{chunk ? t('rootChunkTitle') : t('rootErrorTitle')}</T>
          <T v="small" muted>
            {t(offline ? 'errNetwork' : chunk ? 'rootChunkDetail' : 'rootErrorDetail')}
          </T>
          <VStack gap={S.sm}>
            <Button label={t('rootRetry')} icon="redo" onPress={() => { if (chunk) reload(true); else void retry(); }} />
            <Button label={t('processingBackToHome')} kind="ghost" icon="home" onPress={() => router.replace('/')} />
            <ReportProblem />
          </VStack>
        </VStack>
      </GlassCard>
    </ScrollView>
  );
}
