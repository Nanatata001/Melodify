/**
 * Transport (sticky at the bottom of the score workspace): play/pause, clock, timeline with loop,
 * listening source, and in ฝึก mode the speed chips and loop controls.
 */
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { Button, IconButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Badge, Chip, Row, webFocusStyle } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { fmtTime, SPEEDS, speedLabel } from '@/lib/music';
import { useHead, type HeadStore, type Loop } from '@/lib/player';
import { F, R, S, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles, type Colors } from '@/theme/use-theme';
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
  waveform?: readonly number[];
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
  onResetPractice?: () => void;
  saved: boolean;
};

export function Transport(p: Props) {
  const { loop, practice } = p;
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { isCompact, isShort, height } = useLayout();
  const tight = isCompact || isShort;
  const [more, setMore] = useState(false);
  const [moreFocused, setMoreFocused] = useState(false);
  const [playFocused, setPlayFocused] = useState(false);

  const barA = Math.floor(loop.a / 4) + 1;
  const barB = Math.max(barA, Math.ceil(loop.b / 4));
  const bars = barA === barB ? `${barA}` : `${barA}–${barB}`;

  // One tap toggles what the play button plays. The hint keeps the longer explanation for screen readers.
  const listenChip = p.hasOrig ? (
    <Chip
      icon={p.listen === 'orig' ? 'headphones' : 'music'}
      label={p.listen === 'orig' ? 'ต้นฉบับ' : 'เสียงโน้ต'}
      selected
      onPress={() => p.onListen(p.listen === 'orig' ? 'notes' : 'orig')}
    />
  ) : (
    <Chip icon="music" label="เสียงโน้ต" disabled />
  );

  const loopLabel = loop.on ? `วน ห้อง ${bars} · รอบ ${p.loopCount + 1}` : `วน ห้อง ${bars}`;
  const loopChip = <Chip icon="repeat" label={loopLabel} selected={loop.on} onPress={p.onLoopToggle} />;

  const playBtn = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.playing ? 'หยุด' : 'เล่น'}
      onPress={p.onToggle}
      onFocus={() => setPlayFocused(true)}
      onBlur={() => setPlayFocused(false)}
      style={({ pressed }) => [styles.play, pressed && { transform: [{ scale: 0.95 }] }, webFocusStyle(playFocused)]}>
      {p.loading && p.playing ? (
        <ActivityIndicator color={C.onPrimary} />
      ) : (
        <Icon name={p.playing ? 'pause' : 'play'} size={26} color={C.onPrimary} strokeWidth={2.2} />
      )}
    </Pressable>
  );

  const timelineEl = (
    <Timeline
      totalBeats={p.totalBeats}
      bars={p.bars}
      head={p.head}
      loop={loop}
      showHandles={practice || loop.on}
      waveform={p.waveform}
      onSeek={p.onSeek}
      onLoopChange={p.onLoopChange}
    />
  );

  const moreToggle = (label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: more, expanded: more }}
      onPress={() => setMore((x) => !x)}
      onFocus={() => setMoreFocused(true)}
      onBlur={() => setMoreFocused(false)}
      style={({ pressed }) => [
        styles.moreChip,
        more && styles.moreChipOn,
        pressed && { opacity: 0.8 },
        webFocusStyle(moreFocused),
      ]}>
      <Icon name="scissors" size={18} color={more ? C.primaryInk : C.muted} />
      <T v="smallBold" color={more ? C.primaryInk : C.ink}>{label}</T>
    </Pressable>
  );

  const finePanelContent = (
    <View style={styles.fineBody}>
      <Row gap={S.xs} wrap style={{ justifyContent: 'space-between' }}>
        <Row gap={0}>
          <IconButton
            icon="left"
            label="เลื่อนจุดเริ่มวนไปก่อนครึ่งจังหวะ"
            size={TOUCH}
            onPress={() => p.onLoopChange(Math.max(0, loop.a - 0.5), loop.b)}
          />
          <T v="label" muted>A</T>
          <IconButton
            icon="right"
            label="เลื่อนจุดเริ่มวนไปหลังครึ่งจังหวะ"
            size={TOUCH}
            disabled={loop.a + 0.5 >= loop.b}
            onPress={() => p.onLoopChange(loop.a + 0.5, loop.b)}
          />
        </Row>
        <Row gap={0}>
          <IconButton
            icon="left"
            label="เลื่อนจุดจบวนไปก่อนครึ่งจังหวะ"
            size={TOUCH}
            disabled={loop.b - 0.5 <= loop.a}
            onPress={() => p.onLoopChange(loop.a, loop.b - 0.5)}
          />
          <T v="label" muted>B</T>
          <IconButton
            icon="right"
            label="เลื่อนจุดจบวนไปหลังครึ่งจังหวะ"
            size={TOUCH}
            onPress={() => p.onLoopChange(loop.a, Math.min(p.totalBeats, loop.b + 0.5))}
          />
        </Row>
        {p.onResetPractice ? (
          <Button kind="ghost" icon="undo" label="คืนค่าการฝึก" onPress={p.onResetPractice} />
        ) : null}
      </Row>
      <T v="small" muted>เลื่อน A/B ทีละครึ่งจังหวะ หรือลากที่แถบด้านบน</T>
      <LatencyControl compact />
    </View>
  );

  return (
    <View style={styles.wrap} accessibilityLabel="เล่นเสียง">
      {tight ? (
        <Row gap={S.md} style={{ alignItems: 'flex-start' }}>
          {playBtn}
          <View style={styles.tlCol}>
            <View style={styles.tlWrap}>{timelineEl}</View>
            <Row gap={S.sm} style={styles.subRow}>
              <Clock head={p.head} durationMs={p.durationMs} compact />
              {p.speed !== 1 ? (
                <View style={styles.keyPill}>
                  <T style={styles.keyPillTxt}>คีย์เดิม</T>
                </View>
              ) : null}
            </Row>
          </View>
        </Row>
      ) : (
        <Row gap={S.md}>
          {playBtn}
          <Clock head={p.head} durationMs={p.durationMs} />
          {timelineEl}
        </Row>
      )}

      {practice ? (
        tight ? (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.hScroll}
              accessibilityLabel="การควบคุมช่วงฝึก">
              {listenChip}
              {SPEEDS.map((v) => (
                <Chip key={v} label={speedLabel(v)} selected={p.speed === v} onPress={() => p.onSpeed(v)} />
              ))}
              {loopChip}
              <Button kind="soft" label="ช่วงก่อนหน้า" icon="left" disabled={loop.a <= 0} onPress={() => p.onRange(-1)} />
              <Button label="ช่วงถัดไป" iconRight="right" onPress={() => p.onRange(1)} />
              {p.onNextSection ? <Button label="ท่อนถัดไป" iconRight="right" onPress={p.onNextSection} /> : null}
              {moreToggle('เพิ่มเติม')}
            </ScrollView>
            {more ? (
              <View style={[styles.morePanel, { maxHeight: Math.round(height * 0.2) }]}>
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
                  {finePanelContent}
                </ScrollView>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.speedControls} accessibilityLabel="ความเร็วและเสียงที่ใช้ฝึก">
              {listenChip}
              {SPEEDS.map((v) => (
                <Chip key={v} label={speedLabel(v)} selected={p.speed === v} onPress={() => p.onSpeed(v)} />
              ))}
              {p.speed !== 1 ? <Badge label="คีย์เดิม" tone="ok" /> : null}
            </View>
            <View style={styles.practiceActions} accessibilityLabel="การควบคุมช่วงฝึก">
              {loopChip}
              <Button kind="soft" label="ช่วงก่อนหน้า" icon="left" disabled={loop.a <= 0} onPress={() => p.onRange(-1)} />
              <Button label="ช่วงถัดไป" iconRight="right" onPress={() => p.onRange(1)} />
              {moreToggle('ปรับช่วงวน')}
              {p.onNextSection ? <Button label="ท่อนถัดไป" iconRight="right" onPress={p.onNextSection} /> : null}
            </View>
            {more ? finePanelContent : null}
          </>
        )
      ) : (
        <Row gap={S.sm} wrap>
          {listenChip}
          <Chip
            icon="gauge"
            label={`${p.speed === 1 ? 'ความเร็วปกติ' : `${p.speed}×`} · ${loop.on ? 'วนอยู่' : 'ไม่วน'}`}
            onPress={p.onOpenPractice}
          />
        </Row>
      )}
      {!p.hasOrig || (p.listen === 'orig' && p.origHint) ? (
        <T v="label" muted numberOfLines={1}>{!p.hasOrig ? 'ไม่มีเสียงต้นฉบับ เล่นเสียงจากโน้ตแทน' : p.origHint}</T>
      ) : null}
    </View>
  );
}

