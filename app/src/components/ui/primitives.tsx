import { type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { C, MAX_W, R, S, shadow1 } from '@/theme/tokens';
import { Icon, type IconName } from './icon';
import { T } from './text';

/** Page wrapper: safe area, purple-tinted background, centred column on wide screens. */
export function Screen({ children, scroll = true, edges = ['top'], footer, contentStyle }: {
  children: ReactNode; scroll?: boolean; edges?: Edge[]; footer?: ReactNode; contentStyle?: StyleProp<ViewStyle>;
}) {
  const inner = <View style={[styles.col, contentStyle]}>{children}</View>;
  return (
    <SafeAreaView edges={edges} style={styles.screen}>
      {scroll ? <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">{inner}</ScrollView> : inner}
      {footer ? <View style={styles.footer}><View style={styles.colFooter}>{footer}</View></View> : null}
    </SafeAreaView>
  );
}

export function Card({ children, style, onPress, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string }) {
  if (onPress) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
        style={({ pressed }) => [styles.card, pressed && { transform: [{ scale: 0.99 }], opacity: 0.95 }, style]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Row({ children, gap = S.sm, style, wrap }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>;
}

export function Stack({ children, gap = S.md, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ gap }, style]}>{children}</View>;
}

/** Selectable pill. Used for speed, instrument, lai and similar single-choice rows. */
export function Chip({ label, selected, onPress, icon, disabled }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected, disabled: !!disabled }} onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && { opacity: 0.8 }, disabled && { opacity: 0.45 }]}>
      {icon ? <Icon name={icon} size={18} color={selected ? C.primaryInk : C.muted} /> : null}
      <T v="smallBold" color={selected ? C.primaryInk : C.ink}>{label}</T>
    </Pressable>
  );
}

/** Two-to-four option segmented control (e.g. ต้นฉบับ / เสียงโน้ต, ดู / ฝึก / แก้). */
export function Segmented<K extends string>({ options, value, onChange, label }: {
  options: { key: K; label: string; icon?: IconName }[]; value: K; onChange: (k: K) => void; label: string;
}) {
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={styles.seg}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(o.key)}
            style={[styles.segBtn, on && styles.segOn]}>
            {o.icon ? <Icon name={o.icon} size={18} color={on ? C.primaryInk : C.muted} /> : null}
            <T v="smallBold" color={on ? C.primaryInk : C.muted}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

type Tone = 'info' | 'warn' | 'ok' | 'err';
const TONE: Record<Tone, { bg: string; fg: string; icon: IconName }> = {
  info: { bg: C.primarySoft, fg: C.primaryInk, icon: 'info' },
  warn: { bg: C.amberSoft, fg: C.amberInk, icon: 'alert' },
  ok: { bg: C.mintSoft, fg: C.mintInk, icon: 'check' },
  err: { bg: C.roseSoft, fg: C.roseInk, icon: 'alert' },
};

export function Notice({ tone = 'info', children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  const t = TONE[tone];
  return (
    <View style={[styles.notice, { backgroundColor: t.bg }]} accessibilityRole={tone === 'err' ? 'alert' : undefined}>
      <Icon name={icon ?? t.icon} size={20} color={t.fg} />
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <T v="small" color={t.fg}>{children}</T> : children}</View>
    </View>
  );
}

/** Small status pill, e.g. "เร็ว ๆ นี้", "ควรตรวจ", "หมดอายุ". */
export function Badge({ label, tone = 'info' }: { label: string; tone?: Tone }) {
  const t = TONE[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      <T v="label" color={t.fg}>{label}</T>
    </View>
  );
}

export function Divider() {
  return <View style={{ height: 1, backgroundColor: C.line }} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingBottom: S.xxl * 2 },
  col: { width: '100%', maxWidth: MAX_W, alignSelf: 'center', padding: S.lg, gap: S.lg },
  footer: { borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.surface },
  colFooter: { width: '100%', maxWidth: MAX_W, alignSelf: 'center', padding: S.md, gap: S.sm },
  card: { backgroundColor: C.surface, borderRadius: R.lg, padding: S.lg, gap: S.md, borderWidth: 1, borderColor: C.line, ...shadow1 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: S.lg, borderRadius: R.pill, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface },
  chipOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  seg: { flexDirection: 'row', padding: 4, gap: 2, backgroundColor: C.surface2, borderRadius: R.pill, alignSelf: 'flex-start' },
  segBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: S.lg, borderRadius: R.pill },
  segOn: { backgroundColor: C.surface, ...shadow1 },
  notice: { flexDirection: 'row', gap: S.sm, padding: S.md, borderRadius: R.md, alignItems: 'flex-start' },
  badge: { paddingHorizontal: 10, paddingVertical: 2, borderRadius: R.pill, alignSelf: 'flex-start' },
});
