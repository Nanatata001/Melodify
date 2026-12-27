/**
 * Sticky practice/transport bar for the score page: play/pause, clock, timeline with loop A/B,
 * and (practice) speed chips, loop window moves and fine ½-beat nudges. Ported from the purple UI.
 */
import { useEffect, useMemo, useState } from 'react';
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { FadeIn } from '@/components/ui/motion';
import { GlassBadge } from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { onWidth } from '@/hooks/use-layout';
import { useI18n } from '@/lib/v13/i18n';
import { getV13State, patchV13Transport, subscribeV13, useV13Store } from '@/state/v13-store';
import { F, TOUCH } from '@/theme/tokens';
import { V13_DARK as T, V13_RADIUS } from '@/theme/v13-tokens';
import type { StudioClip } from '@/types/v13';

import { ScoreButton, scoreStyles } from './score-controls';
import { seekScorePlayback, speeds, stopScorePlayback, useAudioSources } from './score-playback-bar';
import { wavePath } from './wave-path';

const H = 44;
const near = (x: number, y: number) => Math.abs(x - y) < 1e-3;
const snapTo = (v: number, step: number) => Math.round(v / step) * step;
const fmt = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => String(values[k] ?? m));

export function applyLoop(loopOn: boolean, loopA: number, loopB: number) {
  v13AudioEngine.setLoop(loopOn, loopA, loopB);
  patchV13Transport({ loopOn, loopA, loopB });
}

function seekTo(sec: number, onSeek?: (sec: number) => void) {
  seekScorePlayback(sec);
  onSeek?.(sec);
}

/** Tap a bar to loop it; tap the adjacent bar to extend; tap the same single looped bar to turn it off. */
export function loopBar(barIndex: number, bpm: number) {
  const bar = 240 / bpm;
  const a = barIndex * bar;
  const e = a + bar;
  const { loopOn, loopA, loopB, playing } = getV13State().transport;
  if (loopOn && near(loopA, a) && near(loopB, e)) return applyLoop(false, loopA, loopB);
  const [na, nb] = loopOn && near(a, loopB) ? [loopA, e] : loopOn && near(e, loopA) ? [a, loopB] : [a, e];
  applyLoop(true, na, nb);
  if (!playing) seekScorePlayback(na);
}

type WebKeyEvent = { key: string; shiftKey?: boolean; preventDefault?: () => void };
const webFocus = (on: boolean): ViewStyle | undefined =>
  Platform.OS === 'web' && on ? ({ outlineWidth: 2, outlineColor: T.accent, outlineStyle: 'solid', outlineOffset: 2 } as ViewStyle) : undefined;

type PlayProps = { playing: boolean; canPlay: boolean; onToggle: () => void };

export function PlayButton({ playing, canPlay, onToggle, small }: PlayProps & { small?: boolean }) {
  const { t } = useI18n();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={playing ? t('tpPause', 'หยุด') : t('tpPlay', 'เล่น')}
      accessibilityState={{ disabled: !canPlay }} disabled={!canPlay} onPress={onToggle}
      style={({ pressed }) => [styles.play, small && styles.playSmall, !canPlay && styles.disabled, pressed && styles.pressed]}>
      <Text style={styles.playIcon}>{playing ? '❚❚' : '▶'}</Text>
    </Pressable>
  );
}

