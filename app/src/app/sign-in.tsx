import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { GoogleButton } from '@/components/account/google-button';
import { ProfileAvatar } from '@/components/account/profile-avatar';
import { SignInReadiness } from '@/components/account/sign-in-readiness';
import { Button } from '@/components/ui/button';
import { decorative, Icon } from '@/components/ui/icon';
import { Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { RouteDialog } from '@/components/ui/route-dialog';
import { TopBar } from '@/components/ui/top-bar';
import { signIn, signOut, useStore } from '@/state/store';
import { R, S } from '@/theme/tokens';
import { GlassCard } from '@/components/v13/glass/primitives';
import { V13_DARK } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function resolveReturnTarget(from?: string, projectId?: string): Href | null {
  if (!from) return null;
  if (from === 'new' || from === '/new') {
    return projectId ? { pathname: '/new', params: { projectId } } : '/new';
  }
  if (from.startsWith('/') && !from.startsWith('//')) {
    return from as Href;
  }
  return null;
}

export default function SignIn() {
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles((colors) => ({
    glass: { gap: S.md, backgroundColor: V13_DARK.glassModal, borderColor: V13_DARK.borderStrong },
    page: { paddingTop: S.xl, gap: S.lg },
    login: { padding: S.xl, gap: S.xl, borderRadius: R.lg },
    title: { fontSize: 27, lineHeight: 38 },
    appIcon: { width: 38, height: 38, borderRadius: R.sm, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: S.xs },
  }));
  const { from, projectId } = useLocalSearchParams<{ from?: string; projectId?: string }>();
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [authError, setAuthError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const returnTarget = resolveReturnTarget(from, projectId);
  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (returnTarget) {
      router.replace(returnTarget);
      return;
    }
    router.replace('/');
  };

  if (user && returnTarget) {
    const isNew = from === 'new' || from === '/new';
    return (
      <RouteDialog title={user ? t('accountManageAccount') : t('btnLogin')} maxWidth={540} onClose={goBack}>
        <TopBar safeTop title={t('accountManageAccount')} maxWidth={540} onBack={goBack} />
        <Screen dialog edges={[]} maxWidth={540} contentStyle={styles.page}>
          <GlassCard elevated style={styles.glass}>
            <T v="h1" accessibilityRole="header">{t('accountSignedIn')}</T>
            <Button label={isNew ? t('accountBackToTranscription') : t('accountReturnToPreviousScreen')} iconRight="right" onPress={goBack} />
          </GlassCard>
        </Screen>
      </RouteDialog>
    );
  }

  return (
    <RouteDialog title={user ? t('accountManageAccount') : t('btnLogin')} maxWidth={540} onClose={goBack}>
      <TopBar safeTop title={user ? t('accountManageAccount') : t('btnLogin')} maxWidth={440} onBack={goBack} />
      <Screen dialog edges={[]} maxWidth={440} contentStyle={styles.page}>
        {authError ? <Notice tone="err">{t('accountCouldNotSignOutTry')}</Notice> : null}
        {user ? (
          <GlassCard elevated style={styles.glass}>
            <Row gap={S.md}>
              <ProfileAvatar user={user} size={56} />
              <View style={{ flex: 1 }}>
                <T v="h3">{user.name}</T>
                <T v="small" muted>{user.email}</T>
              </View>
            </Row>
            <Button label={t('authLogoutBtn')} kind="ghost" busy={signingOut} disabled={signingOut} onPress={async () => {
              setSigningOut(true);
              setAuthError(false);
              try { await signOut(); } catch { setAuthError(true); } finally { setSigningOut(false); }
            }} />
            <T v="small" muted>{t('accountSigningOutKeepsYourWork')}</T>
          </GlassCard>
        ) : (
          <GlassCard elevated style={[styles.glass, styles.login]}>
            <Stack gap={S.sm}>
              <View style={styles.appIcon} {...decorative}><Icon name="music" color={C.primaryInk} size={21} /></View>
              <T v="h1" accessibilityRole="header" style={styles.title}>{t('accountSignInToMelodify')}</T>
              <T v="small" muted>{serverBase
                ? t('accountUseYourGoogleAccountTo')
                : t('accountNoServerIsConfiguredOffline')}</T>
            </Stack>
            {serverBase ? (
              <Stack gap={S.md}>
                {Platform.OS === 'web' || Platform.OS === 'android' ? <GoogleButton key={serverBase} /> : null}
                <SignInReadiness />
              </Stack>
            ) : (
              <Button label={t('accountEnterDemoModeOffline')} icon="user" block busy={signingIn} disabled={signingIn} onPress={async () => {
                setSigningIn(true);
                try { await signIn(); } finally { setSigningIn(false); }
              }} />
            )}
          </GlassCard>
        )}
      </Screen>
    </RouteDialog>
  );
}
