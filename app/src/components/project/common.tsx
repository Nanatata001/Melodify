import { type ReactNode } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Icon, decorative } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { C, R, S } from '@/theme/tokens';
import type { SectionState } from '@/state/store';

/** Confirm a destructive action: Alert on native, window.confirm on web. */
export function confirmAction(title: string, message: string, confirmLabel: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'ยกเลิก', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}

/** Thai relative time, e.g. "เมื่อกี้", "3 ชั่วโมงก่อน", "2 วันก่อน". */
export function relTime(ts: number, now: number): string {
  const s = Math.max(0, (now - ts) / 1000);
  if (s < 60) return 'เมื่อกี้';
  if (s < 3600) return `${Math.floor(s / 60)} นาทีก่อน`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชั่วโมงก่อน`;
  const d = Math.floor(s / 86400);
  if (d === 1) return 'เมื่อวาน';
  if (d < 7) return `${d} วันก่อน`;
  if (d < 30) return `${Math.floor(d / 7)} สัปดาห์ก่อน`;
  if (d < 365) return `${Math.floor(d / 30)} เดือนก่อน`;
  return `${Math.floor(d / 365)} ปีก่อน`;
}

export function Coach({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, padding: S.md, borderRadius: R.lg, backgroundColor: C.primarySoft }}>
      <Mascot size={48} mood="happy" />
      <T v="small" style={{ flex: 1 }}>{children}</T>
      {onDismiss ? (
        <Pressable accessibilityRole="button" accessibilityLabel="ปิดคำแนะนำ" onPress={onDismiss}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="x" size={18} color={C.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function Cover({ colors, size = 56 }: { colors: [string, string]; size?: number }) {
  const gid = `g${colors[0]}${colors[1]}`.replace(/#/g, "");
  return (
    <Svg width={size} height={size} {...decorative}>
      <Defs>
        <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={colors[0]} />
          <Stop offset="1" stopColor={colors[1]} />
        </LinearGradient>
      </Defs>
      <Rect width={size} height={size} rx={14} fill={`url(#${gid})`} />
    </Svg>
  );
}

const STATE: Record<SectionState, { label: string; tone: 'ok' | 'info' | 'warn' | 'err' }> = {
  ok: { label: 'ถอดแล้ว', tone: 'ok' },
  edit: { label: 'แก้แล้ว', tone: 'info' },
  exp: { label: 'เสียงหมดอายุ', tone: 'warn' },
  none: { label: 'ยังไม่ถอด', tone: 'err' },
};

export function StateBadge({ state }: { state: SectionState }) {
  return <Badge label={STATE[state].label} tone={STATE[state].tone} />;
}

export function MetaRow({ children }: { children: ReactNode }) {
  return <Row gap={S.md} wrap>{children}</Row>;
}
