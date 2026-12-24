import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import { useI18n } from '@/lib/v13/i18n';
import { TOUCH } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';

/** `label` is a translation key. */
export type SourceTab<K extends string> = { key: K; icon: IconName; label: string };

/** "Where does the audio come from" tabs, shared by the upload dialog and the Studio import dialog. */
export function SourceTabs<K extends string>({ tabs, label, value, onChange }: {
  tabs: SourceTab<K>[]; label: string; value: K; onChange: (key: K) => void;
}) {
  const { t } = useI18n();
  const { C } = useTheme();
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={styles.tabs}>
      {tabs.map((tab) => {
        const on = tab.key === value;
        return (
          <Pressable key={tab.key} accessibilityRole="tab" accessibilityLabel={t(tab.label)} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => onChange(tab.key)}
            style={[styles.tab, on && { backgroundColor: V13_DARK.glass3 }]}>
            <Icon name={tab.icon} size={16} color={on ? C.primaryInk : C.muted} />
            <T v="smallBold" color={on ? C.primaryInk : C.ink} center>{t(tab.label)}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 4, padding: 3, backgroundColor: V13_DARK.bgDeep, borderWidth: 1, borderColor: V13_DARK.border, borderRadius: V13_RADIUS.pill },
  tab: {
    flex: 1, minWidth: 0, minHeight: TOUCH, borderRadius: V13_RADIUS.pill,
    alignItems: 'center', justifyContent: 'center', gap: 3, padding: 4,
  },
});
