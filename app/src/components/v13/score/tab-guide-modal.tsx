/**
 * Melody Studio v1.3 — Universal TAB & Thai Notation Reading Guide Modal
 * Ported from web/src/v13/tab-guide.ts for both 3-string Phin and 6-string Guitar.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { GlassBadge, GlassCard, GlassModal, keyboardStop } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';

export interface TabGuideModalProps {
  visible: boolean;
  onClose: () => void;
  stringsCount?: number;
}

export function TabGuideModal({ visible, onClose, stringsCount = 3 }: TabGuideModalProps) {
  const { t } = useI18n();
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const isGuitar = stringsCount >= 6;

  return (
    <GlassModal
      visible={visible}
      onClose={onClose}
      title={t('tabGuideTitle')}
    >
      <ScrollView {...keyboardStop} style={styles.scroll} contentContainerStyle={styles.content}>
        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            {t('guideFrets')}
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            {t(isGuitar ? 'guideGuitarStrings' : 'guidePhinStrings')}
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            {t('guideFretNumber')}
          </Text>
        </GlassCard>

        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            {t('guideThai')}
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            {t('guideThaiBody')}
          </Text>
        </GlassCard>

        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            {t('guideTechnique')}
          </Text>
          <View style={styles.symbolGrid}>
            <GlassBadge label={`H = ${t('hammerOn')}`} tone="accent" />
            <GlassBadge label={`P = ${t('pullOff')}`} tone="accent" />
            <GlassBadge label={`~ = ${t('vibrato')}`} tone="neutral" />
            <GlassBadge label={`S / = ${t('slide')}`} tone="neutral" />
            <GlassBadge label={`> = ${t('accent')}`} tone="warn" />
            <GlassBadge label={`└ 6 ┘ = ${t('sextuplet')}`} tone="ok" />
            <GlassBadge label={t('tremolo')} tone="neutral" />
          </View>
        </GlassCard>

        <GlassCard padding="md" style={styles.section}>
          <Text style={[styles.heading, { color: T.accent }]}>
            {t('guideTuning')}
          </Text>
          <Text style={[styles.body, { color: T.text2 }]}>
            {`• ${t('phinYai')}: E4 – A3 – E3\n`}
            {`• ${t('phinNoi')}: D4 – G3 – D3\n`}
            {`• ${t('phinEm')}: E4 – B3 – E3\n`}
            {`• ${t('standardGuitar')}: E4 – B3 – G3 – D3 – A2 – E2`}
          </Text>
        </GlassCard>
      </ScrollView>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  scroll: {
    maxHeight: 420,
  },
  content: {
    gap: V13_SPACE.sm,
    paddingBottom: V13_SPACE.sm,
  },
  section: {
    gap: 6,
  },
  heading: {
    fontSize: 14,
    fontFamily: F.bold,
  },
  body: {
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  symbolGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
});
