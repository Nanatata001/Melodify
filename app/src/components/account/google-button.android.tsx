import { useState } from 'react';
import { useI18n } from '@/lib/v13/i18n';
import { Switch, View } from 'react-native';
import { GoogleOneTapSignIn, isSuccessResponse } from 'react-native-nitro-google-signin';

import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { signInWithNativeGoogle } from '@/state/store';
import { S } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';

const webClientId = process.env.EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID?.trim();

export function GoogleButton() {
  const { t } = useI18n();
  const { C } = useTheme();
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn() {
    if (!webClientId || busy) return;
    setBusy(true);
    setError('');
    try {
      GoogleOneTapSignIn.configure({ webClientId });
      await GoogleOneTapSignIn.checkPlayServices();
      const result = await GoogleOneTapSignIn.presentExplicitSignIn();
      if (isSuccessResponse(result)) {
        if (!result.data.idToken) throw new Error(t('accountGoogleDidNotReturnA'));
        await signInWithNativeGoogle(result.data.idToken, remember);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('accountCouldNotSignInTry'));
    } finally {
      setBusy(false);
    }
  }

  return <View style={{ gap: S.md }}>
    <Button label={t('accountContinueWithGoogle')} icon="user" block busy={busy} disabled={busy || !webClientId} onPress={() => { void signIn(); }} />
    {!webClientId ? <T v="small" muted>{t('accountGoogleSignInIsNot')}</T> : null}
    {error ? <T v="small" color={C.roseInk}>{error}</T> : null}
    <Row gap={S.md}>
      <View style={{ flex: 1 }}>
        <T v="small">{t('accountStaySignedInForDays')}</T>
        <T v="small" muted>{t('accountOnlyOnAPersonalDevice')}</T>
      </View>
      <Switch accessibilityLabel={t('accountStaySignedInForDaysDetail')} value={remember} disabled={busy} onValueChange={setRemember}
        trackColor={{ false: C.line, true: C.primary }} />
    </Row>
  </View>;
}
