import { createElement, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { GlassModal, pressedState } from '@/components/v13/glass/primitives';
import { F } from '@/theme/tokens';
import { V13_DARK as T, V13_GOLD_AURA, V13_RADIUS } from '@/theme/v13-tokens';

export const scoreStyles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, maxWidth: '100%' },
  card: { backgroundColor: T.glass1, borderColor: T.border, borderTopColor: T.specular, borderWidth: 1, borderRadius: V13_RADIUS.lg, padding: 16, gap: 10 },
  inset: { backgroundColor: 'rgba(10, 12, 18, 0.56)', borderColor: T.border, borderWidth: 1, borderRadius: V13_RADIUS.sm },
  title: { color: T.text, fontFamily: F.semibold, fontSize: 14 },
  muted: { color: T.text2, fontFamily: F.regular, fontSize: 13 },
  mono: { color: T.text, fontFamily: F.num, fontSize: 13 },
});

interface ScoreButtonProps {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  disabled?: boolean;
  selected?: boolean;
  /** this button opens and closes something */
  expanded?: boolean;
  tone?: 'plain' | 'gold' | 'goldSoft' | 'danger' | 'ghost';
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

export function ScoreButton({ label, onPress, accessibilityLabel, disabled, selected, expanded, tone = 'plain', style, children }: ScoreButtonProps) {
  const fg = tone === 'gold' ? T.accentInk : tone === 'goldSoft' ? T.accent : tone === 'danger' ? T.danger : T.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, selected }}
      {...pressedState(selected)}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        tone === 'gold' && styles.gold,
        tone === 'goldSoft' && styles.goldSoft,
        tone === 'danger' && styles.danger,
        tone === 'ghost' && styles.ghost,
        disabled && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {children ?? <Text style={[styles.label, { color: fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function ScoreSelect<TValue extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: TValue;
  options: readonly (readonly [TValue, string])[];
  onChange: (value: TValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find(([id]) => id === value);
  if (Platform.OS === 'web') {
    return createElement('select', {
      'aria-label': label,
      value: String(value),
      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
        const next = options.find(([id]) => String(id) === event.target.value);
        if (next) onChange(next[0]);
      },
      style: {
        minHeight: 44, maxWidth: '100%', color: T.text, colorScheme: 'dark',
        backgroundColor: '#0f1118', border: `1px solid ${T.border}`, borderRadius: 10,
        fontFamily: F.regular, fontSize: 13.5, padding: '0 12px',
      },
    }, options.map(([id, name]) => createElement('option', { key: id, value: String(id) }, name)));
  }
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${selected?.[1] ?? ''}`}
        accessibilityState={{ expanded: open }} onPress={() => setOpen(true)}
        style={[styles.button, scoreStyles.inset, styles.select]}>
        <Text style={styles.label}>{selected?.[1]}</Text>
        <Text style={styles.label}>⌄</Text>
      </Pressable>
      {open && (
        <GlassModal visible title={label} onClose={() => setOpen(false)}>
          <View style={{ gap: 6 }}>
            {options.map(([id, name]) => (
              <ScoreButton key={id} label={name} selected={id === value} tone={id === value ? 'goldSoft' : 'plain'}
                onPress={() => { onChange(id); setOpen(false); }} />
            ))}
          </View>
        </GlassModal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12,
    borderRadius: V13_RADIUS.sm, borderWidth: 1, borderColor: T.border, backgroundColor: 'rgba(255,255,255,0.06)',
  },
  gold: { backgroundColor: T.accent, borderColor: T.accentHover, ...V13_GOLD_AURA },
  goldSoft: { backgroundColor: T.accentSoft, borderColor: T.accentBorder },
  danger: { backgroundColor: T.dangerSoft, borderColor: T.danger },
  ghost: { backgroundColor: 'transparent', borderColor: 'transparent' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.72 },
  select: { flexDirection: 'row', gap: 10, justifyContent: 'space-between' },
  label: { color: T.text, fontFamily: F.semibold, fontSize: 13 },
});
