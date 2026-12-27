import { useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import * as SafeArea from 'react-native-safe-area-context';

import { useLayout } from '@/hooks/use-layout';
import { MAX_W_READ, MAX_W_WORK } from '@/theme/layout';
import { LIGHT_C, R, S, TOUCH, shadowsFor, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';
import { GlassCard, pressedState } from '@/components/v13/glass/primitives';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { Icon, type IconName } from './icon';
import { T } from './text';

const { SafeAreaView } = SafeArea;
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
const useSafeAreaInsetsSafe =
  typeof SafeArea.useSafeAreaInsets === 'function' ? SafeArea.useSafeAreaInsets : () => ZERO_INSETS;

export function useSafeInsets(): { top: number; right: number; bottom: number; left: number } {
  return useSafeAreaInsetsSafe();
}

export type WidthPreset = 'read' | 'list' | 'work' | 'full';

const PRESET_W: Record<WidthPreset, number | undefined> = {
  read: MAX_W_READ,
  list: 1200,
  work: MAX_W_WORK,
  full: undefined,
};

export function webFocusStyle(focused: boolean, focusColor: string = LIGHT_C.focus): ViewStyle | undefined {
  if (Platform.OS === 'web' && focused) {
    return { outlineWidth: 2, outlineColor: focusColor, outlineStyle: 'solid', outlineOffset: 2 } as ViewStyle;
  }
  return undefined;
}

/** Page wrapper: safe area, obsidian background, centred column on wide screens. */
export function Screen({
  children,
  dialog,
  scroll = true,
  edges = ['top'],
  footer,
  contentStyle,
  widthPreset,
  maxWidth,
  hasNav,
}: {
  children: ReactNode;
  dialog?: boolean;
  scroll?: boolean;
  edges?: SafeArea.Edge[];
  footer?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  widthPreset?: WidthPreset;
  maxWidth?: number;
  hasNav?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const { isExpanded, isMedium } = useLayout({ hasNav });
  const insets = useSafeInsets();
  const colMaxWidth = maxWidth ?? PRESET_W[widthPreset ?? 'read'];
  const padX = isExpanded ? S.xl : isMedium ? 20 : S.lg;
  const footerPadBottom = !edges.includes('bottom') ? insets.bottom : 0;
  const fit = dialog && Platform.OS === 'web';
  const inner = <View style={[styles.col, { maxWidth: colMaxWidth, paddingHorizontal: padX }, contentStyle]}>{children}</View>;
  return (
    <SafeAreaView edges={edges} style={[styles.screen, fit && { flex: undefined, flexShrink: 1 }]}>
      {scroll ? <ScrollView contentContainerStyle={fit ? undefined : styles.scroll} keyboardShouldPersistTaps="handled">{inner}</ScrollView> : inner}
      {footer ? (
        <View style={[styles.footer, footerPadBottom > 0 && { paddingBottom: footerPadBottom }]}>
          <View style={[styles.colFooter, { maxWidth: colMaxWidth }]}>{footer}</View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export function Card({ children, style, onPress, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed }) => [styles.card, pressed && { transform: [{ scale: 0.99 }], opacity: 0.95 }, webFocusStyle(focused, C.focus), style]}>
        {children}
      </Pressable>
    );
  }
  return <GlassCard style={[{ gap: S.md }, style]}>{children}</GlassCard>;
}

export function Row({ children, gap = S.sm, style, wrap }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>;
}

export function Stack({ children, gap = S.md, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ gap }, style]}>{children}</View>;
}

/** Selectable pill. Used for speed, instrument, lai and similar single-choice rows. */
export function Chip({ label, selected, onPress, icon, disabled }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName; disabled?: boolean }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      {...pressedState(!!selected)}
      onPress={onPress}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && { opacity: 0.8 }, disabled && { opacity: 0.45 }, webFocusStyle(focused, C.focus)]}>
      {icon ? <Icon name={icon} size={18} color={selected ? C.primaryInk : C.muted} /> : null}
      <T v="smallBold" color={selected ? C.primaryInk : C.ink}>{label}</T>
    </Pressable>
  );
}

