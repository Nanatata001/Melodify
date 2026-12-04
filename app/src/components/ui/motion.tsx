/**
 * Small, quiet motion for "working" states. Everything stops when `active` is false and is skipped
 * entirely when the device asks for reduced motion.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { R, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const native = Platform.OS !== 'web';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setReduced(v)).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** Repeat 0 → 1 → 0 forever while `on`; settles at 0 when off. */
function useLoop(on: boolean, ms: number, pingPong = true) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on) {
      v.stopAnimation();
      Animated.timing(v, { toValue: 0, duration: 200, useNativeDriver: native }).start();
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    const loop = pingPong
      ? Animated.loop(Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: ms / 2, easing: ease, useNativeDriver: native }),
        Animated.timing(v, { toValue: 0, duration: ms / 2, easing: ease, useNativeDriver: native }),
      ]))
      : Animated.loop(Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: native }));
    loop.start();
    return () => loop.stop();
  }, [on, ms, pingPong, v]);
  return v;
}

/** Gentle up-and-down float (6 px) — the mascot "listening". */
export function Bob({ active, children }: { active: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const v = useLoop(active && !reduced, 1600);
  return <Animated.View style={{ transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) }] }}>{children}</Animated.View>;
}

/** Soft ring that breathes around the current step's dot. */
export function Pulse({ active, size, color }: { active: boolean; size: number; color?: string }) {
  const { C } = useTheme();
  const reduced = useReducedMotion();
  const v = useLoop(active && !reduced, 1200, false);
  if (!active || reduced) return null;
  const ringColor = color ?? C.primary;
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, {
        borderRadius: size / 2, borderWidth: 2, borderColor: ringColor,
        opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }],
      }]}
    />
  );
}

/**
 * Progress bar whose fill eases to the new value and carries a light sheen sliding across it while
 * work continues, so a long step never looks frozen.
 */
export function ProgressBar({ pct, working, style }: { pct: number; working: boolean; style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const [w] = useState(() => new Animated.Value(pct));
  const [trackW, setTrackW] = useState(0);
  const sheen = useLoop(working && !reduced && trackW > 0, 1400, false);
  useEffect(() => {
    // width can't use the native driver
    Animated.timing(w, { toValue: pct, duration: reduced ? 0 : 400, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [pct, reduced, w]);
  const fillW = w.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] });
  return (
    <View style={[styles.track, style]} onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}>
      <Animated.View style={[styles.fill, { width: fillW }]} />
      {working && !reduced && trackW > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.sheen, { width: trackW * 0.25, transform: [{ translateX: sheen.interpolate({ inputRange: [0, 1], outputRange: [-trackW * 0.25, trackW] }) }] }]}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (C: Colors, isDark: boolean) => ({
  track: { alignSelf: 'stretch' as const, height: 10, borderRadius: R.pill, backgroundColor: C.surface2, overflow: 'hidden' as const },
  fill: { height: '100%' as const, borderRadius: R.pill, backgroundColor: C.primary },
  sheen: { position: 'absolute' as const, top: 0, bottom: 0, left: 0, borderRadius: R.pill, backgroundColor: isDark ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.45)' },
});
