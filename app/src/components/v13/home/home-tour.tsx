import { type ComponentRef, useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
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

type Box = { id: string; x: number; y: number; width: number; height: number };
const BUBBLE_W = 300;
const PAD = 6;
const BUBBLE_BG = '#12151d'; // solid: glassModal is see-through and the hero logo showed behind the text

export function HomeTour() {
  const { t } = useI18n();
  const dismissed = useV13Store((st) => Boolean(st.prefs.coachDismissed));
  const { width, height } = useWindowDimensions();
  const [step, setStep] = useState(0);
  const [measured, setMeasured] = useState<Box | null>(null);
  const steps: [string, string][] = [
    ['upload', t('step1')],
    ['studio', t('step2')],
    ['score', t(HOME_COPY.step3)],
    ['publish', t('tourPublish', 'ส่งออกเป็น PDF, MusicXML หรือไฟล์เสียง')],
    ['menu', t('tourReopen', 'เปิดบทแนะนำนี้อีกครั้งได้ที่เมนูนี้ › ตั้งค่า')],
  ];
  const [id, body] = steps[step];
  const box = measured?.id === id ? measured : null;

  useEffect(() => {
    if (dismissed) return;
    // A frame later, so the target has laid out; no target (e.g. hidden on this width) = centred bubble.
    const raf = requestAnimationFrame(() => targets.get(id)?.measureInWindow((x, y, w, h) => {
      if (w > 0 && h > 0) setMeasured({ id, x, y, width: w, height: h });
    }));
    return () => cancelAnimationFrame(raf);
  }, [id, dismissed, width, height]);

  if (dismissed) return null;
  // Back to step 1, so reopening from Settings starts over (the Home tab stays mounted).
  const close = () => { setStep(0); patchV13Prefs({ coachDismissed: true }); };
  const last = step === steps.length - 1;
  const bw = Math.min(BUBBLE_W, width - 24);
  const below = !box || box.y + box.height / 2 < height / 2;
  const bubblePos = box
    ? {
      left: Math.max(12, Math.min(box.x + box.width / 2 - bw / 2, width - bw - 12)),
      ...(below ? { top: box.y + box.height + PAD + 12 } : { bottom: height - box.y + PAD + 12 }),
    }
    : { left: (width - bw) / 2, top: height / 3 };
  const arrowLeft = box ? Math.max(14, Math.min(box.x + box.width / 2 - bubblePos.left - 8, bw - 30)) : 0;

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <View style={styles.backdrop} />
      {box && (
        <View pointerEvents="none" style={[styles.ring, {
          left: box.x - PAD, top: box.y - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2,
        }]} />
      )}
      <View accessibilityViewIsModal role="dialog" aria-label={t('homeCoachTitle', 'เริ่มต้นใช้งาน')}
        style={[styles.bubble, { width: bw }, bubblePos]}>
        {box && <View style={[styles.arrow, below ? styles.arrowUp : styles.arrowDown, { left: arrowLeft }]} />}
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>{`${t('homeCoachTitle', 'เริ่มต้นใช้งาน')} · ${step + 1}/${steps.length}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('btnClose')} onPress={close} hitSlop={10} style={styles.x}>
            <Icon name="x" size={16} color={T.text2} />
          </Pressable>
        </View>
        <Text style={styles.body}>{body}</Text>
        <View style={styles.actions}>
          {step > 0 && <GlassButton label={t('tourBack', 'ย้อนกลับ')} size="sm" onPress={() => setStep(step - 1)} />}
          <GlassButton label={last ? t('homeCoachGotIt', 'เข้าใจแล้ว') : t('tourNext', 'ถัดไป')} size="sm"
            variant="primary" onPress={last ? close : () => setStep(step + 1)} />
        </View>
      </View>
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