export function ScoreTransport({ bpm, durationSec, playing, canPlay, onToggle, practice, guitar, compact, oneRow, wave, onSeek }: PlayProps & {
  bpm: number;
  durationSec: number;
  practice: boolean;
  guitar: boolean;
  compact: boolean;
  /** a phone on its side: everything in one line, so the score keeps the height */
  oneRow: boolean;
  wave?: ClipWave;
  onSeek?: (sec: number) => void;
}) {
  const { t } = useI18n();
  const speed = useV13Store((s) => s.transport.speed);
  const loopOn = useV13Store((s) => s.transport.loopOn);
  const setA = useV13Store((s) => s.transport.loopA);
  const setB = useV13Store((s) => s.transport.loopB);
  const { options: sources, source } = useAudioSources(guitar);
  const [fine, setFine] = useState(false);
  const [passes, setPasses] = useState({ key: '', n: 0 });
  const [touched, setTouched] = useState(false);
  const barSec = 240 / Math.max(1, bpm);
  const step = barSec / 8;
  const total = Math.max(barSec, durationSec);
  // The song may be shorter than the loop it starts with, or than a loop set before notes were deleted.
  const loopB = Math.min(total, setB);
  const loopA = setA < loopB ? setA : Math.max(0, loopB - barSec);
  const barA = Math.floor(loopA / barSec + 1e-6) + 1;
  const barB = Math.max(barA, Math.ceil(loopB / barSec - 1e-6));
  const bars = barA === barB ? `${barA}` : `${barA}–${barB}`;

  // A loop pass is the playhead jumping back to A.
  const loopKey = `${loopA}-${loopB}`;
  const loopCount = passes.key === loopKey ? passes.n : 0;
  useEffect(() => {
    if (!loopOn) return;
    let prev = getV13State().transport.currentTimeSec;
    return subscribeV13(() => {
      const now = getV13State().transport.currentTimeSec;
      if (prev - now > step && Math.abs(now - loopA) < barSec / 2) {
        setPasses((p) => ({ key: loopKey, n: p.key === loopKey ? p.n + 1 : 1 }));
      }
      prev = now;
    });
  }, [loopOn, loopA, loopKey, step, barSec]);

  const changeLoop = (a: number, b: number) => {
    applyLoop(true, a, b);
    if (!getV13State().transport.playing) seekTo(a, onSeek);
  };
  const toggleLoop = () => {
    if (loopOn) return applyLoop(false, loopA, loopB);
    if (touched) return applyLoop(true, loopA, loopB);
    setTouched(true);
    const a = Math.floor(getV13State().transport.currentTimeSec / barSec) * barSec;
    changeLoop(a, Math.min(total, a + barSec));
  };
  const moveRange = (dir: -1 | 1) => {
    const len = Math.max(step, loopB - loopA);
    const a = Math.max(0, Math.min(loopA + dir * len, total - len));
    applyLoop(true, a, a + len);
    seekTo(a, onSeek);
  };
  const setSpeed = (next: number) => {
    v13AudioEngine.setSpeed(next);
    patchV13Transport({ speed: next });
  };
  const sourceIndex = Math.max(0, sources.findIndex(([id]) => id === source));
  const nextSource = () => {
    if (getV13State().transport.playing) stopScorePlayback();
    patchV13Transport({ audioSource: sources[(sourceIndex + 1) % sources.length][0] });
  };

  const playBtn = <PlayButton playing={playing} canPlay={canPlay} onToggle={onToggle} />;
  const keyBadge = speed !== 1 ? <GlassBadge label={t('tpOrigKey', 'คีย์เดิม')} tone="ok" /> : null;
  const timeline = (
    <Timeline total={total} barSec={barSec} step={step} loop={{ on: loopOn, a: loopA, b: loopB }}
      showHandles={practice || loopOn} wave={wave} height={wave ? (oneRow ? 52 : compact ? 60 : 80) : H}
      onSeek={(sec) => seekTo(sec, onSeek)} onLoopChange={changeLoop} />
  );
  const sourceChip = sources.length > 1 && <ScoreButton label={sources[sourceIndex][1]} tone="goldSoft" onPress={nextSource} />;
  const speedChips = speeds.map(({ key, label }) => (
    <ScoreButton key={key} label={label} selected={speed === Number(key)} tone={speed === Number(key) ? 'goldSoft' : 'plain'}
      onPress={() => setSpeed(Number(key))} />
  ));
  const loopLabel = loopOn
    ? fill(t('tpLoopRound', 'วน บาร์ {bars} · รอบ {n}'), { bars, n: loopCount + 1 })
    : fill(t('tpLoop', 'วน บาร์ {bars}'), { bars });
  const fineLabel = t('tpFine', 'ปรับช่วงวน');
  const loopChip = <ScoreButton label={loopLabel} selected={loopOn} tone={loopOn ? 'goldSoft' : 'plain'} onPress={toggleLoop} />;
  const actions = (
    <>
      <ScoreButton label={`‹ ${t('tpPrevRange', 'ช่วงก่อนหน้า')}`} disabled={loopA <= 0} onPress={() => moveRange(-1)} />
      <ScoreButton label={`${t('tpNextRange', 'ช่วงถัดไป')} ›`} disabled={loopB >= total - 1e-3} onPress={() => moveRange(1)} />
      <Pressable accessibilityRole="button" accessibilityLabel={fineLabel} aria-expanded={fine}
        onPress={() => setFine((x) => !x)} style={[styles.fineToggle, fine && styles.fineToggleOn]}>
        <Text style={[scoreStyles.title, fine && { color: T.accent }]}>{fineLabel} {fine ? '⌃' : '⌄'}</Text>
      </Pressable>
    </>
  );
  const nudge = (label: string, glyph: string, disabled: boolean, a: number, b: number) => (
    <ScoreButton label={glyph} accessibilityLabel={label} disabled={disabled} onPress={() => changeLoop(a, b)} />
  );
  const finePanel = fine ? (
    <FadeIn style={styles.fine}>
      <View style={scoreStyles.row}>
        {nudge(t('tpAEarlier', 'เลื่อนจุดเริ่มวนไปก่อนครึ่งจังหวะ'), '‹', loopA <= 0, Math.max(0, loopA - step), loopB)}
        <Text style={scoreStyles.muted}>A</Text>
        {nudge(t('tpALater', 'เลื่อนจุดเริ่มวนไปหลังครึ่งจังหวะ'), '›', loopA + step >= loopB, loopA + step, loopB)}
        <View style={styles.gap} />
        {nudge(t('tpBEarlier', 'เลื่อนจุดจบวนไปก่อนครึ่งจังหวะ'), '‹', loopB - step <= loopA, loopA, loopB - step)}
        <Text style={scoreStyles.muted}>B</Text>
        {nudge(t('tpBLater', 'เลื่อนจุดจบวนไปหลังครึ่งจังหวะ'), '›', loopB >= total, loopA, Math.min(total, loopB + step))}
      </View>
      <Text style={scoreStyles.muted}>{t('tpFineHint', 'เลื่อน A/B ทีละครึ่งจังหวะ หรือลากที่แถบด้านบน')}</Text>
    </FadeIn>
  ) : null;
  const practiceLabel = t('tpPracticeControls', 'การควบคุมช่วงฝึก');
  if (oneRow) {
    return (
      <View style={[styles.wrap, styles.wrapRow]} accessibilityLabel={t('tpRegion', 'เล่นเสียง')}>
        <View style={styles.line}>
          {playBtn}
          <View style={styles.half}>{timeline}</View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={practice ? styles.half : styles.fit} contentContainerStyle={styles.hScroll}
            accessibilityLabel={practiceLabel}>
            <Clock total={durationSec} barSec={barSec} compact />{keyBadge}{sourceChip}{practice && <>{loopChip}{speedChips}{actions}</>}
          </ScrollView>
        </View>
        {practice && finePanel}
      </View>
    );
  }

  return (
    <View style={styles.wrap} accessibilityLabel={t('tpRegion', 'เล่นเสียง')}>
      {compact ? (
        <View style={styles.line}>
          {playBtn}
          <View style={styles.col}>
            {timeline}
            <View style={styles.line}><Clock total={durationSec} barSec={barSec} compact />{keyBadge}</View>
          </View>
        </View>
      ) : (
        <View style={styles.line}>{playBtn}<Clock total={durationSec} barSec={barSec} />{timeline}</View>
      )}
      {practice ? (
        compact ? (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hScroll}
              accessibilityLabel={practiceLabel}>
              {sourceChip}{loopChip}{speedChips}{actions}
            </ScrollView>
            {finePanel}
          </>
        ) : (
          <>
            <View style={scoreStyles.row} accessibilityLabel={practiceLabel}>
              {sourceChip}{speedChips}{keyBadge}<View style={styles.gap} />{loopChip}{actions}
            </View>
            {finePanel}
          </>
        )
      ) : (
        <View style={scoreStyles.row}>
          {sourceChip}
          {/* plain text: as a pill it looked like a button */}
          <Text style={scoreStyles.muted}>
            {`${speed === 1 ? t('tpNormalSpeed', 'ความเร็วปกติ') : `${speed}×`} · ${loopOn ? t('tpLooping', 'วนอยู่') : t('tpNoLoop', 'ไม่วน')}`}
          </Text>
        </View>
      )}
    </View>
  );
}

