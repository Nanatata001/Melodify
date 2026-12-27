import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';

import { pressed } from '@/lib/pressed';
import { F } from '@/theme/tokens';
import { V13_DARK as T, V13_GOLD_AURA } from '@/theme/v13-tokens';

export function studioPointerX(event: GestureResponderEvent) {
  if (Platform.OS === 'web') {
    const target = event.currentTarget as unknown as HTMLElement;
    const { clientX } = event.nativeEvent as unknown as MouseEvent;
    if (Number.isFinite(clientX) && target?.getBoundingClientRect) {
      return clientX - target.getBoundingClientRect().left;
    }
  }
  return event.nativeEvent.locationX;
}

export const studioStyles = StyleSheet.create({
  panel: {
    backgroundColor: T.glass1, borderRadius: 20, borderWidth: 1, borderColor: T.border,
    borderTopColor: T.borderStrong,
  },
  group: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', flexShrink: 1, maxWidth: '100%', gap: 5 },
  label: { color: T.text2, fontFamily: F.regular, fontSize: 12 },
  mono: { color: T.text3, fontFamily: F.num, fontSize: 10 },
  input: {
    minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: T.border,
    borderRadius: 9, backgroundColor: T.bgDeep, color: T.text, fontFamily: F.regular,
  },
});

export function StudioButton({ label, onPress, icon, compact, active, gold, round, small, disabled, style, expanded }:{
  label: string; onPress: () => void; icon?: ReactNode; compact?: boolean; active?: boolean;
  gold?: boolean; round?: boolean; small?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
  expanded?: boolean;
}) {
  const height = compact ? 44 : small ? 24 : round ? 36 : 32;
  const color = gold ? T.accentInk : active ? T.accent : T.text;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label}
      aria-disabled={disabled} {...pressed(active)} aria-expanded={expanded}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, {
        minHeight: height, minWidth: small || compact ? height : round ? 44 : 32,
        borderRadius: round ? 999 : small ? 6 : 10,
        backgroundColor: gold ? T.accent : active ? T.accentSoft : 'rgba(255,255,255,0.05)',
        borderColor: gold ? T.accentHover : active ? T.accentBorder : T.border,
        opacity: disabled ? 0.48 : pressed ? 0.76 : 1,
        paddingHorizontal: small ? 0 : 9,
      }, gold && !disabled && V13_GOLD_AURA, style]}
    >
      <View pointerEvents="none" style={styles.buttonCopy}>
        <Text numberOfLines={1} style={[styles.buttonText, { color }]}>{icon ?? label}</Text>
      </View>
    </Pressable>
  );
}

export function StudioGroup({ children }: { children: ReactNode }) {
  return <View style={studioStyles.group}>{children}</View>;
}

const styles = StyleSheet.create({
  button: { borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  buttonCopy: { maxWidth: '100%', flexShrink: 1 },
  buttonText: { fontFamily: F.semibold, fontSize: 12 },
});
