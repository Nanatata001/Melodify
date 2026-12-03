import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { C, R, S, TOUCH } from '@/theme/tokens';
import { Icon, type IconName } from './icon';
import { webFocusStyle } from './primitives';
import { T } from './text';

type Kind = 'primary' | 'soft' | 'ghost' | 'danger';

const BG: Record<Kind, string> = { primary: C.primary, soft: C.primarySoft, ghost: 'transparent', danger: C.roseSoft };
const FG: Record<Kind, string> = { primary: C.onPrimary, soft: C.primaryInk, ghost: C.ink, danger: C.roseInk };

export type ButtonProps = Omit<PressableProps, 'style' | 'children'> & {
  label: string;
  kind?: Kind;
  icon?: IconName;
  iconRight?: IconName;
  big?: boolean;
  block?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, kind = 'primary', icon, iconRight, big, block, busy, disabled, style, onFocus, onBlur, ...rest }: ButtonProps) {
  const [focused, setFocused] = useState(false);
  const fg = FG[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: BG[kind], minHeight: big ? 56 : TOUCH, paddingHorizontal: big ? S.xl : S.lg },
        kind === 'ghost' && styles.ghost,
        block && { alignSelf: 'stretch' },
        pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] },
        disabled && { opacity: 0.45 },
        webFocusStyle(focused),
        style,
      ]}>
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={big ? 22 : 18} color={fg} /> : null}
      <T v={big ? 'bodyBold' : 'smallBold'} color={fg} style={styles.label}>{label}</T>
      {iconRight ? <Icon name={iconRight} size={big ? 22 : 18} color={fg} /> : null}
    </Pressable>
  );
}

/** Square icon-only button. `label` is the accessible name (required). */
export function IconButton({ icon, label, kind = 'ghost', size = TOUCH, onPress, disabled, color }: {
  icon: IconName; label: string; kind?: Kind; size?: number; onPress?: () => void; disabled?: boolean; color?: string;
}) {
  const [focused, setFocused] = useState(false);
  const pad = Math.max(4, Math.ceil((TOUCH - size) / 2));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      hitSlop={pad}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.icon,
        { width: size, height: size, backgroundColor: BG[kind] },
        pressed && { opacity: 0.7 },
        disabled && { opacity: 0.4 },
        webFocusStyle(focused),
      ]}>
      <View><Icon name={icon} color={color ?? FG[kind]} /></View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: S.sm, borderRadius: R.pill, paddingVertical: S.xs },
  label: { textAlign: 'center', flexShrink: 1 },
  ghost: { borderWidth: 1.5, borderColor: C.line },
  icon: { alignItems: 'center', justifyContent: 'center', borderRadius: R.pill },
});