/** Note ends are whole milliseconds, so a full bar can run a hair over: that is not another bar. */
const countBars = (total: number, barSec: number) => Math.max(1, Math.ceil(total / barSec - 0.01));

/** Time and bar ("0:12 / 3:58 · บาร์ 7/105"), so the reader always knows where the playhead is. */
function Clock({ total, barSec, compact }: { total: number; barSec: number; compact?: boolean }) {
  const { t } = useI18n();
  const now = useV13Store((s) => Math.floor(s.transport.currentTimeSec));
  const bar = useV13Store((s) => Math.floor(s.transport.currentTimeSec / barSec + 1e-6) + 1);
  const bars = countBars(total, barSec);
  return (
    <Text style={[styles.clock, compact && styles.clockCompact]}>
      {fmt(now)} / {fmt(total)} · {t('tpBarOf', { n: Math.min(bar, bars), total: bars })}
    </Text>
  );
}

type Loop = { on: boolean; a: number; b: number };

function Timeline({ total, barSec, step, loop, showHandles, wave, height, onSeek, onLoopChange }: {
  total: number;
  barSec: number;
  step: number;
  loop: Loop;
  showHandles: boolean;
  wave?: ClipWave;
  height: number;
  onSeek: (sec: number) => void;
  onLoopChange: (a: number, b: number) => void;
}) {
  const { t } = useI18n();
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const elapsed = useV13Store((s) => Math.floor(s.transport.currentTimeSec));
  const [scrubAt, setScrubAt] = useState<number | null>(null);
  const [focused, setFocused] = useState<'a' | 'b' | 'scrub' | null>(null);
  const [handles] = useState(() => createHandles(setDrag));
  const [{ pan: scrubPan, attach: attachStrip, update: updateScrub }] = useState(() => createScrub(setScrubAt));
  useEffect(() => {
    handles.update({ width, total, step, loop, onLoopChange });
    updateScrub({ width, total, step, onSeek });
  });
  const a = drag?.a ?? loop.a;
  const b = drag?.b ?? loop.b;
  const x = (sec: number) => (width * sec) / total;
  const bars = countBars(total, barSec);
  const every = [1, 2, 4, 8, 16, 32].find((n) => (width / bars) * n >= 28) ?? 64;
  const barText = (sec: number) => fill(t('tpBar', 'บาร์ {n}'), { n: Math.floor(sec / barSec + 1e-6) + 1 });
  // With audio the strip grows into an editor-style lane: ticks and the loop box span the waveform.
  const lane = wave && width ? { top: 14, height: height - 18 } : null;

  const nudge = (which: 'a' | 'b', d: number) => {
    if (which === 'a') onLoopChange(Math.max(0, Math.min(loop.a + d, loop.b - step)), loop.b);
    else onLoopChange(loop.a, Math.min(total, Math.max(loop.b + d, loop.a + step)));
  };
  const keyStep = (e: WebKeyEvent, move: (d: number) => void) => {
    const d = e.shiftKey ? barSec : step;
    if (e.key === 'ArrowLeft') move(-d);
    else if (e.key === 'ArrowRight') move(d);
    else return;
    e.preventDefault?.();
  };
  const web = (target: 'a' | 'b' | 'scrub', onKeyDown: (e: WebKeyEvent) => void): Record<string, unknown> =>
    Platform.OS === 'web'
      ? { tabIndex: 0, onKeyDown, onFocus: () => setFocused(target), onBlur: () => setFocused((cur) => (cur === target ? null : cur)) }
      : {};
  const seekBy = (d: number) => onSeek(Math.max(0, Math.min(total, snapTo(getV13State().transport.currentTimeSec + d, step))));

  const handle = (which: 'a' | 'b') => {
    const v = which === 'a' ? a : b;
    const size = TOUCH;
    return (
      <View key={which} {...handles[which].panHandlers} {...web(which, (e) => keyStep(e, (d) => nudge(which, d)))}
        accessible accessibilityRole="adjustable"
        accessibilityLabel={which === 'a' ? t('tpLoopStart', 'จุดเริ่มวน') : t('tpLoopEnd', 'จุดจบวน')}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={v}
        accessibilityValue={{ text: barText(which === 'a' ? v : Math.max(0, v - step)) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(ev) => nudge(which, ev.nativeEvent.actionName === 'increment' ? step : -step)}
        style={[styles.handle, { left: Math.max(0, Math.min(width - size, x(v) - size / 2)), top: (height - size) / 2 }, webFocus(focused === which)]}>
        <View style={styles.handleKnob}><Text style={styles.handleText}>{which.toUpperCase()}</Text></View>
      </View>
    );
  };

  return (
    <View style={[styles.timeline, { height }]} onLayout={onWidth(setWidth)}>
      <View ref={attachStrip} {...scrubPan.panHandlers} {...web('scrub', (e) => keyStep(e, seekBy))}
        accessible accessibilityRole="adjustable" accessibilityLabel={t('tpTimeline', 'เลื่อนตำแหน่งเล่น')}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(total, scrubAt ?? elapsed)}
        accessibilityValue={{ text: barText(scrubAt ?? getV13State().transport.currentTimeSec) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(ev) => seekBy(ev.nativeEvent.actionName === 'increment' ? barSec : -barSec)}
        style={[StyleSheet.absoluteFill, webFocus(focused === 'scrub')]}>
        {!lane && <View style={styles.track} pointerEvents="none" />}
        {width ? Array.from({ length: bars }, (_, i) => (
          <View key={i} pointerEvents="none" style={[styles.tick, lane && { height: lane.height }, { left: x(i * barSec) }]}>
            {i % every === 0 ? <Text style={styles.barNo}>{i + 1}</Text> : null}
          </View>
        )) : null}
        {lane && wave ? (
          <Waveform peaks={wave.peaks} top={lane.top} height={lane.height} left={x(wave.start)}
            width={Math.min(width, x(wave.start + wave.duration)) - x(wave.start)}
            gold={loop.on ? [x(a) - x(wave.start), x(b) - x(wave.start)] : null} />
        ) : null}
      </View>
      {width ? (
        <View pointerEvents="none" style={[styles.loop, lane, !loop.on && styles.loopOff, { left: x(a), width: Math.max(2, x(b) - x(a)) }]} />
      ) : null}
      {width ? <Playhead x={x} at={scrubAt} /> : null}
      {width && showHandles ? [handle('a'), handle('b')] : null}
    </View>
  );
}

/** Editor-style waveform: the mirrored peak envelope as one SVG path, redrawn in gold inside the loop. */
function Waveform({ peaks, left, top, width, height, gold }: {
  peaks: readonly number[];
  left: number;
  top: number;
  width: number;
  height: number;
  gold: [number, number] | null;
}) {
  const d = useMemo(() => wavePath(peaks, width, height), [peaks, width, height]);
  if (!d) return null;
  const shape = (fill: string, opacity: number) => (
    <Svg width={width} height={height}><Path d={d} fill={fill} fillOpacity={opacity} /></Svg>
  );
  const g0 = gold ? Math.max(0, gold[0]) : 0;
  const g1 = gold ? Math.min(width, gold[1]) : 0;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left, top, width, height }}>
      <View style={[styles.waveMid, { top: height / 2 }]} />
      {shape(T.text2, 0.85)}
      {g1 > g0 ? (
        <View style={{ position: 'absolute', top: 0, left: g0, width: g1 - g0, height, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', top: 0, left: -g0 }}>{shape(T.accent, 1)}</View>
        </View>
      ) : null}
    </View>
  );
}

