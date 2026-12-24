import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { FadeIn, useReducedMotion } from '@/components/ui/motion';
import { GlassButton } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { patchV13Prefs, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';

import { HOME_COPY } from './strings';

// Elements the tour points at register here by id (the top bar lives outside Home's tree).
type Host = ComponentRef<typeof View>;
const targets = new Map<string, Host>();
export const tourTarget = (id: string) => (v: Host | null) => {
  if (v) targets.set(id, v);
  else targets.delete(id);
};

type Box = { x: number; y: number; width: number; height: number };
const BUBBLE_W = 300;
const PAD = 6;
const BUBBLE_BG = '#12151d'; // solid: glassModal is see-through and the hero logo showed behind the text

export function HomeTour() {
  const { t } = useI18n();
  const dismissed = useV13Store((st) => Boolean(st.prefs.coachDismissed));
  const { width, height } = useWindowDimensions();
  const [step, setStep] = useState(0);
  // Kept from the last step until the next target is measured, so the ring and bubble glide from there.
  const [box, setBox] = useState<Box | null>(null);
  const [bubbleH, setBubbleH] = useState(0);
  const reduced = useReducedMotion();
  const [at] = useState(() => ({
    x: new Animated.Value(0), y: new Animated.Value(0), w: new Animated.Value(0), h: new Animated.Value(0), ring: new Animated.Value(0),
    left: new Animated.Value(0), top: new Animated.Value(0), arrow: new Animated.Value(0),
  }));
  const placed = useRef(false);
  // Reopening from Settings starts over (the Home tab stays mounted). Not on close: the text would change while fading out.
  const [wasDismissed, setWasDismissed] = useState(dismissed);
  if (dismissed !== wasDismissed) {
    setWasDismissed(dismissed);
    if (!dismissed) setStep(0);
  }
  const steps: [string, string][] = [
    ['upload', t('step1')],
    ['studio', t('step2')],
    ['score', t(HOME_COPY.step3)],
    ['publish', t('tourPublish', 'ส่งออกเป็น PDF, MusicXML หรือไฟล์เสียง')],
    ['menu', t('tourReopen', 'เปิดบทแนะนำนี้อีกครั้งได้ที่เมนูนี้ › ตั้งค่า')],
  ];
  const [id, body] = steps[step];

  useEffect(() => {
    if (dismissed) return;
    // A frame later, so the target has laid out; no target (e.g. hidden on this width) = centred bubble.
    const raf = requestAnimationFrame(() => {
      const target = targets.get(id);
      if (!target) return setBox(null);
      target.measureInWindow((x, y, w, h) => setBox(w > 0 && h > 0 ? { x, y, width: w, height: h } : null));
    });
    return () => cancelAnimationFrame(raf);
  }, [id, dismissed, width, height]);

  const close = () => patchV13Prefs({ coachDismissed: true });
  const last = step === steps.length - 1;
  const bw = Math.min(BUBBLE_W, width - 24);
  const below = !box || box.y + box.height / 2 < height / 2;
  const left = box ? Math.max(12, Math.min(box.x + box.width / 2 - bw / 2, width - bw - 12)) : (width - bw) / 2;
  const top = !box ? height / 3 : below ? box.y + box.height + PAD + 12 : box.y - PAD - 12 - bubbleH;
  const arrow = box ? Math.max(14, Math.min(box.x + box.width / 2 - left - 8, bw - 30)) : 0;

  useEffect(() => {
    if (dismissed) {
      placed.current = false;
      return;
    }
    const goal = { left, top, arrow, ring: box ? 1 : 0, ...(box && { x: box.x - PAD, y: box.y - PAD, w: box.width + PAD * 2, h: box.height + PAD * 2 }) };
    const keys = Object.keys(goal) as (keyof typeof goal)[];
    // Nothing to glide from until the first target and the bubble are measured: the modal's own fade covers it.
    if (!placed.current) {
      keys.forEach((k) => at[k].setValue(goal[k]!));
      placed.current = box !== null && bubbleH > 0;
      return;
    }
    const glide = Animated.parallel(keys.map((k) => Animated.timing(at[k], {
      toValue: goal[k]!, duration: reduced ? 0 : 360, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: false,
    })));
    glide.start();
    return () => glide.stop();
  }, [at, box, left, top, arrow, bubbleH, dismissed, reduced]);

  return (
    <Modal visible={!dismissed} transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <View style={styles.backdrop} />
      <Animated.View pointerEvents="none" style={[styles.ring, { left: at.x, top: at.y, width: at.w, height: at.h, opacity: at.ring }]} />
      <Animated.View accessibilityViewIsModal role="dialog" aria-label={t('homeCoachTitle', 'เริ่มต้นใช้งาน')}
        onLayout={(e) => setBubbleH(e.nativeEvent.layout.height)}
        style={[styles.bubble, { width: bw, left: at.left, top: at.top }]}>
        {box && <Animated.View style={[styles.arrow, below ? styles.arrowUp : styles.arrowDown, { left: at.arrow }]} />}
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>{`${t('homeCoachTitle', 'เริ่มต้นใช้งาน')} · ${step + 1}/${steps.length}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('btnClose')} onPress={close} hitSlop={10} style={styles.x}>
            <Icon name="x" size={16} color={T.text2} />
          </Pressable>
        </View>
        <FadeIn key={id}><Text style={styles.body}>{body}</Text></FadeIn>
        <View style={styles.actions}>
          {step > 0 && <GlassButton label={t('tourBack', 'ย้อนกลับ')} size="sm" onPress={() => setStep(step - 1)} />}
          <GlassButton label={last ? t('homeCoachGotIt', 'เข้าใจแล้ว') : t('tourNext', 'ถัดไป')} size="sm"
            variant="primary" onPress={last ? close : () => setStep(step + 1)} />
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(7, 9, 13, 0.55)' },
  ring: { position: 'absolute', borderRadius: 12, borderWidth: 2, borderColor: T.accent, backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  bubble: {
    position: 'absolute', gap: 10, padding: 14, borderRadius: 14, borderWidth: 1,
    borderColor: T.accentBorder, backgroundColor: BUBBLE_BG,
  },
  arrow: { position: 'absolute', width: 16, height: 16, backgroundColor: BUBBLE_BG, borderColor: T.accentBorder, transform: [{ rotate: '45deg' }] },
  arrowUp: { top: -8, borderLeftWidth: 1, borderTopWidth: 1 },
  arrowDown: { bottom: -8, borderRightWidth: 1, borderBottomWidth: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: T.accent, fontFamily: F.bold, fontSize: 13.5 },
  x: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  body: { color: T.text, fontFamily: F.regular, fontSize: 13.5, lineHeight: 20 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
