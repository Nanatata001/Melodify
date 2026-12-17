import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassButton, GlassCard } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';

import { HOME_COPY } from './strings';

export function HomeHero({ compact, onDemo }: {
  compact: boolean;
  onDemo: () => void;
}) {
  const { t } = useI18n();
  const [logoFailed, setLogoFailed] = useState(false);
  const steps = [t('step1'), t('step2'), t(HOME_COPY.step3)];

  return (
    <GlassCard elevated radius={22} padding={0}>
      <View style={[styles.hero, compact && styles.compact]}>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={styles.title}>{t('heroTitle')}</Text>
          <Text style={styles.subtitle}>{t('heroSub')}</Text>
          <View style={styles.steps}>
            {steps.map((step, i) => (
              <View key={step} style={styles.step}>
                <Text style={styles.stepNumber}>{i + 1}</Text>
                <Text style={styles.stepLabel}>{step}</Text>
              </View>
            ))}
          </View>
          <View style={styles.actions}>
            <GlassButton label={t('btnTryDemo')} size="sm"
              style={[styles.demoButton, compact && styles.touchTarget]}
              icon={<Icon name="play" size={14} color={T.text} />} onPress={onDemo} />
          </View>
        </View>
        {!compact && (
          <View aria-hidden style={styles.logoTile}>
            {logoFailed ? <Text style={styles.logoFallback}>M</Text> : (
              <Image source={require('../../../../assets/images/melody-logo.svg')} style={styles.logo}
                contentFit="contain" onError={() => setLogoFailed(true)} />
            )}
          </View>
        )}
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  hero: {
    paddingTop: 26, paddingBottom: 26, paddingLeft: 28, paddingRight: 28, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'space-between', gap: 24,
  },
  compact: { paddingTop: 18, paddingBottom: 18, paddingLeft: 16, paddingRight: 16 },
  copy: { flex: 1, minWidth: 0, maxWidth: 680 },
  title: { color: T.text, fontFamily: F.bold, fontSize: 24, lineHeight: 35, letterSpacing: -0.48 },
  subtitle: { color: T.text2, fontFamily: F.regular, fontSize: 14.5, lineHeight: 22, marginTop: 6 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16, marginBottom: 18 },
  step: {
    flexDirection: 'row', alignItems: 'center', maxWidth: '100%', gap: 7,
    paddingVertical: 5, paddingHorizontal: 12, borderRadius: 999,
    borderWidth: 1, borderColor: T.border, backgroundColor: 'rgba(255, 255, 255, 0.05)',
  },
  stepNumber: {
    minWidth: 18, paddingHorizontal: 3, borderRadius: 999, backgroundColor: T.accentSoft,
    color: T.accent, fontFamily: F.numBold, fontSize: 11, lineHeight: 18, textAlign: 'center',
  },
  stepLabel: { flexShrink: 1, color: T.text2, fontFamily: F.regular, fontSize: 12.5, lineHeight: 18 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  demoButton: { minHeight: 36, maxWidth: '100%', borderRadius: 10 },
  touchTarget: { minHeight: 44 },
  logoTile: {
    width: 96, height: 96, borderRadius: 24, borderWidth: 1, borderColor: T.borderStrong,
    backgroundColor: 'rgba(12, 14, 20, 0.65)', alignItems: 'center', justifyContent: 'center',
  },
  logo: { width: 92, height: 92 },
  logoFallback: { color: T.accent, fontFamily: F.bold, fontSize: 48 },
});
