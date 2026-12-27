/**
 * Compact controls that replace rows of identical pills:
 * - `GlassSegmented`: one control for mutually exclusive options (speed, mode, hand position).
 * - `GlassIconButton`: icon-only action with an accessible label (toolbars, undo/redo).
 * - `GlassMoreMenu`: "···" button that tucks rare or destructive actions into a menu.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { isTouchDevice } from '@/theme/layout';
import { F } from '@/theme/tokens';
import { V13_DARK as G } from '@/theme/v13-tokens';

type Hover = { pressed: boolean; hovered?: boolean };

export function GlassSegmented<K extends string>({ options, value, onChange, label, style }: {
  options: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  /** Accessible name of the group. */
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[s.seg, style]}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} accessibilityRole="radio" aria-checked={on} accessibilityState={{ checked: on }} accessibilityLabel={o.label}
            onPress={() => onChange(o.key)} hitSlop={4} style={({ hovered }: Hover) => [s.segItem, on ? s.segOn : hovered && s.hover]}>
            <Text numberOfLines={1} style={[s.segText, on && s.segTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function GlassIconButton({ icon, label, onPress, disabled, active, tone, style }: {
  icon: ReactNode;
  /** Accessible name and web tooltip; never shown as text. */
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  active?: boolean;
  tone?: 'danger';
  style?: StyleProp<ViewStyle>;
}) {
  // Touch screens have no hover, so a long press shows the label for a moment.
  const [tip, setTip] = useState(false);
  useEffect(() => {
    if (!tip) return;
    const id = setTimeout(() => setTip(false), 1500);
    return () => clearTimeout(id);
  }, [tip]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected: active }}
      onLongPress={isTouchDevice() ? () => setTip(true) : undefined}
      // `title` gives a native tooltip on react-native-web; ignored on iOS/Android.
      {...({ title: label } as object)}
      disabled={disabled} onPress={onPress} hitSlop={4}
      style={({ hovered }: Hover) => [s.icon, active && s.segOn, hovered && !disabled && s.hover, tone === 'danger' && { borderColor: G.danger }, disabled && { opacity: 0.4 }, style]}>
      {icon}
      {tip && (
        <View pointerEvents="none" style={s.tipWrap}>
          <Text numberOfLines={1} style={s.tip}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function GlassMoreMenu({ label, items, style }: {
  /** Accessible name of the trigger, e.g. t('studioMoreTools'). */
  label: string;
  items: { label: string; onPress: () => void; danger?: boolean; disabled?: boolean }[];
  style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <GlassIconButton label={label} onPress={() => setOpen(true)} style={style}
        icon={<Text style={s.dots}>···</Text>} />
      <Modal accessibilityLabel={label} visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.scrim} onPress={() => setOpen(false)} accessibilityLabel={label}>
          <View role="menu" accessibilityLabel={label} style={s.menu}>
            {items.map((it) => (
              <Pressable key={it.label} accessibilityRole="menuitem" disabled={it.disabled}
                onPress={() => { setOpen(false); it.onPress(); }}
                style={({ hovered }: Hover) => [s.item, hovered && s.hover, it.disabled && { opacity: 0.4 }]}>
                <Text style={[s.itemText, it.danger && { color: G.danger }]}>{it.label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  tipWrap: { position: 'absolute', bottom: '100%', left: -60, right: -60, marginBottom: 6, alignItems: 'center' },
  tip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, overflow: 'hidden', backgroundColor: G.glassModal, borderWidth: StyleSheet.hairlineWidth, borderColor: G.borderStrong, color: G.text, fontFamily: F.semibold, fontSize: 12 },
  seg: { flexDirection: 'row', padding: 3, gap: 2, borderRadius: 12, backgroundColor: G.glass1, borderWidth: StyleSheet.hairlineWidth, borderColor: G.border, alignSelf: 'flex-start' },
  segItem: { minHeight: 36, paddingHorizontal: 12, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: G.accentSoft, borderColor: G.accentBorder, borderWidth: StyleSheet.hairlineWidth },
  segText: { color: G.text2, fontFamily: F.semibold, fontSize: 13 },
  segTextOn: { color: G.accent, fontFamily: F.bold },
  hover: { backgroundColor: G.glass2 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: G.glass1, borderWidth: StyleSheet.hairlineWidth, borderColor: G.border },
  dots: { color: G.text2, fontFamily: F.bold, fontSize: 16, lineHeight: 18 },
  scrim: { flex: 1, backgroundColor: 'rgba(4, 5, 9, 0.5)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  menu: { minWidth: 240, maxWidth: 360, padding: 6, borderRadius: 14, backgroundColor: G.glassModal, borderWidth: StyleSheet.hairlineWidth, borderColor: G.borderStrong },
  item: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 10 },
  itemText: { color: G.text, fontFamily: F.semibold, fontSize: 14 },
});