function Clock({ head, durationMs, compact }: { head: HeadStore; durationMs: number; compact?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const now = useHead(head, (s) => fmtTime(s.ms / 1000));
  return (
    <T v="num" muted style={compact ? styles.clockCompact : styles.clock}>
      {now} / {fmtTime(durationMs / 1000)}
    </T>
  );
}

const makeStyles = (C: Colors) => ({
  wrap: { gap: S.sm },
  play: { width: 52, height: 52, minWidth: TOUCH, borderRadius: 26, backgroundColor: C.primary, alignItems: 'center' as const, justifyContent: 'center' as const },
  tlCol: { flex: 1, gap: S.xs },
  tlWrap: { height: TOUCH, flexDirection: 'row' as const, alignItems: 'center' as const },
  subRow: { minHeight: 16 },
  clock: { minWidth: 76 },
  clockCompact: { fontSize: 12, lineHeight: 16 },
  keyPill: { paddingHorizontal: S.sm, borderRadius: R.pill, backgroundColor: C.mintSoft },
  keyPillTxt: { fontFamily: F.semibold, fontSize: 12, lineHeight: 16, color: C.mintInk },
  hScroll: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: S.xs },
  speedControls: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: S.xs },
  practiceActions: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: S.xs },
  moreChip: {
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: TOUCH, paddingHorizontal: S.lg,
    borderRadius: R.pill, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface,
  },
  moreChipOn: { borderColor: C.primary, backgroundColor: C.primarySoft },
  morePanel: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: S.xs },
  fineBody: { gap: S.xs },
});
