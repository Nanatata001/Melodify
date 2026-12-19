import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { getV13State, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioProject } from '@/types/v13';

import { timecode } from './studio-math';
import { studioStyles, StudioButton } from './studio-ui';

export function CassetteDeck({ project, compact, onSwitch }: {
  project: StudioProject; compact: boolean; onSwitch: (delta: -1 | 1) => void;
}) {
  const { t } = useI18n();
  const projects = useV13Store((s) => s.projects);
  const sec = useV13Store((s) => s.transport.currentTimeSec);
  const playing = useV13Store((s) => s.transport.playing);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [spin] = useState(() => new Animated.Value(0));
  const [countdown, setCountdown] = useState(0);
  const holdTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const clearHoldTimer = useCallback(() => {
    if (holdTimer.current !== null) clearInterval(holdTimer.current);
    holdTimer.current = null;
  }, []);
  const cancelHold = useCallback(() => {
    clearHoldTimer();
    setCountdown(0);
  }, [clearHoldTimer]);
  const beginHold = () => {
    clearHoldTimer();
    const start = Date.now();
    holdTimer.current = setInterval(() => {
      setCountdown(Math.max(1, Math.ceil((1140 - (Date.now() - start)) / 320)));
    }, 180);
  };
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) =>
      getV13State().projects.length > 1 && Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderRelease: (_, g) => {
      if (Math.abs(g.dx) >= 36) onSwitch(g.dx < 0 ? -1 : 1);
    },
  }), [onSwitch]);

  useEffect(() => clearHoldTimer, [clearHoldTimer]);

  useEffect(() => {
    let awaitingInitialPreference = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      awaitingInitialPreference = false;
      setReduceMotion(enabled);
    });
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (awaitingInitialPreference) setReduceMotion(enabled);
    }).catch(() => {});
    return () => {
      awaitingInitialPreference = false;
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    if (!playing || reduceMotion) return;
    spin.setValue(0);
    const animation = Animated.loop(Animated.timing(spin, {
      toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [playing, reduceMotion, spin]);

  const rotation = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const reelStyle = [styles.reel, !reduceMotion && { transform: [{ rotate: rotation }] }];
  const index = projects.findIndex((p) => p.id === project.id);
  const canSwitch = projects.length > 1;

  return (
    <View style={[studioStyles.panel, styles.panel]}>
      <View style={styles.row}>
        <StudioButton label={t('cassettePrevSong')} icon="‹" compact={compact} disabled={!canSwitch} onPress={() => onSwitch(-1)} style={styles.arrow} />
        <View style={styles.stage} {...swipe.panHandlers}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('cassetteHoldHint')}
            disabled={!canSwitch} delayLongPress={1140} onPressIn={beginHold} onPressOut={cancelHold}
            onLongPress={() => { cancelHold(); onSwitch(1); }}
            accessibilityActions={[{ name: 'activate', label: t('cassetteNextSong') }]}
            onAccessibilityAction={() => onSwitch(1)} style={styles.shell}>
            {[styles.tl, styles.tr, styles.bl, styles.br].map((corner, i) => <View key={i} style={[styles.screw, corner]} />)}
            <View style={styles.plate}>
              <Text numberOfLines={1} style={styles.title}>{project.title}</Text>
              <Text style={styles.counter}>{index + 1} / {projects.length}</Text>
            </View>
            <View style={styles.window}>
              <View style={styles.tape} />
              <View style={styles.spool}><Animated.View style={reelStyle}><View style={styles.hub} /></Animated.View></View>
              <View style={styles.hud}>
                <Text style={styles.clock}>{timecode(sec)}</Text>
                <View style={styles.status}>
                  <View style={styles.vu}>{[4, 8, 6, 10].map((height) => <View key={height} style={[styles.bar, { height: playing ? height : 3 }]} />)}</View>
                  <Text style={styles.tag}>{t(playing ? 'cassettePlaying' : 'cassetteIdle')}</Text>
                </View>
              </View>
              <View style={styles.spool}><Animated.View style={reelStyle}><View style={styles.hub} /></Animated.View></View>
            </View>
            {countdown > 0 && <View pointerEvents="none" style={styles.countdown} accessibilityLiveRegion="polite">
              <Text style={styles.count}>{countdown}</Text>
              <Text style={styles.countLabel}>{t('cassetteHolding')}</Text>
            </View>}
          </Pressable>
        </View>
        <StudioButton label={t('cassetteNextSong')} icon="›" compact={compact} disabled={!canSwitch} onPress={() => onSwitch(1)} style={styles.arrow} />
      </View>
      <Text numberOfLines={1} style={styles.hint}>{t('cassetteDragTip')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flexGrow: 1, paddingVertical: 10, paddingHorizontal: 12, gap: 6, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  arrow: { height: 54, paddingHorizontal: 0 },
  stage: { flex: 1, minWidth: 0, paddingBottom: 5 },
  shell: {
    paddingHorizontal: 10, paddingVertical: 8, gap: 7, borderRadius: 12,
    borderWidth: 1, borderColor: T.borderStrong, borderTopColor: 'rgba(255,255,255,0.28)',
    backgroundColor: '#202531', boxShadow: '0 5px 0 #0c0e14, 0 6px 0 #353945, 0 12px 18px #0008',
    transform: [{ perspective: 900 }, { rotateX: '7deg' }],
  },
  screw: { position: 'absolute', width: 4, height: 4, borderRadius: 2, backgroundColor: '#606675' },
  tl: { top: 4, left: 4 }, tr: { top: 4, right: 4 }, bl: { bottom: 4, left: 4 }, br: { bottom: 4, right: 4 },
  plate: {
    paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: T.accentBorder,
    borderRadius: 7, backgroundColor: T.accentSoft, flexDirection: 'row', alignItems: 'center', gap: 5,
  },
  title: { flex: 1, color: T.text, fontFamily: F.bold, fontSize: 12 },
  counter: {
    color: T.accent, backgroundColor: T.bgDeep, fontFamily: F.numBold, fontSize: 10,
    paddingHorizontal: 6, borderWidth: 1, borderColor: T.accentBorder, borderRadius: 20,
  },
  window: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 54, paddingHorizontal: 10,
    borderWidth: 1, borderColor: T.border, backgroundColor: T.bgDeep, borderRadius: 8,
  },
  tape: { position: 'absolute', left: 25, right: 25, top: 24, height: 3, backgroundColor: T.accentBorder },
  hud: { alignItems: 'center', gap: 3 },
  clock: { color: T.text, fontFamily: F.numBold, fontSize: 13, backgroundColor: T.bgDeep },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: T.bgDeep },
  tag: { color: T.text3, fontFamily: F.regular, fontSize: 9, borderWidth: 1, borderColor: T.border, paddingHorizontal: 4 },
  vu: { height: 11, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { backgroundColor: T.accent, borderRadius: 2, width: 3 },
  spool: {
    width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: T.accentBorder,
    backgroundColor: '#221b12', justifyContent: 'center', alignItems: 'center',
  },
  reel: {
    width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderStyle: 'dashed',
    borderColor: T.accentHover, backgroundColor: T.bgDeep, justifyContent: 'center', alignItems: 'center',
  },
  hub: { width: 4, height: 4, borderRadius: 2, backgroundColor: T.accent },
  hint: { textAlign: 'center', fontFamily: F.regular, fontSize: 11, color: T.text3 },
  countdown: {
    ...StyleSheet.absoluteFill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 9, borderRadius: 12, borderColor: T.accentBorder, borderWidth: 1, backgroundColor: '#0a0c11ec',
  },
  count: {
    width: 34, height: 34, lineHeight: 32, textAlign: 'center', color: T.accent, fontFamily: F.numBold,
    borderWidth: 1, borderRadius: 17, borderColor: T.accent,
  },
  countLabel: { color: T.text2, fontFamily: F.semibold, fontSize: 11 },
});
