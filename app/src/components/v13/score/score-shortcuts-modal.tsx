import { StyleSheet, Text, View } from 'react-native';

import { GlassModal } from '@/components/v13/glass/primitives';
import { scoreStyles } from '@/components/v13/score/score-controls';
import { useI18n } from '@/lib/v13/i18n';
import { V13_DARK as T } from '@/theme/v13-tokens';

const GROUPS = [
  ['kbGroupAll', [['Space', 'kbPlay'], ['N', 'kbNextUnsure'], ['Esc', 'kbDeselect'], ['?', 'kbHelp'], ['Ctrl+Z / Ctrl+Shift+Z', 'kbUndoRedo']]],
  ['kbGroupPractice', [['← / →', 'kbPhraseStep'], ['L', 'phLoop']]],
  ['kbGroupSelected', [
    ['← / →', 'kbPrevNext'], ['↑ / ↓', 'kbSemitone'], ['1–6', 'kbString'], ['H / P / V', 'kbTag'],
    ['T', 'kbTremolo'], ['[ / ]', 'kbMove'], ['Enter', 'kbConfirm'], ['Delete', 'kbDelete'],
  ]],
  ['kbGroupNone', [['1–0 · A–L', 'kbAddNote'], ['Shift+Q–Y', 'kbAddChord']]],
] as const;

export function ScoreShortcutsModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useI18n();
  if (!visible) return null;
  return (
    <GlassModal visible title={t('kbTitle')} onClose={onClose}>
      <View style={styles.body}>
        {GROUPS.map(([group, items]) => (
          <View key={group} style={styles.group}>
            <Text accessibilityRole="header" style={scoreStyles.muted}>{t(group)}</Text>
            {items.map(([key, desc]) => (
              <View key={key} style={scoreStyles.row}>
                <Text style={[scoreStyles.mono, styles.key]}>{key}</Text>
                <Text style={[scoreStyles.muted, styles.desc]}>{t(desc)}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  group: { gap: 6 },
  key: { minWidth: 150, color: T.accent },
  desc: { flex: 1, color: T.text },
});
