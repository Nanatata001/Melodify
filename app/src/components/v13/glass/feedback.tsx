import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useReducedMotion } from '@/components/ui/motion';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { V13_DARK as G } from '@/theme/v13-tokens';
import { GlassButton } from './primitives';

/** Shimmering placeholder block; static when the device asks for reduced motion. */
export function GlassSkeleton({ width = '100%', height = 16, style }: {
  width?: number | `${number}%`;
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 800, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 800, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [reduced, v]);
  const opacity = reduced ? 0.6 : v.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.8] });
  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: 8, backgroundColor: G.glass3, opacity }, style]}
    />
  );
}

/** Plain-language failure card with an optional retry. */
export function GlassErrorCard({ message, onRetry, style }: {
  message: string;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useI18n();
  return (
    <View accessibilityRole="alert" style={[s.card, style]}>
      <Text style={s.icon} accessible={false}>⚠️</Text>
      <Text style={s.msg}>{message}</Text>
      {onRetry ? <GlassButton label={t('sharingRetry', 'ลองใหม่')} onPress={onRetry} accessibilityLabel={t('sharingRetry', 'ลองใหม่')} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { alignItems: 'center', gap: 10, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: G.danger, backgroundColor: G.dangerSoft },
  icon: { fontSize: 24 },
  msg: { color: G.text, fontFamily: F.regular, fontSize: 14, textAlign: 'center' },
});
