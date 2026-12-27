import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { GoogleButton } from '@/components/account/google-button';
import { LegalLinks } from '@/components/account/legal';
import { ProfileAvatar } from '@/components/account/profile-avatar';
import { SignInReadiness } from '@/components/account/sign-in-readiness';
import { Button, IconButton } from '@/components/ui/button';
import { Notice, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { MelodyLogo } from '@/components/v13/shell/melody-logo';
import { signIn, signOut, useStore } from '@/state/store';
import { F, R, S } from '@/theme/tokens';
import { GlassCard } from '@/components/v13/glass/primitives';
import { V13_DARK } from '@/theme/v13-tokens';
import { useThemedStyles } from '@/theme/use-theme';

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

  const styles = useThemedStyles((colors) => ({
    glass: { gap: S.md, backgroundColor: V13_DARK.glassModal, borderColor: V13_DARK.borderStrong },
    profile: { alignItems: 'center', gap: S.xs, paddingVertical: S.sm },
    login: { padding: S.xl, gap: S.xl, borderRadius: R.lg },
    title: { fontSize: 27, lineHeight: 38 },
  }));
  const { from, projectId } = useLocalSearchParams<{ from?: string; projectId?: string }>();
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [authError, setAuthError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const returnTarget = resolveReturnTarget(from, projectId);
  const goBack = () => {
    // After a reload the page behind this one is Home, not the page that asked for the sign-in.
    if (returnTarget) router.dismissTo(returnTarget);
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  // Signing in is a step on the way to something else: carry on there instead of stopping at the account card.
  const [cameSignedOut] = useState(!user);
  const carryOn = useEffectEvent(goBack);
  useEffect(() => { if (cameSignedOut && user) carryOn(); }, [cameSignedOut, user]);

  if (user && returnTarget) {
    const isNew = from === 'new' || from === '/new';
    return (
      <AuthFrame onBack={goBack}>
        <GlassCard elevated style={[styles.glass, styles.login]}>
          <T v="h1" accessibilityRole="header">{t('accountSignedIn')}</T>
          <Button label={isNew ? t('accountBackToTranscription') : t('accountReturnToPreviousScreen')} iconRight="right" onPress={goBack} />
        </GlassCard>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame onBack={goBack}>
        {authError ? <Notice tone="err">{t('accountCouldNotSignOutTry')}</Notice> : null}
        {user ? (
          <GlassCard elevated style={[styles.glass, styles.login]}>
            <T v="small" muted accessibilityRole="header">{t('accountManageAccount')}</T>
            <View style={styles.profile}>
              <ProfileAvatar user={user} size={88} />
              <T v="h2" center>{user.name}</T>
              <T v="small" muted center>{user.email}</T>
            </View>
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
              <T v="h1" accessibilityRole="header" style={styles.title}>{t('accountSignInToMelodify')}</T>
              <T v="small" muted>{serverBase
                ? t('accountUseYourGoogleAccountTo')
                : t('accountNoServerIsConfiguredOffline')}</T>
            </Stack>
            {serverBase ? (
              <Stack gap={S.md}>
                {Platform.OS === 'web' || Platform.OS === 'android' ? <GoogleButton key={serverBase} /> : null}
                <SignInReadiness />
                <T v="small" muted center>{t('signInLegal')}</T>
              </Stack>
            ) : (
              <Button label={t('accountEnterDemoModeOffline')} icon="user" block busy={signingIn} disabled={signingIn} onPress={async () => {
                setSigningIn(true);
                try { await signIn(); } finally { setSigningIn(false); }
              }} />
            )}
          </GlassCard>
        )}
    </AuthFrame>
  );
}

/**
 * A real sign-in page: on wide screens a brand panel beside a vertically centred form; on phones the brand
 * sits above the form. Replaces the old top bar + small card pinned to the top.
 */
function AuthFrame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  return (
    <View style={frame.root}>
      <ScrollView contentContainerStyle={[frame.scroll, wide && frame.row]} keyboardShouldPersistTaps="handled">
        {wide ? (
          <View style={frame.hero}>
            <View style={frame.heroCopy}>
              <MelodyLogo size={72} />
              <Text style={frame.brand}>Melodify</Text>
              <Text style={frame.heroTitle}>{t('heroTitle')}</Text>
              <Text style={frame.heroSub}>{t('heroSub')}</Text>
            </View>
          </View>
        ) : null}
        <View style={frame.side}>
          {!wide ? (
            <View style={frame.mini}>
              <MelodyLogo size={56} />
              <Text style={frame.brand}>Melodify</Text>
            </View>
          ) : null}
          <View style={frame.form}>{children}<LegalLinks /></View>
        </View>
      </ScrollView>
      <View style={frame.back}><IconButton icon="left" label={t('sectionBack')} onPress={onBack} /></View>
    </View>
  );
}

const GLOW = 'radial-gradient(ellipse at 30% 35%, rgba(212,168,87,0.22) 0%, rgba(212,168,87,0.06) 38%, transparent 70%)';
const frame = StyleSheet.create({
  root: { flex: 1, backgroundColor: V13_DARK.bg },
  scroll: { flexGrow: 1 },
  row: { flexDirection: 'row' },
  hero: {
    flex: 1.1, justifyContent: 'center', padding: 64, backgroundColor: V13_DARK.bgDeep,
    borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: V13_DARK.border,
    ...({ experimental_backgroundImage: GLOW, backgroundImage: GLOW } as object),
  },
  heroCopy: { maxWidth: 480, gap: S.md },
  brand: { color: V13_DARK.text, fontFamily: F.bold, fontSize: 34, letterSpacing: -0.5 },
  heroTitle: { color: V13_DARK.text, fontFamily: F.bold, fontSize: 22, lineHeight: 32 },
  heroSub: { color: V13_DARK.text2, fontFamily: F.regular, fontSize: 15, lineHeight: 24 },
  side: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: S.lg, paddingVertical: 72, gap: S.xl },
  mini: { alignItems: 'center', gap: S.sm },
  form: { width: '100%', maxWidth: 440, gap: S.lg },
  back: { position: 'absolute', top: S.md, left: S.md },
});