export type ClipWave = { peaks: readonly number[]; start: number; duration: number };

/** The clip's waveform for the timeline: decoded finely on web, else the 64 peaks stored at import. */
export function useClipWave(clip?: StudioClip): ClipWave | undefined {
  const uri = clip?.uri ?? '';
  const from = clip?.trimStart ?? 0;
  const to = clip ? from + clip.duration * (clip.stretchRate || 1) : 0;
  const key = `${uri}|${from}|${to}`;
  const [fine, setFine] = useState<{ key: string; peaks: number[] } | null>(null);
  useEffect(() => {
    if (!uri || to <= from) return;
    let alive = true;
    // Duration 0 means decoding failed and the peaks are made up: keep the stored ones then.
    void v13AudioEngine.decodePeaks(uri, 1600, { start: from, end: to })
      .then(({ peaks, duration }) => { if (alive && duration > 0) setFine({ key, peaks }); }, () => {});
    return () => { alive = false; };
  }, [uri, from, to, key]);
  if (!clip?.peaks?.length) return undefined;
  return { peaks: fine?.key === key ? fine.peaks : clip.peaks, start: clip.startSec, duration: clip.duration };
}

function Playhead({ x, at }: { x: (sec: number) => number; at: number | null }) {
  const now = useV13Store((s) => s.transport.currentTimeSec);
  return <View pointerEvents="none" style={[styles.playhead, { transform: [{ translateX: x(at ?? now) - 1.5 }] }]} />;
}

