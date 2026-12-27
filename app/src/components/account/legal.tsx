import Constants from 'expo-constants';
import { Link } from 'expo-router';
import { Linking, Platform, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { keyboardStop } from '@/components/v13/glass/primitives';
import { CONTACT_EMAIL, DATA_CONTROLLER } from '@/lib/contact';
import { buildId } from '@/lib/v13/error-report';
import { useI18n } from '@/lib/v13/i18n';
import { S, TOUCH } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK } from '@/theme/v13-tokens';

const UPDATED = '2026-12-25';

/** A plain page of `<key>Title` / `<key>Body` sections that anyone can open without signing in. */
export function LegalPage({ title, sections }: { title: string; sections: readonly string[] }) {
  const { t } = useI18n();
  return (
    <View style={{ flex: 1, backgroundColor: V13_DARK.bg }}>
      <TopBar safeTop title={t(title)} />
      <Screen edges={['bottom']} contentStyle={{ paddingVertical: S.xl }}>
        <View {...keyboardStop} style={{ gap: S.xl }}>
          <T v="small" muted>{t('legalUpdated', { date: UPDATED })}</T>
          {sections.map((key) => (
            <Stack key={key} gap={S.xs}>
              <T v="h3" accessibilityRole="header">{t(`${key}Title`)}</T>
              <T>{t(`${key}Body`)}</T>
            </Stack>
          ))}
          {CONTACT_EMAIL ? (
            <Stack gap={S.sm}>
              <T v="h3" accessibilityRole="header">{t('legalContactTitle')}</T>
              {DATA_CONTROLLER ? <T>{t('legalController', { name: DATA_CONTROLLER })}</T> : null}
              <T selectable>{CONTACT_EMAIL}</T>
              <ReportProblem />
            </Stack>
          ) : null}
        </View>
      </Screen>
    </View>
  );
}

/** Links to the terms and the privacy policy. */
export function LegalLinks() {
  const { t } = useI18n();
  const { C } = useTheme();
  return (
    <Row wrap gap={S.lg} style={{ justifyContent: 'center' }}>
      {([['/terms', 'termsTitle'], ['/privacy', 'accountPrivacyPolicy']] as const).map(([href, label]) => (
        <Link key={href} href={href} style={{ minHeight: TOUCH, paddingVertical: S.sm }}>
          <T v="smallBold" color={C.primaryInk}>{t(label)}</T>
        </Link>
      ))}
    </Row>
  );
}

/** Starts an email that already says which version and browser had the problem. */
export function ReportProblem() {
  const { t } = useI18n();
  if (!CONTACT_EMAIL) return null;
  const device = Platform.OS === 'web' ? navigator.userAgent : `${Platform.OS} ${Platform.Version}`;
  const body = `\n\n---\nMelodify ${Constants.expoConfig?.version ?? ''} ${buildId()} · ${device}`;
  return (
    <Button label={t('reportProblem')} kind="soft" icon="alert"
      onPress={() => void Linking.openURL(`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Melodify')}&body=${encodeURIComponent(body)}`)} />
  );
}
