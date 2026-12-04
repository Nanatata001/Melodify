import { useState } from 'react';
import { ActivityIndicator, Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { R, S, TOUCH, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';
import { Icon, type IconName } from './icon';
import { webFocusStyle } from './primitives';
import { T } from './text';

type Kind = 'primary' | 'soft' | 'ghost' | 'danger';

function colorsForKind(C: Colors, kind: Kind): { bg: string; fg: string } {
  switch (kind) {
    case 'primary': return { bg: C.primary, fg: C.onPrimary };
    case 'soft': return { bg: C.primarySoft, fg: C.primaryInk };
    case 'ghost': return { bg: 'transparent', fg: C.ink };
    case 'danger': return { bg: C.roseSoft, fg: C.roseInk };
  }
}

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
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const { bg, fg } = colorsForKind(C, kind);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled || busy}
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
        { backgroundColor: bg, minHeight: big ? 56 : TOUCH, paddingHorizontal: big ? S.xl : S.lg },
        kind === 'ghost' && styles.ghost,
        block && { alignSelf: 'stretch' },
        pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] },
        disabled && { opacity: 0.45 },
        webFocusStyle(focused, C.focus),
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
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const { bg, fg } = colorsForKind(C, kind);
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
        { width: size, height: size, backgroundColor: bg },
        pressed && { opacity: 0.7 },
        disabled && { opacity: 0.4 },
        webFocusStyle(focused, C.focus),
      ]}>
      <View><Icon name={icon} color={color ?? fg} /></View>
    </Pressable>
  );
}

const makeStyles = (C: Colors) => ({
  base: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: S.sm, borderRadius: R.pill, paddingVertical: S.xs },
  label: { textAlign: 'center' as const, flexShrink: 1 },
  ghost: { borderWidth: 1.5, borderColor: C.line },
  icon: { alignItems: 'center' as const, justifyContent: 'center' as const, borderRadius: R.pill },
});