/** Two-to-four option segmented control (e.g. ต้นฉบับ / เสียงโน้ต, ดู / ฝึก / แก้). */
export function Segmented<K extends string>({ options, value, onChange, label }: {
  options: { key: K; label: string; icon?: IconName }[]; value: K; onChange: (k: K) => void; label: string;
}) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { width: winW } = useLayout();
  const [containerW, setContainerW] = useState(0);
  const [rowW, setRowW] = useState(0);
  const [focusedKey, setFocusedKey] = useState<K | null>(null);
  const stacked = (winW > 0 && winW < 360 && options.length >= 3) || (containerW > 0 && rowW > containerW + 2);

  return (
    <View onLayout={(e) => setContainerW(e.nativeEvent.layout.width)}>
      <View
        accessibilityRole="tablist"
        accessibilityLabel={label}
        onLayout={!stacked ? (e) => setRowW(e.nativeEvent.layout.width) : undefined}
        style={[styles.seg, stacked && styles.segStacked]}>
        {options.map((o) => {
          const on = o.key === value;
          return (
            <Pressable
              key={o.key}
              accessibilityRole="tab"
              aria-selected={on}
              onPress={() => onChange(o.key)}
              onFocus={() => setFocusedKey(o.key)}
              onBlur={() => setFocusedKey((cur) => (cur === o.key ? null : cur))}
              style={[styles.segBtn, stacked && styles.segBtnStacked, on && styles.segOn, webFocusStyle(focusedKey === o.key, C.focus)]}>
              {o.icon ? <Icon name={o.icon} size={18} color={on ? C.primaryInk : C.muted} /> : null}
              <T v="smallBold" color={on ? C.primaryInk : C.muted} numberOfLines={2}>{o.label}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

type Tone = 'info' | 'warn' | 'ok' | 'err';
function toneFor(C: Colors, tone: Tone): { bg: string; fg: string; icon: IconName } {
  switch (tone) {
    case 'info': return { bg: C.primarySoft, fg: C.primaryInk, icon: 'info' };
    case 'warn': return { bg: C.amberSoft, fg: C.amberInk, icon: 'alert' };
    case 'ok': return { bg: C.mintSoft, fg: C.mintInk, icon: 'check' };
    case 'err': return { bg: C.roseSoft, fg: C.roseInk, icon: 'alert' };
  }
}

export function Notice({ tone = 'info', children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const t = toneFor(C, tone);
  return (
    <View style={[styles.notice, { backgroundColor: t.bg }]} accessibilityRole={tone === 'err' ? 'alert' : undefined}>
      <Icon name={icon ?? t.icon} size={20} color={t.fg} />
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <T v="small" color={t.fg}>{children}</T> : children}</View>
    </View>
  );
}

/** Small status pill, e.g. "เร็ว ๆ นี้", "ควรตรวจ", "หมดอายุ". */
export function Badge({ label, tone = 'info' }: { label: string; tone?: Tone }) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const t = toneFor(C, tone);
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      <T v="label" color={t.fg}>{label}</T>
    </View>
  );
}

export function Divider() {
  const { C } = useTheme();
  return <View style={{ height: 1, backgroundColor: C.line }} />;
}

const makeStyles = (C: Colors, isDark: boolean) => {
  const { shadow1 } = shadowsFor(isDark);
  return {
    screen: { flex: 1, backgroundColor: V13_DARK.bg },
    scroll: { paddingBottom: S.xxl * 2 },
    col: { width: '100%' as const, alignSelf: 'center' as const, paddingVertical: S.lg, gap: S.lg },
    footer: { borderTopWidth: 1, borderTopColor: V13_DARK.border, backgroundColor: V13_DARK.glassBar },
    colFooter: { width: '100%' as const, alignSelf: 'center' as const, padding: S.md, gap: S.sm },
    card: { backgroundColor: V13_DARK.glass1, borderRadius: V13_RADIUS.lg, padding: S.lg, gap: S.md, borderWidth: 1, borderColor: V13_DARK.border, ...shadow1 },
    chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: TOUCH, paddingHorizontal: S.lg, borderRadius: R.pill, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface },
    chipOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
    seg: { flexDirection: 'row' as const, padding: 4, gap: 2, backgroundColor: V13_DARK.bgDeep, borderWidth: 1, borderColor: V13_DARK.border, borderRadius: R.pill, alignSelf: 'flex-start' as const },
    segStacked: { flexDirection: 'column' as const, alignSelf: 'stretch' as const, borderRadius: R.lg },
    segBtn: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: TOUCH, paddingHorizontal: S.lg, borderRadius: R.pill },
    segBtnStacked: { alignSelf: 'stretch' as const, justifyContent: 'center' as const },
    segOn: { backgroundColor: V13_DARK.glass3 },
    notice: { flexDirection: 'row' as const, gap: S.sm, padding: S.md, borderRadius: R.md, alignItems: 'flex-start' as const },
    badge: { paddingHorizontal: 10, paddingVertical: 2, borderRadius: R.pill, alignSelf: 'flex-start' as const },
  };
};
