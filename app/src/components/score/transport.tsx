/**
 * Transport (sticky at the bottom of the score workspace): play/pause, clock, timeline with loop,
 * listening source, and in ฝึก mode the speed chips and loop controls.
 */
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Chip, Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { fmtTime, SPEEDS, speedLabel } from '@/lib/music';
import { useHead, type HeadStore, type Loop } from '@/lib/player';
import { C, S, TOUCH } from '@/theme/tokens';
import { LatencyControl } from './latency-control';
import { Timeline } from './timeline';

export type Listen = 'orig' | 'notes';

type Props = {
  head: HeadStore;
  playing: boolean;
  loading: boolean;
  onToggle: () => void;
  onSeek: (beat: number) => void;
  bpm: number;
  /** real length of the section, ms (time map) */
  durationMs: number;
  bars: number;
  totalBeats: number;
  practice: boolean;
  /** original audio can be played at all */
  hasOrig: boolean;
  origHint: string;
  listen: Listen;
  onListen: (l: Listen) => void;
  speed: number;
  onSpeed: (v: number) => void;
  loop: Loop;
  loopCount: number;
  onLoopToggle: () => void;
  onLoopChange: (a: number, b: number) => void;
  onRange: (dir: -1 | 1) => void;
  onOpenPractice: () => void;
  onNextSection?: () => void;
  saved: boolean;
};

export function Transport(p: Props) {
  const { loop, practice } = p;
  const [fine, setFine] = useState(false);
  const barA = Math.floor(loop.a / 4) + 1;
  const barB = Math.max(barA, Math.ceil(loop.b / 4));
  const bars = barA === barB ? `${barA}` : `${barA}–${barB}`;
  // One tap toggles what the play button plays. The hint keeps the longer explanation for screen readers.
  const listenChip = p.hasOrig ? (
    <Chip icon={p.listen === 'orig' ? 'headphones' : 'music'} label={p.listen === 'orig' ? 'ต้นฉบับ' : 'เสียงโน้ต'} selected
      onPress={() => p.onListen(p.listen === 'orig' ? 'notes' : 'orig')} />
  ) : (
    <Chip icon="music" label="เสียงโน้ต" disabled />
  );
  return (
    <View style={styles.wrap} accessibilityLabel="เล่นเสียง">
      <Row gap={S.md}>
        <Pressable accessibilityRole="button" accessibilityLabel={p.playing ? 'หยุด' : 'เล่น'} onPress={p.onToggle}
          style={({ pressed }) => [styles.play, pressed && { transform: [{ scale: 0.95 }] }]}>
          {p.loading && p.playing ? <ActivityIndicator color={C.onPrimary} /> : <Icon name={p.playing ? 'pause' : 'play'} size={26} color={C.onPrimary} strokeWidth={2.2} />}
        </Pressable>
        <Clock head={p.head} durationMs={p.durationMs} />
        <Timeline totalBeats={p.totalBeats} bars={p.bars} head={p.head} loop={loop} showHandles={practice || loop.on}
          onSeek={p.onSeek} onLoopChange={p.onLoopChange} />
      </Row>

      {practice ? (
        <>
          <View style={styles.speedControls} accessibilityLabel="ความเร็วและเสียงที่ใช้ฝึก">
            {listenChip}
            {SPEEDS.map((v) => <Chip key={v} label={speedLabel(v)} selected={p.speed === v} onPress={() => p.onSpeed(v)} />)}
          </View>
          <View style={styles.practiceActions} accessibilityLabel="การควบคุมช่วงฝึก">
            <Chip icon="repeat" label={loop.on ? `วน ห้อง ${bars} · รอบที่ ${p.loopCount + 1}` : `วน ห้อง ${bars}`} selected={loop.on} onPress={p.onLoopToggle} />
            <Button kind="soft" label="ช่วงก่อนหน้า" icon="left" disabled={loop.a <= 0} onPress={() => p.onRange(-1)} />
            <Button label="ช่วงถัดไป" iconRight="right" onPress={() => p.onRange(1)} />
            <Chip icon="scissors" label="ปรับช่วงวน" selected={fine} onPress={() => setFine((x) => !x)} />
            {p.onNextSection ? <Button label="ท่อนถัดไป" iconRight="right" onPress={p.onNextSection} /> : null}
          </View>
          {fine ? (
          <Row gap={S.xs} style={{ justifyContent: 'space-between' }}>
            <Row gap={0}>
              <IconButton icon="left" label="เลื่อนจุดเริ่มวนไปก่อนครึ่งจังหวะ" size={40} onPress={() => p.onLoopChange(Math.max(0, loop.a - 0.5), loop.b)} />
              <T v="label" muted>A</T>
              <IconButton icon="right" label="เลื่อนจุดเริ่มวนไปหลังครึ่งจังหวะ" size={40} disabled={loop.a + 0.5 >= loop.b} onPress={() => p.onLoopChange(loop.a + 0.5, loop.b)} />
            </Row>
            <Chip icon="repeat" label={barA === barB ? `วน ห้อง ${barA}` : `วน ห้อง ${barA}–${barB}`} selected={loop.on} onPress={p.onLoopToggle} />
            <Row gap={0}>
              <IconButton icon="left" label="เลื่อนจุดจบวนไปก่อนครึ่งจังหวะ" size={40} disabled={loop.b - 0.5 <= loop.a} onPress={() => p.onLoopChange(loop.a, loop.b - 0.5)} />
              <T v="label" muted>B</T>
              <IconButton icon="right" label="เลื่อนจุดจบวนไปหลังครึ่งจังหวะ" size={40} onPress={() => p.onLoopChange(loop.a, Math.min(p.totalBeats, loop.b + 0.5))} />
            </Row>
          </Row>
          ) : null}
          {fine ? (
            <Row gap={S.sm}>
              <IconButton icon="left" label="ช่วงก่อนหน้า" onPress={() => p.onRange(-1)} disabled={loop.a <= 0} />
              <T v="small" muted style={{ flex: 1 }}>เลื่อน A/B ทีละครึ่งจังหวะ หรือลากที่แถบด้านบน</T>
            </Row>
          ) : null}
          {fine ? <LatencyControl compact /> : null}
        </>
      ) : (
        <Row gap={S.sm} wrap>
          {listenChip}
          <Chip icon="gauge" label={`${p.speed === 1 ? 'ความเร็วปกติ' : `${p.speed}×`} · ${loop.on ? 'วนอยู่' : 'ไม่วน'}`} onPress={p.onOpenPractice} />
        </Row>
      )}
      {!p.hasOrig || (p.listen === 'orig' && p.origHint) ? (
        <T v="label" muted numberOfLines={1}>{!p.hasOrig ? 'ไม่มีเสียงต้นฉบับ เล่นเสียงจากโน้ตแทน' : p.origHint}</T>
      ) : null}
    </View>
  );
}

function Clock({ head, durationMs }: { head: HeadStore; durationMs: number }) {
  const now = useHead(head, (s) => fmtTime(s.ms / 1000));
  return <T v="num" muted style={styles.clock}>{now} / {fmtTime(durationMs / 1000)}</T>;
}

const styles = StyleSheet.create({
  wrap: { gap: S.sm },
  play: { width: 52, height: 52, minWidth: TOUCH, borderRadius: 26, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
  clock: { minWidth: 76 },
  speedControls: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: S.xs },
  practiceActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: S.xs },
});