type HandleLive = { width: number; total: number; step: number; loop: Loop; onLoopChange: (a: number, b: number) => void };

/** A/B drag handlers; they read the latest props through `update` (called after each render). */
function createHandles(setDrag: (d: { a: number; b: number } | null) => void) {
  let live: HandleLive = { width: 0, total: 1, step: 0.25, loop: { on: false, a: 0, b: 1 }, onLoopChange: () => {} };
  const make = (which: 'a' | 'b') => {
    let start = { a: 0, b: 0 };
    let cur = start;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        start = { a: live.loop.a, b: live.loop.b };
        cur = start;
        setDrag(start);
      },
      onPanResponderMove: (_e, g) => {
        const d = (g.dx / Math.max(1, live.width)) * live.total;
        cur = which === 'a'
          ? { ...start, a: Math.max(0, Math.min(snapTo(start.a + d, live.step), start.b - live.step)) }
          : { ...start, b: Math.min(live.total, Math.max(snapTo(start.b + d, live.step), start.a + live.step)) };
        setDrag(cur);
      },
      onPanResponderRelease: () => {
        setDrag(null);
        if (cur.a !== start.a || cur.b !== start.b) live.onLoopChange(cur.a, cur.b);
      },
      onPanResponderTerminate: () => setDrag(null),
    });
  };
  return { a: make('a'), b: make('b'), update: (next: HandleLive) => { live = next; } };
}

