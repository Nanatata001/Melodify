/**
 * "ปรับให้ตรงเสียง": speaker/headphone delay for this device, 10 ms a step (SYNC-HP-PLAN Q3).
 * Positive = the highlight comes later. Used in the practice transport and the account tab.
 */
import { useI18n } from '@/lib/v13/i18n';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLatencyMs } from '@/lib/latency';
import { setLatency, useStore } from '@/state/store';
import { S, TOUCH } from '@/theme/tokens';

export function LatencyControl({ compact }: { compact?: boolean }) {
  const { t } = useI18n();
  const ms = useLatencyMs();
  const custom = useStore((s) => s.latencyMs !== null);
  const value = `${ms > 0 ? '+' : ''}${ms} ms`;
  return (
    <View style={{ gap: S.xs }}>
      <Row gap={S.sm} wrap>
        {compact ? <T v="label" muted>{t('syncTitle')}</T> : null}
        <Row gap={S.xs}>
          <Button
            kind="soft"
            label="−10"
            accessibilityLabel={t('syncEarly')}
            style={{ minHeight: TOUCH }}
            onPress={() => setLatency(ms - 10)}
          />
          <T
            v="num"
            style={{ minWidth: 64, textAlign: 'center', fontSize: 14 }}
            accessibilityLiveRegion="polite"
            accessibilityLabel={t('syncDelay', { ms })}>
            {value}
          </T>
          <Button
            kind="soft"
            label="+10"
            accessibilityLabel={t('syncLate')}
            style={{ minHeight: TOUCH }}
            onPress={() => setLatency(ms + 10)}
          />
        </Row>
        <Button
          kind="ghost"
          label={t('syncReset')}
          disabled={!custom}
          accessibilityLabel={t('syncDefault')}
          style={{ minHeight: TOUCH }}
          onPress={() => setLatency(null)}
        />
      </Row>
      <T v="small" muted>{t('syncHint')}</T>
    </View>
  );
}
