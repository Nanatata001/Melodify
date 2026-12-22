/**
 * "ปรับให้ตรงเสียง": speaker/headphone delay for this device, 10 ms a step (SYNC-HP-PLAN Q3).
 * Positive = the highlight comes later. Used in the account tab. The tap-along test measures it:
 * 8 clicks at 100 BPM, the user taps with each, the median offset of taps 3–8 is saved.
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useScoreAudition } from '@/components/v13/score/score-audition';
import { tapAlongOffsetMs, useLatencyMs } from '@/lib/latency';
import { useI18n } from '@/lib/v13/i18n';
import { getState, setLatency, useStore } from '@/state/store';
import { S, TOUCH } from '@/theme/tokens';

const CLICKS = 8;
const BEAT_MS = 600; // 100 BPM
const LEAD_IN_MS = 1000; // time to read the hint before the first click

type TapRun = { clicks: number[]; taps: number[]; timers: ReturnType<typeof setTimeout>[] };

export function LatencyControl({ compact }: { compact?: boolean }) {
  const { t } = useI18n();
  const ms = useLatencyMs();
  const custom = useStore((s) => s.latencyMs !== null);
  const value = `${ms > 0 ? '+' : ''}${ms} ms`;
  const { play } = useScoreAudition('piano');
  const run = useRef<TapRun>({ clicks: [], taps: [], timers: [] });
  const [tapping, setTapping] = useState(false);
  const [taps, setTaps] = useState(0);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => () => run.current.timers.forEach(clearTimeout), []);

  const startTapTest = () => {
    run.current.timers.forEach(clearTimeout);
    const current: TapRun = { clicks: [], taps: [], timers: [] };
    run.current = current;
    setTaps(0);
    setResult(null);
    setTapping(true);
    for (let i = 0; i < CLICKS; i++) {
      current.timers.push(setTimeout(() => {
        current.clicks[i] = performance.now();
        play([96], 0.05);
      }, LEAD_IN_MS + i * BEAT_MS));
    }
    current.timers.push(setTimeout(() => {
      setTapping(false);
      const offset = tapAlongOffsetMs(current.clicks, current.taps);
      if (offset === null) {
        setResult(t('syncTapFailed'));
        return;
      }
      setLatency(offset);
      setResult(t('syncTapDone', { ms: getState().latencyMs ?? offset }));
    }, LEAD_IN_MS + CLICKS * BEAT_MS));
  };

  const tap = () => {
    // Taps before the first click answer nothing.
    if (!run.current.clicks.length) return;
    run.current.taps.push(performance.now());
    setTaps(run.current.taps.length);
  };

  const cancelTapTest = () => {
    run.current.timers.forEach(clearTimeout);
    setTapping(false);
  };

  return (
    <View style={{ gap: S.sm }}>
      <Row gap={S.sm} style={{ alignItems: 'baseline' }}>
        <T v="small" muted>{t(compact ? 'syncTitle' : 'syncCurrent')}</T>
        <T v="numLg" accessibilityLiveRegion="polite" accessibilityLabel={t('syncDelay', { ms })}>{value}</T>
      </Row>
      <Row gap={S.sm} wrap>
        <Row gap={S.xs}>
          <Button
            kind="soft"
            label="−10"
            accessibilityLabel={t('syncEarly')}
            style={{ minHeight: TOUCH }}
            onPress={() => setLatency(ms - 10)}
          />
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
      {tapping ? (
        <Stack gap={S.sm}>
          <T v="small">{t('syncTapHint')}</T>
          <Button big block label={`${t('syncTapButton')} · ${taps}/${CLICKS}`} onPressIn={tap} style={{ minHeight: 120 }} />
          <Button kind="ghost" label={t('btnCancel')} onPress={cancelTapTest} />
        </Stack>
      ) : (
        <Button kind="soft" icon="headphones" label={t('syncTapStart')} onPress={startTapTest} />
      )}
      {result ? <T v="small" accessibilityLiveRegion="polite">{result}</T> : null}
    </View>
  );
}
