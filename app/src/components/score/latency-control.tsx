/**
 * "ปรับให้ตรงเสียง": speaker/headphone delay for this device, 10 ms a step (SYNC-HP-PLAN Q3).
 * Positive = the highlight comes later. Used in the practice transport and the account tab.
 */
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLatencyMs } from '@/lib/latency';
import { setLatency, useStore } from '@/state/store';
import { S, TOUCH } from '@/theme/tokens';

export function LatencyControl({ compact }: { compact?: boolean }) {
  const ms = useLatencyMs();
  const custom = useStore((s) => s.latencyMs !== null);
  const value = `${ms > 0 ? '+' : ''}${ms} ms`;
  return (
    <View style={{ gap: S.xs }}>
      <Row gap={S.sm} wrap>
        {compact ? <T v="label" muted>ปรับให้ตรงเสียง</T> : null}
        <Row gap={S.xs}>
          <Button
            kind="soft"
            label="−10"
            accessibilityLabel="ไฮไลต์เร็วขึ้น 10 มิลลิวินาที"
            style={{ minHeight: TOUCH }}
            onPress={() => setLatency(ms - 10)}
          />
          <T
            v="num"
            style={{ minWidth: 64, textAlign: 'center', fontSize: 14 }}
            accessibilityLiveRegion="polite"
            accessibilityLabel={`ความหน่วง ${ms} มิลลิวินาที`}>
            {value}
          </T>
          <Button
            kind="soft"
            label="+10"
            accessibilityLabel="ไฮไลต์ช้าลง 10 มิลลิวินาที"
            style={{ minHeight: TOUCH }}
            onPress={() => setLatency(ms + 10)}
          />
        </Row>
        <Button
          kind="ghost"
          label="ค่าเดิม"
          disabled={!custom}
          accessibilityLabel="คืนค่าความหน่วงเริ่มต้น"
          style={{ minHeight: TOUCH }}
          onPress={() => setLatency(null)}
        />
      </Row>
      <T v="small" muted>ถ้าโน้ตสว่างก่อนได้ยินเสียง กด +10 ถ้าสว่างช้ากว่าเสียง กด −10 จำไว้เฉพาะเครื่องนี้</T>
    </View>
  );
}