type Measurable = {
  measure: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void;
  getBoundingClientRect?: () => { left: number };
};
type ScrubLive = { width: number; total: number; step: number; onSeek: (sec: number) => void };

/** Tap/drag-to-seek, measured from the strip itself so a touch on a child can't produce NaN on web. */
function createScrub(setAt: (sec: number | null) => void) {
  let live: ScrubLive = { width: 0, total: 1, step: 0.25, onSeek: () => {} };
  let el: Measurable | null = null;
  let left = Number.NaN;
  let last: number | null = null;
  const show = (pageX: number) => {
    if (!live.width || !Number.isFinite(left) || !Number.isFinite(pageX)) return;
    const sec = snapTo(((pageX - left) / live.width) * live.total, live.step);
    if (!Number.isFinite(sec)) return;
    last = Math.max(0, Math.min(live.total, sec));
    setAt(last);
  };
  const reset = () => {
    last = null;
    setAt(null);
  };
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      const px = e.nativeEvent.pageX;
      last = null;
      if (el?.getBoundingClientRect) {
        left = el.getBoundingClientRect().left;
        show(px);
      } else {
        el?.measure((_x, _y, _w, _h, pageLeft) => {
          left = pageLeft;
          show(px);
        });
      }
    },
    onPanResponderMove: (_e, g) => show(g.moveX),
    onPanResponderRelease: () => {
      if (last !== null) live.onSeek(last);
      reset();
    },
    onPanResponderTerminate: reset,
  });
  return {
    pan,
    attach: (v: unknown) => {
      el = v && typeof (v as Measurable).measure === 'function' ? (v as Measurable) : null;
    },
    update: (next: ScrubLive) => { live = next; },
  };
}

