/**
 * What real Google Sign-In needs on this run (client ID, worker MELODIFY_GOOGLE_CLIENT_ID, the
 * Authorized JavaScript origin for localhost). Replaces the old dev-login hint: local runs use a real
 * Google account too.
 */
import { useEffect, useState } from 'react';
import { Platform, Pressable } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { Button } from '@/components/ui/button';
import { Notice, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { checkHealth, getApiBase, isLocalServerUrl, type Health } from '@/lib/api';
import { describeSignInReadiness } from '@/lib/v13/backend-bridge';
import { S } from '@/theme/tokens';

export function SignInReadiness({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const base = getApiBase();
  const [health, setHealth] = useState<Health | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState(-1);

  useEffect(() => {
    if (!base) return;
    const controller = new AbortController();
    checkHealth(base, { signal: controller.signal })
      .then((h) => {
        if (!controller.signal.aborted) {
          setHealth(h);
          setUnreachable(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setUnreachable(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSettled(attempt);
      });
    return () => controller.abort();
  }, [base, attempt]);

  if (!base) return null;
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : undefined;
  const readiness = describeSignInReadiness(health, { base, origin }, t);
  const problems = [...readiness.problems];
  if (unreachable) {
    problems.unshift(isLocalServerUrl(base) ? t('accountCouldNotReachCheckThe', { v1: base }) : t('accountCouldNotReachTheServer'));
  }
  if (Platform.OS === 'android' && isLocalServerUrl(base)) {
    problems.unshift(t('accountGoogleSignInOnAndroid'));
  }
  if (!problems.length) return null;
  const blocking = !readiness.ok || unreachable;
  if (compact && !blocking) return null;
  return (
    <Notice tone={blocking ? 'err' : 'info'}>
      <Stack gap={S.xs}>
        <T v="smallBold">{blocking ? t('accountGoogleSignInIsUnavailableDetail') : t('accountSetUpGoogleSignIn')}</T>
        {problems.map((p) => (
          <T key={p} v="small">{`• ${p}`}</T>
        ))}
        {unreachable ? (
          <Button kind="soft" label={t('processingTryAgain')} busy={settled !== attempt} disabled={settled !== attempt} onPress={() => setAttempt((n) => n + 1)} />
        ) : null}
        {origin && isLocalServerUrl(base) ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('accountCopyOrigin', 'คัดลอก origin')}
            onPress={() => void navigator.clipboard?.writeText(origin)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <T v="smallBold">{`${t('accountCopyOrigin', 'คัดลอก origin')}: ${origin}`}</T>
          </Pressable>
        ) : null}
      </Stack>
    </Notice>
  );
}
