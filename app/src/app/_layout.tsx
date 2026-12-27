import { IBMPlexSansThai_400Regular } from '@expo-google-fonts/ibm-plex-sans-thai/400Regular';
import { useI18n } from '@/lib/v13/i18n';
import { IBMPlexSansThai_600SemiBold } from '@expo-google-fonts/ibm-plex-sans-thai/600SemiBold';
import { IBMPlexSansThai_700Bold } from '@expo-google-fonts/ibm-plex-sans-thai/700Bold';
import { JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono/600SemiBold';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import { FontDisplay, useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router, useSegments, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { Platform, ScrollView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ReportProblem } from '@/components/account/legal';
import { Button } from '@/components/ui/button';
import { DialogHost, showAlert } from '@/components/ui/dialog';
import { Stack as VStack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { warmUpServer } from '@/lib/api';
import { listenForWebErrors, reportClientError } from '@/lib/v13/error-report';
import { migrateLegacyProjects } from '@/lib/v13/legacy-migration';
import { loadV13Workspace } from '@/lib/v13/storage';
import { claimAutoReload, isStaleBundleError } from '@/lib/v13/stale-bundle';
import { hydrateState, restoreSession } from '@/state/store';
import { S } from '@/theme/tokens';
import { GlassCard } from '@/components/v13/glass/primitives';
import { V13_DARK } from '@/theme/v13-tokens';
import { useTheme } from '@/theme/use-theme';

SplashScreen.preventAutoHideAsync();

/** The logo drawn by public/index.html while the app loads. */
function removeWebSplash() {
  if (Platform.OS === 'web' && typeof document !== 'undefined') document.getElementById('splash')?.remove();
}

export const unstable_settings = { anchor: '(tabs)' };

const uploadModalOptions = Platform.select({
  web: { presentation: 'transparentModal', animation: 'none' },
  default: { presentation: 'modal', animation: 'default' },
} as const);

// Keyboard users need a visible focus ring; RN-web strips the browser default.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const style = document.createElement('style');
  // One place for hover/press motion on every Pressable: hover colours ease in, presses dip. `scale` (not
  // `transform`) so it composes with any transform a component sets itself.
  const tap = ['button', 'tab', 'menuitem', 'radio', 'switch', 'checkbox', 'link'].map((r) => `[role="${r}"]`).join(',');
  const pressing = tap.split(',').map((sel) => `${sel}:not([aria-disabled="true"]):active`).join(',');
  style.textContent = [
    `:focus-visible{outline:2px solid ${V13_DARK.accent} !important;outline-offset:2px}`,
    // Thin, faint scrollbars that only brighten on hover: the default grey bar clashed with the dark glass.
    '*{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,0.12) transparent}',
    '*:hover{scrollbar-color:rgba(255,255,255,0.28) transparent}',
    '::-webkit-scrollbar{width:8px;height:8px}',
    '::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}',
    '::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.12);border-radius:8px;border:2px solid transparent;background-clip:padding-box}',
    '::-webkit-scrollbar-thumb:hover{background-color:rgba(255,255,255,0.28)}',
    '::-webkit-scrollbar-button{display:none}',
    `${tap}{transition:background-color 180ms ease,border-color 180ms ease,opacity 180ms ease,box-shadow 200ms ease,transform 220ms cubic-bezier(0.22,1.2,0.36,1),scale 160ms ease-out}`,
    `${pressing}{scale:0.97}`,
    `@media (prefers-reduced-motion: reduce){${tap}{transition:none !important;scale:none !important}}`,
  ].join('\n');
  document.head.appendChild(style);
}

const FONTS = { IBMPlexSansThai_400Regular, IBMPlexSansThai_600SemiBold, IBMPlexSansThai_700Bold, JetBrainsMono_600SemiBold, JetBrainsMono_700Bold };
// Web draws in the system font until each file arrives instead of holding back the whole page.
const WEB_FONTS = Object.fromEntries(Object.entries(FONTS).map(([name, uri]) => [name, { uri, display: FontDisplay.SWAP }]));

export default function RootLayout() {
  const route = `/${useSegments().join('/')}`;
  useEffect(() => listenForWebErrors(route), [route]);
  const { C, isDark, scheme } = useTheme();
  const uploadOptions = { ...uploadModalOptions, contentStyle: { backgroundColor: Platform.OS === 'web' ? C.scrim : C.bg } };
  const [restored, setRestored] = useState(false);
  const [loaded, error] = useFonts(Platform.OS === 'web' ? WEB_FONTS : FONTS);
  const ready = restored && (Platform.OS === 'web' || loaded || !!error);

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: isDark,
      colors: {
        ...base.colors,
        background: C.bg,
        card: C.surface,
        text: C.ink,
        border: C.line,
        primary: C.primary,
      },
    };
  }, [C, isDark]);

  const { t, lang } = useI18n();
  const reportRestoreFailure = useEffectEvent(() => {
    showAlert({ title: t('workspaceUnreadableTitle'), message: t('errOpenDetail'), tone: 'danger' });
  });

  useEffect(() => {
    warmUpServer();
    // Work kept on this device shows first; the server may be asleep, so signing back in happens behind it.
    hydrateState().finally(() => loadV13Workspace())
      .catch(() => reportRestoreFailure())
      .finally(() => setRestored(true))
      .then(restoreSession)
      .then(migrateLegacyProjects)
      .catch(() => reportRestoreFailure());
  }, []);

  useEffect(() => {
    if (!ready) return;
    SplashScreen.hideAsync();
    removeWebSplash();
  }, [ready]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      SystemUI.setBackgroundColorAsync(C.bg).catch(() => {});
    }
  }, [C.bg]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.lang = lang;
    document.documentElement.dataset.theme = scheme;
    document.documentElement.style.colorScheme = scheme;
    document.body.style.backgroundColor = C.bg;
    if (!document.getElementById('melodify-theme-transition')) {
      const style = document.createElement('style');
      style.id = 'melodify-theme-transition';
      style.textContent = [
        // React Native Web keeps the previous portal mounted but removes its dialog role.
        '[aria-modal="true"]:not([role]) { visibility: hidden; }',
        'html, body, #root, #root > div { transition: background-color 180ms ease, color 180ms ease, border-color 180ms ease; }',
        '@media (prefers-reduced-motion: reduce) { html, body, #root, #root > div { transition: none !important; } }',
      ].join('\n');
      document.head.appendChild(style);
    }
  }, [C.bg, lang, scheme]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider value={navTheme}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'slide_from_right' }}>
          <Stack.Screen name="sign-in" options={Platform.OS === 'web' ? uploadOptions : undefined} />
          <Stack.Screen name="new" options={uploadOptions} />
          <Stack.Screen name="processing" options={{ ...uploadOptions, gestureEnabled: false }} />
        </Stack>
        <DialogHost />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { t } = useI18n();
  const route = `/${useSegments().join('/')}`;
  const chunk = isStaleBundleError(error);

  useEffect(removeWebSplash, []);

  useEffect(() => {
    void reportClientError(error, route);
    return listenForWebErrors(route);
  }, [error, route]);

  useEffect(() => {
    if (!chunk || Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
      if (claimAutoReload(window.sessionStorage, Date.now())) window.location.reload();
    } catch {}
  }, [chunk]);

  return (
    <ScrollView role="alert" style={{ backgroundColor: V13_DARK.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: S.lg }}>
      <GlassCard elevated style={{ width: '100%', maxWidth: 420, backgroundColor: V13_DARK.glassModal }}>
        <VStack gap={S.md}>
          <T v="h3">{chunk ? t('rootChunkTitle') : t('rootErrorTitle')}</T>
          <T v="small" muted>
            {t(chunk ? 'rootChunkDetail' : 'rootErrorDetail')}
          </T>
          <VStack gap={S.sm}>
            <Button
              label={t('rootRetry')}
              icon="redo"
              onPress={() => {
                if (chunk && Platform.OS === 'web' && typeof window !== 'undefined') {
                  window.location.reload();
                  return;
                }
                void retry();
              }}
            />
            <Button label={t('processingBackToHome')} kind="ghost" icon="home" onPress={() => router.replace('/')} />
            <ReportProblem />
          </VStack>
        </VStack>
      </GlassCard>
    </ScrollView>
  );
}
