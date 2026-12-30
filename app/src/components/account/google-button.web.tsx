import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/v13/i18n';
import { ActivityIndicator, Switch, View } from 'react-native';

import { isInAppBrowser } from '@/lib/in-app-browser';
import { Button } from '@/components/ui/button';
import { Notice, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { signInWithGoogle } from '@/state/store';
import { R, S, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

type GoogleIdentity = {
  initialize(options: { client_id: string; callback: (result: { credential?: string }) => void }): void;
  renderButton(element: HTMLElement, options: {
    type: 'standard'; size: 'large'; locale: string; width: number;
    text: 'continue_with'; theme: 'outline' | 'filled_black'; shape?: 'pill' | 'rectangular'; logo_alignment: 'left' | 'center';
  }): void;
};

const clientId = process.env.EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID;
const scriptUrl = 'https://accounts.google.com/gsi/client';
let loading: Promise<GoogleIdentity> | undefined;
let initialized = false;
let receiveCredential: ((credential: string) => void) | undefined;

function identity(): GoogleIdentity | undefined {
  return (window as Window & { google?: { accounts: { id: GoogleIdentity } } }).google?.accounts.id;
}

function loadIdentity(errorMessage: string) {
  const existing = identity();
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error(errorMessage));
    };
    const timeout = setTimeout(fail, 15000);
    script.async = true;
    script.src = scriptUrl;
    script.onerror = fail;
    script.onload = () => {
      const api = identity();
      if (!api) return fail();
      clearTimeout(timeout);
      resolve(api);
    };
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export function GoogleButton() {
  const { lang, t } = useI18n();
  const locale = { th: 'th', en: 'en', zh: 'zh_CN', yue: 'zh_HK', nan: 'zh_TW', ja: 'ja' }[lang];
  const { C, isDark } = useTheme();
  const styles = useThemedStyles((colors) => ({
    gsiPill: { borderRadius: R.pill, overflow: 'hidden' },
    remember: { minHeight: TOUCH, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: S.md },
    rememberText: { flex: 1, minWidth: 0 },
    loading: { minHeight: TOUCH, paddingHorizontal: S.md, borderRadius: R.md, backgroundColor: colors.surface2 },
  }));
  const element = useRef<HTMLDivElement>(null);
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // On in local development only, so developers are not asked to sign in every day; users still choose.
  const [remember, setRemember] = useState(__DEV__);
  const rememberChoice = useRef(__DEV__);

  useEffect(() => {
    if (!clientId || !element.current) return;
    const host = element.current;
    const controller = new AbortController();
    let observer: ResizeObserver | undefined;
    let renderedWidth = 0;
    let validating = false;
    const receive = (credential: string) => {
      if (controller.signal.aborted || validating) return;
      validating = true;
      setError('');
      setBusy(true);
      signInWithGoogle(credential, rememberChoice.current, controller.signal).catch((e: unknown) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : t('accountCouldNotSignIn'));
      }).finally(() => {
        validating = false;
        if (!controller.signal.aborted) setBusy(false);
      });
    };
    loadIdentity(t('accountCouldNotLoadGoogleSign')).then((api) => {
      if (controller.signal.aborted) return;
      if (!initialized) {
        api.initialize({ client_id: clientId, callback: ({ credential }) => {
          if (credential) receiveCredential?.(credential);
        } });
        initialized = true;
      }
      receiveCredential = receive;
      const render = () => {
        const width = Math.min(480, Math.floor(host.getBoundingClientRect().width));
        if (width <= 0 || renderedWidth === width) return;
        renderedWidth = width;
        host.replaceChildren();
        api.renderButton(host, {
          type: 'standard', size: 'large', locale, width,
          text: 'continue_with', theme: isDark ? 'filled_black' : 'outline', shape: 'pill', logo_alignment: 'center',
        });
        setReady(true);
      };
      render();
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(render);
        observer.observe(host);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError(t('accountCouldNotLoadGoogleSignDetail'));
    });
    return () => {
      controller.abort();
      observer?.disconnect();
      if (receiveCredential === receive) receiveCredential = undefined;
      host.replaceChildren();
    };
  }, [retry, isDark, locale, t]);

  if (!clientId) return <T v="small" muted>{t('accountGoogleSignInIsNotDetail')}</T>;
  return <Stack gap={S.md}>
    <View style={ready ? styles.gsiPill : undefined}>
      <div
        ref={element}
        style={{
          width: '100%',
          minHeight: ready ? TOUCH : undefined,
          colorScheme: 'light',
          borderRadius: R.pill,
          overflow: 'hidden',
        }}
      />
      {!ready && !error ? <Row style={styles.loading}>
        <ActivityIndicator color={C.primary} />
        <T v="small" muted accessibilityLiveRegion="polite">{t('accountLoadingGoogleButton')}</T>
      </Row> : null}
    </View>
    {isInAppBrowser(navigator.userAgent) ? <Notice tone="warn">{t('signInInAppBrowser')}</Notice> : null}
    {busy ? <Row><ActivityIndicator color={C.primary} /><T v="small" accessibilityLiveRegion="polite">{t('accountVerifyingYourGoogleAccountThe')}</T></Row> : null}
    {error ? <Notice tone="err">{error}</Notice> : null}
    {!ready && error ? <Button label={t('accountTryLoadingAgain')} kind="soft" onPress={() => {
      setError('');
      setRetry((count) => count + 1);
    }} /> : null}
    <Row style={styles.remember} gap={S.md}>
      <View style={styles.rememberText}>
        <T v="smallBold">{t('accountStaySignedInForDays')}</T>
        <T v="small" muted>{t('accountOnlyOnAPersonalDevice')}</T>
      </View>
      <Switch accessibilityLabel={t('accountStaySignedInForDaysDetail')} value={remember} disabled={busy}
        trackColor={{ true: C.primaryInk, false: C.lineStrong }} thumbColor={C.surface}
        {...{ activeThumbColor: C.surface }}
        onValueChange={(value) => { rememberChoice.current = value; setRemember(value); }} />
    </Row>
  </Stack>;
}