const styles = StyleSheet.create({
  wrap: {
    gap: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: T.glassBar,
    borderTopWidth: 1, borderTopColor: T.specular, borderRadius: V13_RADIUS.lg,
  },
  wrapRow: { paddingVertical: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  half: { flex: 1 },
  fit: { flexGrow: 0 },
  col: { flex: 1, gap: 4 },
  play: {
    width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center',
    backgroundColor: T.accent, borderWidth: 1, borderColor: T.accentHover,
  },
  playSmall: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2 },
  playIcon: { color: T.accentInk, fontFamily: F.bold, fontSize: 18 },
  disabled: { opacity: 0.4 },
  pressed: { transform: [{ scale: 0.95 }] },
  clock: { ...scoreStyles.mono, color: T.accent, minWidth: 92 },
  clockCompact: { fontSize: 12, minWidth: 0 },
  hScroll: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  gap: { width: 8 },
  fineToggle: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: V13_RADIUS.sm,
    borderWidth: 1, borderColor: T.border,
  },
  fineToggleOn: { backgroundColor: T.accentSoft, borderColor: T.accentBorder },
  fine: { gap: 6, borderTopWidth: 1, borderTopColor: T.border, paddingTop: 6 },
  // not flex: 1, whose 0 basis collapses the height when the phone layout stacks it above the clock
  timeline: { flexGrow: 1, flexShrink: 1, height: H, minWidth: 120 },
  track: { position: 'absolute', left: 0, right: 0, top: 22, height: 6, borderRadius: 99, backgroundColor: T.glass3 },
  waveMid: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: T.borderStrong },
  tick: { position: 'absolute', top: 14, height: 22, width: 1, backgroundColor: T.borderStrong },
  barNo: { position: 'absolute', top: -14, left: 2, color: T.text3, fontFamily: F.num, fontSize: 9, lineHeight: 12 },
  loop: {
    position: 'absolute', top: 15, height: 20, borderRadius: 6, borderWidth: 1.5,
    borderColor: T.accentBorder, backgroundColor: T.accentSoft,
  },
  loopOff: { backgroundColor: 'transparent', borderStyle: 'dashed', borderColor: T.borderStrong },
  playhead: { position: 'absolute', left: 0, top: 8, bottom: 4, width: 3, borderRadius: 2, backgroundColor: T.accent },
  handle: { position: 'absolute', top: 0, width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  handleKnob: {
    width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
    backgroundColor: T.accent, borderWidth: 2, borderColor: T.bg,
  },
  handleText: { color: T.accentInk, fontFamily: F.numBold, fontSize: 11, lineHeight: 14 },
});
