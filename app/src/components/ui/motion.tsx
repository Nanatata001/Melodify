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

/** Drop-in for a `View` that fades and settles into place when it mounts (expanding panels). */
export function FadeIn({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: reduced ? 0 : 200, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [reduced, v]);
  return (
    <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-4, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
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

/** Playful rhythmic bounce + tilt (950 ms) — the mascot actively "listening & grooving". */
export function Bob({ active, children }: { active: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active || reduced) {
      v.stopAnimation();
      Animated.timing(v, { toValue: 0, duration: 180, useNativeDriver: native }).start();
      return;
    }
    const ease = Easing.inOut(Easing.sin);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 240, easing: ease, useNativeDriver: native }),
        Animated.timing(v, { toValue: 0, duration: 235, easing: ease, useNativeDriver: native }),
        Animated.timing(v, { toValue: -1, duration: 240, easing: ease, useNativeDriver: native }),
        Animated.timing(v, { toValue: 0, duration: 235, easing: ease, useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, reduced, v]);

  return (
    <Animated.View
      style={{
        transform: [
          { translateY: v.interpolate({ inputRange: [-1, 0, 1], outputRange: [-9, 0, -9] }) },
          { rotate: v.interpolate({ inputRange: [-1, 0, 1], outputRange: ['-5deg', '0deg', '5deg'] }) },
          { scale: v.interpolate({ inputRange: [-1, 0, 1], outputRange: [1.05, 1, 1.05] }) },
        ],
      }}>
      {children}
    </Animated.View>
  );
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
  const sheen = useLoop(working && !reduced && trackW > 0, 820, false);
  useEffect(() => {
    // width can't use the native driver
    Animated.timing(w, { toValue: pct, duration: reduced ? 0 : 350, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [pct, reduced, w]);
  const fillW = w.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] });
  return (
    <View style={[styles.track, style]} onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}>
      <Animated.View style={[styles.fill, { width: fillW }]} />
      {working && !reduced && trackW > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.sheen, { width: trackW * 0.35, transform: [{ translateX: sheen.interpolate({ inputRange: [0, 1], outputRange: [-trackW * 0.35, trackW] }) }] }]}
        />
      ) : null}
    </View>
  );
}

/** Fast-flowing skeleton shimmer bar indicating active background work. */
export function ShimmerBar({ active = true, height = 10, style }: { active?: boolean; height?: number; style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const [barW, setBarW] = useState(0);
  const sweep = useLoop(active && !reduced && barW > 0, 760, false);
  return (
    <View style={[styles.skelTrack, { height }, style]} onLayout={(e) => setBarW(e.nativeEvent.layout.width)}>
      {active && !reduced && barW > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.skelBeam, {
            width: Math.max(28, barW * 0.42),
            transform: [{ translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-Math.max(28, barW * 0.42), barW] }) }],
          }]}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (C: Colors, isDark: boolean) => ({
  track: { alignSelf: 'stretch' as const, height: 10, borderRadius: R.pill, backgroundColor: C.surface2, overflow: 'hidden' as const },
  fill: { height: '100%' as const, borderRadius: R.pill, backgroundColor: C.primary },
  sheen: { position: 'absolute' as const, top: 0, bottom: 0, left: 0, borderRadius: R.pill, backgroundColor: isDark ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.55)' },
  skelTrack: { alignSelf: 'stretch' as const, borderRadius: R.pill, backgroundColor: C.surface2, overflow: 'hidden' as const },
  skelBeam: { position: 'absolute' as const, top: 0, bottom: 0, left: 0, borderRadius: R.pill, backgroundColor: isDark ? 'rgba(116,103,255,0.42)' : 'rgba(91,76,240,0.22)' },
});
