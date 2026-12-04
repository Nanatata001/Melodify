import { type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Rect, Stop } from 'react-native-svg';

import { showConfirm, type DialogTone } from '@/components/ui/dialog';
import { Icon, decorative } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { R, S } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import type { SectionState } from '@/state/store';

/** Confirm a destructive action using Melodify's unified modal dialog. */
export function confirmAction(title: string, message: string, confirmLabel: string, onConfirm: () => void, tone?: DialogTone) {
  showConfirm({ title, message, confirmLabel, tone, onConfirm });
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
  const { C } = useTheme();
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

export function Cover({
  colors,
  size = 56,
  width,
  height,
  initial,
}: {
  colors: [string, string];
  size?: number;
  width?: number;
  height?: number;
  initial?: string;
}) {
  const { C, isDark } = useTheme();
  const w = width ?? size;
  const h = height ?? size;
  const gid = `g${colors[0]}${colors[1]}`.replace(/[^a-zA-Z0-9]/g, '');
  const char = initial?.trim().charAt(0).toUpperCase();
  const stringYs = [0.32, 0.5, 0.68].map((r) => Math.round(h * r));
  return (
    <View
      style={{
        width: w,
        height: h,
        borderRadius: 14,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: isDark ? C.primarySoft : undefined,
        borderWidth: isDark ? 1 : 0,
        borderColor: isDark ? C.line : undefined,
      }}
      {...decorative}>
      <Svg width={w} height={h} style={{ position: 'absolute', top: 0, left: 0 }} {...decorative}>
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={colors[0]} />
            <Stop offset="1" stopColor={colors[1]} />
          </LinearGradient>
        </Defs>
        <Rect width={w} height={h} rx={14} fill={`url(#${gid})`} />
        {isDark ? <Rect width={w} height={h} rx={14} fill={C.bg} fillOpacity={0.34} /> : null}
        {stringYs.map((y, i) => (
          <Line key={i} x1={0} y1={y} x2={w} y2={y} stroke={C.onPrimary} strokeOpacity={isDark ? 0.16 : 0.22} strokeWidth={1} />
        ))}
      </Svg>
      {char ? (
        <T v={h >= 72 ? 'h1' : 'h3'} color={C.onPrimary} style={{ opacity: isDark ? 0.9 : 0.92 }}>
          {char}
        </T>
      ) : null}
    </View>
  );
}

/** Responsive multi-column grid that stretches items in each row to equal width and height. */
export function CardGrid<T>({
  items,
  cols,
  gap = S.md,
  keyExtractor,
  renderItem,
}: {
  items: T[];
  cols: number;
  gap?: number;
  keyExtractor: (item: T) => string;
  renderItem: (item: T) => ReactNode;
}) {
  if (cols <= 1) {
    return (
      <View style={{ gap }}>
        {items.map((item) => (
          <View key={keyExtractor(item)}>{renderItem(item)}</View>
        ))}
      </View>
    );
  }
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }
  return (
    <View style={{ gap }}>
      {rows.map((row, ri) => (
        <View key={ri} style={{ flexDirection: 'row', gap, alignItems: 'stretch' }}>
          {row.map((item) => (
            <View key={keyExtractor(item)} style={{ flex: 1, minWidth: 0 }}>
              {renderItem(item)}
            </View>
          ))}
          {row.length < cols
            ? Array.from({ length: cols - row.length }).map((_, si) => (
                <View key={`empty-${ri}-${si}`} style={{ flex: 1, minWidth: 0 }} />
              ))
            : null}
        </View>
      ))}
    </View>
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
