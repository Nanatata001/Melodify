/**
 * "เซิร์ฟเวอร์ถอดเสียง": where the app sends audio (the home PC running worker/melodify/server.py).
 * Empty = demo mode. Shows whether the server is reachable, its device, and how sign-in works.
 */
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { Button } from '@/components/ui/button';
import { Card, Notice, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { checkHealth, getConfiguredApiBase, isLocalServerUrl, isUnreachable, normalizeBase, type Health } from '@/lib/api';
import { setServer, useStore } from '@/state/store';
import { F, R, S, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

type Check = { state: 'idle' } | { state: 'busy'; waking?: boolean } | { state: 'ok'; h: Health } | { state: 'err'; msg: string };

export function ServerCard({ embedded = false }: { embedded?: boolean }) {
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles((colors) => ({
    input: {
      minHeight: TOUCH,
      borderWidth: 1.5,
      borderColor: colors.lineInput,
      borderRadius: R.md,
      paddingHorizontal: S.md,
      fontFamily: F.regular,
      fontSize: 16,
      color: colors.ink,
      backgroundColor: colors.surface,
    },
  }));
  const base = useStore((s) => s.serverBase);
  const [url, setUrl] = useState(base);
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [busySource, setBusySource] = useState<'configured' | 'custom' | null>(null);
  const configuredBase = getConfiguredApiBase();

  const connect = async (address = url, source: 'configured' | 'custom' = 'custom') => {
    let next = '';
    try {
      next = normalizeBase(address);
    } catch (e) {
      setCheck({ state: 'err', msg: e instanceof Error ? e.message : t('accountInvalidAddress') });
      return;
    }
    if (!next) {
      setServer('');
      setCheck({ state: 'idle' });
      return;
    }
    setBusySource(source);
    setCheck({ state: 'busy', waking: !isLocalServerUrl(next) });
    try {
      const h = await checkHealth(next, {
        onWaking: () => setCheck({ state: 'busy', waking: true }),
      });
      setServer(next);
      setCheck({ state: 'ok', h });
    } catch (e) {
      setCheck({
        state: 'err',
        msg: isUnreachable(e)
          ? (isLocalServerUrl(next)
            ? t('accountCouldNotConnectCheckThe')
            : t('accountCouldNotReachTheServer'))
          : e instanceof Error ? e.message : t('accountCouldNotConnect'),
      });
    } finally {
      setBusySource(null);
    }
  };

  const signInHow = (h: Health) =>
    h.auth_configured
      ? h.dev_login
        ? t('accountGoogleSignInIsRequired')
        : t('accountSignInWithGoogleTo')
      : t('accountGoogleSignInIsUnavailable');

  const body = (
    <Stack gap={S.md}>
      {!embedded ? <T v="h3">{t('accountTranscriptionServer')}</T> : null}
      <T v="small" muted>
        {base ? t('accountAudioIsSentToFor', { v1: base }) : t('accountDemoModeSimulatedTranscriptionRuns')}
      </T>
      <Stack gap={S.sm}>
        <T v="label" muted nativeID="serverUrlLabel">{t('accountServerAddressBlankForDemo')}</T>
        <TextInput
          accessibilityLabelledBy="serverUrlLabel" accessibilityLabel={t('accountServerAddress')}
          value={url} onChangeText={setUrl} placeholder={configuredBase || 'http://192.168.1.20:8000'} placeholderTextColor={C.muted}
          autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" onSubmitEditing={() => void connect(url, 'custom')}
          style={styles.input}
        />
        <Row gap={S.sm} wrap>
          {configuredBase && base !== configuredBase ? (
            <Button label={t('accountUseMelodifyServer')} icon="link" kind={!url.trim() ? 'primary' : 'soft'} busy={busySource === 'configured'} disabled={check.state === 'busy'} onPress={() => {
              setUrl(configuredBase);
              void connect(configuredBase, 'configured');
            }} />
          ) : null}
          {url.trim() || !configuredBase ? (
            <Button label={url.trim() ? t('accountConnect') : t('accountUseDemoMode')} icon="link" busy={busySource === 'custom'} disabled={check.state === 'busy'} onPress={() => void connect(url, 'custom')} />
          ) : null}
          {base ? <Button label={t('accountReturnToDemoMode')} kind="ghost" disabled={check.state === 'busy'} onPress={() => { setUrl(''); setServer(''); setCheck({ state: 'idle' }); }} /> : null}
        </Row>
      </Stack>
      {check.state === 'busy' && check.waking ? (
        <Notice tone="info">{t('accountConnectingAndWakingTheServer')}</Notice>
      ) : null}
      {check.state === 'ok' ? (
        <Notice tone="ok">
          <View style={{ gap: 2 }}>
            <T v="smallBold" color={C.mintInk}>{t('accountConnected')}</T>
            <T v="small" color={C.mintInk}>
              {t('accountProcessingWith', { v1: check.h.device === 'cuda' ? t('accountGpu') : check.h.device === 'cpu' ? 'CPU' : (check.h.device ?? '–'), v2: signInHow(check.h) })}
            </T>
          </View>
        </Notice>
      ) : null}
      {check.state === 'err' ? <Notice tone="err">{check.msg}</Notice> : null}
    </Stack>
  );

  return embedded ? body : <Card>{body}</Card>;
}
