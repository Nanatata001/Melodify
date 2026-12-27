import { createElement, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';

import { pressedState } from '@/components/v13/glass/primitives';
import { getV13State, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T, V13_GOLD_AURA } from '@/theme/v13-tokens';

export function useSeekKeys(end: number, step: number, seek: (time: number) => void): Record<string, unknown> {
  const seconds = useV13Store((s) => Math.floor(s.transport.currentTimeSec));
  if (Platform.OS !== 'web') return {};
  return {
    tabIndex: 0 as const, 'aria-valuemin': 0, 'aria-valuemax': end, 'aria-valuenow': Math.min(seconds, end),
    onKeyDown(e: KeyboardEvent) {
      const now = getV13State().transport.currentTimeSec;
      const times: Record<string, number> = { Home: 0, End: end, ArrowRight: now + step, ArrowUp: now + step, ArrowLeft: now - step, ArrowDown: now - step };
      if (typeof times[e.key] !== 'number') return;
      e.preventDefault();
      e.stopPropagation();
      seek(Math.max(0, Math.min(end, times[e.key])));
    },
  };
}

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
      accessibilityState={{ disabled, selected: active }} aria-expanded={expanded}
      {...pressedState(expanded === undefined ? active : undefined)}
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

/** `onLive` follows the drag; `onChange` gets the final value once, so a drag is one undo step. */
export function StudioSlider({ label, value: saved, min = 0, max = 1, step = 0.01, compact, onChange, onLive }: {
  label: string; value: number; min?: number; max?: number; step?: number; compact?: boolean;
  onChange: (value: number) => void; onLive?: (value: number) => void;
}) {
  const [width, setWidth] = useState(1);
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? saved;
  const move = (next: number) => {
    setDraft(next);
    onLive?.(next);
  };
  const commit = (next: number) => {
    if (next !== saved) onChange(next);
    setDraft(null);
  };

  if (Platform.OS === 'web') {
    return createElement('input', {
      type: 'range', min, max, step, 'aria-label': label, value,
      onChange: (e: ChangeEvent<HTMLInputElement>) => move(e.currentTarget.valueAsNumber),
      onPointerUp: (e: PointerEvent<HTMLInputElement>) => commit(e.currentTarget.valueAsNumber),
      onKeyUp: (e: KeyboardEvent<HTMLInputElement>) => commit(e.currentTarget.valueAsNumber),
      onBlur: () => { if (draft !== null) commit(draft); },
      style: {
        minWidth: 0, flex: compact ? undefined : 1, width: compact ? '100%' : undefined,
        height: compact ? 36 : 16, margin: 0, accentColor: T.accent, cursor: 'pointer',
      },
    });
  }
  const clamp = (next: number) => Math.max(min, Math.min(max, next));
  const share = (value - min) / (max - min);
  const fromEvent = (e: GestureResponderEvent) => {
    const raw = min + Math.max(0, Math.min(1, e.nativeEvent.locationX / width)) * (max - min);
    return Number((Math.round(raw / step) * step).toFixed(2));
  };
  return (
    <View accessible accessibilityRole="adjustable" accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(share * 100) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => onChange(clamp(value + (max - min) * (e.nativeEvent.actionName === 'increment' ? 0.05 : -0.05)))}
      onLayout={(e) => setWidth(Math.max(1, e.nativeEvent.layout.width))}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e) => move(fromEvent(e))}
      onResponderMove={(e) => move(fromEvent(e))}
      onResponderRelease={(e) => commit(fromEvent(e))}
      onResponderTerminate={() => { setDraft(null); onLive?.(saved); }}
      style={[styles.slider, compact && styles.compactSlider]}
    >
      <View pointerEvents="none" style={styles.sliderTrack}>
        <View style={[styles.sliderFill, { width: `${share * 100}%` }]} />
        <View style={[styles.thumb, { left: share * Math.max(0, width - 14) }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slider: { flex: 1, height: 24, justifyContent: 'center', paddingHorizontal: 2 },
  compactSlider: { flex: 0, height: 36 },
  sliderTrack: { height: 4, backgroundColor: '#555862', borderRadius: 3 },
  sliderFill: { height: 4, borderRadius: 3, backgroundColor: T.accent },
  thumb: { width: 14, height: 14, borderRadius: 7, top: -5, position: 'absolute', backgroundColor: T.accent },
  button: { borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  buttonCopy: { maxWidth: '100%', flexShrink: 1 },
  buttonText: { fontFamily: F.semibold, fontSize: 12 },
});
