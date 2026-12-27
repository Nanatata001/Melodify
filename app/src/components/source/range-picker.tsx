import { useI18n } from '@/lib/v13/i18n';
import { useEvent, useEventListener } from 'expo';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { useVideoPlayer, type VideoPlayer } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import { PanResponder, Platform, Pressable, TextInput, View, type LayoutChangeEvent } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { fmtTime } from '@/lib/music';
import { F, R, S, TOUCH, type Colors } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';
import { clampSel, defaultSel, MAX_SEL, MIN_SEL, readVideoAspect } from './source-utils';
import { VideoPreview } from './video-preview';

const PAD = 22; // half of the 44px handle, so handles at the edges stay inside the touch area
const H = 96;
const NUDGE = 5;
const WAVE_BARS = 44;
/** Wait this long after the last drag before moving the video frame, so dragging stays smooth. */
const SCRUB_MS = 120;
/** Seconds between video time updates (playhead and end-of-range check). */
const TIME_STEP = 0.2;
/** Frame shapes the preview accepts: tall phone clips up to wide cinema clips. */
const ASPECT_MIN = 9 / 16;
const ASPECT_MAX = 21 / 9;

type Sel = [number, number];
type Kind = 'a' | 'b' | 'w';

const clampAspect = (r: number) => Math.max(ASPECT_MIN, Math.min(ASPECT_MAX, r));

const FALLBACK_PEAKS = Array.from({ length: WAVE_BARS }, (_, i) =>
  0.22 + 0.68 * Math.abs(Math.sin(i * 0.65) * Math.cos(i * 0.27)),
);

/** Parse `mm:ss` or plain seconds into a non-negative number of seconds, or null if invalid. */
export function parseTimeInput(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) return null;
    const [mStr, sStr] = parts;
    if (!/^\d+$/.test(mStr) || !/^\d+(?:\.\d+)?$/.test(sStr)) return null;
    const m = Number(mStr);
    const s = Number(sStr);
    if (!Number.isFinite(m) || !Number.isFinite(s) || s < 0 || s >= 60) return null;
    return m * 60 + s;
  }
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const val = Number(trimmed);
  return Number.isFinite(val) && val >= 0 ? val : null;
}

/** Format seconds as `mm:ss` (zero-padded minutes and seconds). */
export function formatPreciseTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Nudge either start or end edge by `delta` seconds, clamping within [0, duration], [minLen, max]. */
export function nudgeEdge(
  start: number,
  end: number,
  edge: 'start' | 'end',
  delta: number,
  duration: number,
  minLen = MIN_SEL,
  max = MAX_SEL,
): { start: number; end: number } {
  const maxDur = Math.max(0, duration);
  const min = Math.min(minLen, maxDur);
  const clampedStart = Math.max(0, Math.min(start, maxDur));
  const clampedEnd = Math.max(clampedStart, Math.min(end, maxDur));
  if (edge === 'start') {
    let nextStart = Math.max(0, Math.min(clampedStart + delta, clampedEnd - min));
    if (clampedEnd - nextStart > max) nextStart = Math.max(0, clampedEnd - max);
    return { start: nextStart, end: clampedEnd };
  }
  let nextEnd = Math.min(maxDur, Math.max(clampedEnd + delta, clampedStart + min));
  if (nextEnd - clampedStart > max) nextEnd = Math.min(maxDur, clampedStart + max);
  return { start: clampedStart, end: nextEnd };
}

/** Decode Web Audio peaks non-blocking on web when AudioContext is available. */
async function decodeWebPeaks(uri: string, bars: number, signal: AbortSignal): Promise<number[] | null> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const Ctx = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    const res = await fetch(uri, { signal });
    if (!res.ok || signal.aborted) return null;
    const buf = await res.arrayBuffer();
    if (signal.aborted) return null;
    const ctx = new Ctx();
    try {
      const audio = await ctx.decodeAudioData(buf);
      if (signal.aborted || audio.length === 0) return null;
      const ch = audio.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / bars));
      const raw: number[] = [];
      let peak = 0.001;
      for (let i = 0; i < bars; i++) {
        const start = i * step;
        const end = Math.min(ch.length, start + step);
        let sum = 0;
        for (let j = start; j < end; j++) sum += ch[j] * ch[j];
        const rms = Math.sqrt(sum / Math.max(1, end - start));
        raw.push(rms);
        if (rms > peak) peak = rms;
      }
      return raw.map((v) => Math.max(0.15, Math.min(1, v / peak)));
    } finally {
      void ctx.close().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

/** Seek a video player. expo-video seeks by assigning currentTime; kept out of the component body. */
function seekVideo(player: VideoPlayer, t: number) {
  try { player.currentTime = t; } catch { /* player released */ }
}
/** Mutable values for gesture callbacks and the player. Changed only through set(); read in handlers. */
class LiveBag {
  w = 0;
  maxSel = MAX_SEL;
  player: ReturnType<typeof createAudioPlayer> | null = null;
  timer: ReturnType<typeof setTimeout> | null = null;
  start: Sel;
  /** the range the video frame last followed, to tell which edge moved */
  shown: Sel;
  constructor(public dur: number, public onChange: (s: Sel) => void, public sel: Sel) {
    this.start = sel;
    this.shown = sel;
  }
  set(patch: Partial<Pick<LiveBag, 'w' | 'maxSel' | 'dur' | 'onChange' | 'sel' | 'start' | 'shown' | 'player' | 'timer'>>) {
    Object.assign(this, patch);
  }
}

/** Time ruler with draggable selection and a preview: the video picture for clips, else audio. */
export function RangePicker({ uri, duration, sel, onChange, video = false, maxSel = MAX_SEL }: {
  uri: string; duration: number; sel: Sel; onChange: (s: Sel) => void; video?: boolean; maxSel?: number;
}) {
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [w, setW] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [editing, setEditing] = useState<'start' | 'end' | null>(null);
  const [draftText, setDraftText] = useState('');
  const [timeError, setTimeError] = useState<string | null>(null);
  const [a, b] = sel;

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const ctrl = new AbortController();
    void decodeWebPeaks(uri, WAVE_BARS, ctrl.signal).then((p) => {
      if (!ctrl.signal.aborted && p) setPeaks(p);
    });
    return () => ctrl.abort();
  }, [uri]);

  // Mutable bag for gesture callbacks and the player: written in effects/handlers, never read in render.
  const [live] = useState(() => new LiveBag(duration, onChange, sel));
  useEffect(() => {
    live.set({ w: w });
    live.set({ dur: duration });
    live.set({ maxSel: maxSel });
    live.set({ onChange: onChange });
    live.set({ sel: sel });
  });

  // Video clips: one player shows the picture and plays the range. Audio files get a null source.
  const vp = useVideoPlayer(video ? { uri } : null, (p) => { p.timeUpdateEventInterval = TIME_STEP; });
  const { status } = useEvent(vp, 'statusChange', { status: vp.status });
  const [now, setNow] = useState(a);
  const [aspect, setAspect] = useState(16 / 9);
  const showVideo = video && status !== 'error';

  const stopListening = () => {
    if (live.timer) clearTimeout(live.timer);
    live.set({ timer: null });
    try { live.player?.pause(); } catch { /* player already gone */ }
    try { if (vp.playing) vp.pause(); } catch { /* no video loaded */ }
    setPlaying(false);
  };
  useEffect(() => () => {
    if (live.timer) clearTimeout(live.timer);
    try { live.player?.release(); } catch { /* already released */ }
    live.set({ player: null });
  }, [uri, live]);

  useEventListener(vp, 'timeUpdate', ({ currentTime }) => {
    setNow(currentTime);
    if (vp.playing && currentTime >= live.sel[1]) stopListening();
  });
  useEventListener(vp, 'playToEnd', () => setPlaying(false));
  // Frame shape: native players report the track size on load; on web, read it from the file.
  useEventListener(vp, 'sourceLoad', ({ availableVideoTracks }) => {
    const size = availableVideoTracks[0]?.size;
    if (size?.width && size?.height) setAspect(clampAspect(size.width / size.height));
  });
  useEffect(() => {
    if (!video) return;
    let alive = true;
    void readVideoAspect(uri).then((r) => { if (alive && r) setAspect(clampAspect(r)); });
    return () => { alive = false; };
  }, [uri, video]);

  // While paused, show the frame at the edge being dragged (start, or end when only the end moved).
  useEffect(() => {
    if (!showVideo || status !== 'readyToPlay' || vp.playing) return;
    const [pa, pb] = live.shown;
    const t = pa === a && pb !== b ? Math.max(a, b - TIME_STEP) : a;
    live.set({ shown: [a, b] });
    const id = setTimeout(() => {
      seekVideo(vp, t);
      setNow(t);
    }, SCRUB_MS);
    return () => clearTimeout(id);
  }, [a, b, showVideo, status, vp, live]);

  const pans = useMemo(() => {
    const make = (kind: Kind) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          live.set({ start: live.sel });
        },
        onPanResponderMove: (_e, g) => {
          const { w: width, dur, start, onChange: change } = live;
          if (width <= 0) return;
          const dt = (g.dx / width) * dur;
          if (kind === 'a') change(clampSel(start[0] + dt, start[1], dur, 'a', live.maxSel));
          else if (kind === 'b') change(clampSel(start[0], start[1] + dt, dur, 'b', live.maxSel));
          else {
            const len = start[1] - start[0];
            const na = Math.max(0, Math.min(dur - len, start[0] + dt));
            change([na, na + len]);
          }
        },
      });
    return { a: make('a'), b: make('b'), w: make('w') };
  }, [live]);

  const change = (s: Sel) => {
    if (playing) stopListening();
    onChange(s);
  };
  const nudge = (d: number) => {
    const len = b - a;
    const na = Math.max(0, Math.min(duration - len, a + d));
    change([na, na + len]);
  };
  const step = (kind: 'a' | 'b', d: number) => change(kind === 'a' ? clampSel(a + d, b, duration, 'a', maxSel) : clampSel(a, b + d, duration, 'b', maxSel));
  const nudgePrecise = (edge: 'start' | 'end', delta: number) => {
    setTimeError(null);
    const next = nudgeEdge(a, b, edge, delta, duration, MIN_SEL, maxSel);
    change([next.start, next.end]);
  };
  const commitTime = (edge: 'start' | 'end') => {
    const parsed = parseTimeInput(draftText);
    setEditing(null);
    if (parsed === null) {
      setTimeError('rangeFormat');
      return;
    }
    if (parsed < 0 || parsed > duration) {
      setTimeError('rangeBounds');
      return;
    }
    if (edge === 'start') {
      if (parsed >= b) {
        setTimeError('rangeOrder');
        return;
      }
      setTimeError(null);
      change(clampSel(parsed, b, duration, 'a', maxSel));
    } else {
      if (parsed <= a) {
        setTimeError('rangeOrder');
        return;
      }
      setTimeError(null);
      change(clampSel(a, parsed, duration, 'b', maxSel));
    }
  };

  const playVideo = () => {
    seekVideo(vp, a);
    setNow(a);
    vp.play();
    setPlaying(true);
  };

  const listen = async () => {
    if (playing) return stopListening();
    try {
      if (showVideo) return playVideo();
      let p = live.player;
      if (!p) {
        p = createAudioPlayer({ uri });
        live.set({ player: p });
      }
      try { await setAudioModeAsync({ playsInSilentMode: true }); } catch { /* not supported on web */ }
      await p.seekTo(a);
      p.play();
      setPlaying(true);
      live.set({ timer: setTimeout(stopListening, (b - a) * 1000) });
    } catch {
      setPlaying(false);
    }
  };

  const x = (t: number) => (duration > 0 ? (t / duration) * w : 0);
  const atDefaultRange = a === 0 && b === defaultSel(duration, maxSel)[1];

  const accessibleHandle = (kind: 'a' | 'b') => ({
    accessible: true,
    accessibilityRole: 'adjustable' as const,
    'aria-valuemin': 0, 'aria-valuemax': duration, 'aria-valuenow': kind === 'a' ? a : b,
    accessibilityLabel: kind === 'a' ? t('rangeStart') : t('rangeEnd'),
    accessibilityValue: { text: `${kind === 'a' ? t('rangeStart') : t('rangeEnd')} ${fmtTime(kind === 'a' ? a : b)}` },
    accessibilityActions: [{ name: 'increment' as const }, { name: 'decrement' as const }],
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) =>
      step(kind, e.nativeEvent.actionName === 'increment' ? 1 : -1),
  });

  const listenLabel = showVideo ? (playing ? t('videoStop') : t('rangeWatch')) : (playing ? t('rangeStop') : t('rangeListen'));
  const listenIcon = playing ? 'pause' : showVideo ? 'play' : 'headphones';

  return (
    <View style={{ gap: S.md }}>
      {showVideo ? (
        <VideoPreview player={vp} aspect={aspect} status={status} playing={playing} now={now} sel={sel} onToggle={listen} />
      ) : null}
      {video && !showVideo ? (
        <T v="small" muted>{t('videoUnavailable')}</T>
      ) : null}
      <View style={{ paddingHorizontal: PAD }}>
        <View style={styles.wave} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
          <View style={styles.bars} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {(peaks ?? FALLBACK_PEAKS).map((amp, i) => {
              const barTime = duration > 0 ? ((i + 0.5) / WAVE_BARS) * duration : 0;
              const inSel = barTime >= a && barTime <= b;
              return (
                <View
                  key={i}
                  style={[
                    styles.bar,
                    { height: Math.max(8, Math.round(amp * (H - 22))), backgroundColor: inSel ? C.primary : C.lineStrong, opacity: inSel ? 0.55 : 0.45 },
                  ]}
                />
              );
            })}
          </View>
          <View style={styles.ruler} pointerEvents="none">
            {Array.from({ length: 9 }, (_, i) => <View key={i} style={styles.tick} />)}
          </View>
          {w > 0 ? (
            <>
              <View
                {...pans.w.panHandlers}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={t('rangeMove')}
                aria-valuemin={0} aria-valuemax={duration} aria-valuenow={a}
                accessibilityValue={{ text: t('rangeTimes', { a: fmtTime(a), b: fmtTime(b) }) }}
                accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                onAccessibilityAction={(e) => nudge(e.nativeEvent.actionName === 'increment' ? NUDGE : -NUDGE)}
                style={[styles.win, { left: x(a), width: Math.max(2, x(b) - x(a)) }]}
              />
              {showVideo && playing ? <View pointerEvents="none" style={[styles.head, { left: x(now) - 1 }]} /> : null}
              <View {...pans.a.panHandlers} {...accessibleHandle('a')} style={[styles.handle, { left: x(a) - PAD }]}>
                <View style={styles.grip} />
              </View>
              <View {...pans.b.panHandlers} {...accessibleHandle('b')} style={[styles.handle, { left: x(b) - PAD }]}>
                <View style={styles.grip} />
              </View>
            </>
          ) : null}
        </View>
      </View>
      <Row wrap style={{ justifyContent: 'space-between' }}>
        <T v="num" accessibilityLiveRegion="polite">{`${fmtTime(a)}–${fmtTime(b)} · ${t('processingSeconds', { v1: Math.floor(b) - Math.floor(a) })}`}</T>
        <T v="small" muted>{t('rangeTotal', { time: fmtTime(duration) })}</T>
      </Row>
      <Row wrap style={{ gap: S.md }}>
        <Row gap={S.xs}>
          <T v="label" muted>{t('rangeStart')}</T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('rangeEarlier', { edge: t('rangeStart') })}
            onPress={() => nudgePrecise('start', -1)}
            style={({ pressed }) => [styles.stepBtn, pressed && { opacity: 0.7 }]}>
            <T v="smallBold" color={C.ink}>{t('rangeSeconds', { n: '−1' })}</T>
          </Pressable>
          <TextInput
            value={editing === 'start' ? draftText : formatPreciseTime(a)}
            onFocus={() => { setEditing('start'); setDraftText(formatPreciseTime(a)); setTimeError(null); }}
            onChangeText={setDraftText}
            onSubmitEditing={() => commitTime('start')}
            onBlur={() => { if (editing === 'start') commitTime('start'); }}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            placeholderTextColor={C.muted}
            accessibilityLabel={`${t('rangeStart')} (mm:ss)`}
            style={styles.timeInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('rangeLater', { edge: t('rangeStart') })}
            onPress={() => nudgePrecise('start', 1)}
            style={({ pressed }) => [styles.stepBtn, pressed && { opacity: 0.7 }]}>
            <T v="smallBold" color={C.ink}>{t('rangeSeconds', { n: '+1' })}</T>
          </Pressable>
        </Row>
        <Row gap={S.xs}>
          <T v="label" muted>{t('rangeEnd')}</T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('rangeEarlier', { edge: t('rangeEnd') })}
            onPress={() => nudgePrecise('end', -1)}
            style={({ pressed }) => [styles.stepBtn, pressed && { opacity: 0.7 }]}>
            <T v="smallBold" color={C.ink}>{t('rangeSeconds', { n: '−1' })}</T>
          </Pressable>
          <TextInput
            value={editing === 'end' ? draftText : formatPreciseTime(b)}
            onFocus={() => { setEditing('end'); setDraftText(formatPreciseTime(b)); setTimeError(null); }}
            onChangeText={setDraftText}
            onSubmitEditing={() => commitTime('end')}
            onBlur={() => { if (editing === 'end') commitTime('end'); }}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            placeholderTextColor={C.muted}
            accessibilityLabel={`${t('rangeEnd')} (mm:ss)`}
            style={styles.timeInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('rangeLater', { edge: t('rangeEnd') })}
            onPress={() => nudgePrecise('end', 1)}
            style={({ pressed }) => [styles.stepBtn, pressed && { opacity: 0.7 }]}>
            <T v="smallBold" color={C.ink}>{t('rangeSeconds', { n: '+1' })}</T>
          </Pressable>
        </Row>
      </Row>
      {timeError ? <T v="small" color={C.roseInk} accessibilityRole="alert">{t(timeError)}</T> : null}
      <Row wrap>
        <Button kind="ghost" label={t('rangeSeconds', { n: '−5' })} icon="left" onPress={() => nudge(-NUDGE)} accessibilityLabel={t('rangeBack')} />
        <Button kind="ghost" label={t('rangeSeconds', { n: '+5' })} iconRight="right" onPress={() => nudge(NUDGE)} accessibilityLabel={t('rangeForward')} />
        <Button kind="ghost" label={duration > maxSel ? t('rangeMax', { v1: maxSel / 60 }) : t('rangeAll')} disabled={atDefaultRange} onPress={() => change(defaultSel(duration, maxSel))} />
        <Button kind="soft" label={listenLabel} icon={listenIcon} onPress={listen} />
      </Row>
    </View>
  );
}

const makeStyles = (C: Colors, isDark: boolean) => ({
  wave: { height: H, justifyContent: 'center' as const },
  bars: { position: 'absolute' as const, left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, paddingHorizontal: 2 },
  bar: { width: 3, borderRadius: 2 },
  ruler: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, borderBottomWidth: 1, borderColor: C.lineStrong },
  tick: { width: 1, height: 12, backgroundColor: C.lineStrong },
  win: {
    position: 'absolute' as const, top: 0, bottom: 0,
    backgroundColor: isDark ? 'rgba(116,103,255,0.22)' : 'rgba(91,76,240,0.14)',
    borderTopWidth: 2, borderBottomWidth: 2, borderColor: C.primary,
  },
  head: { position: 'absolute' as const, top: 6, bottom: 6, width: 2, borderRadius: 1, backgroundColor: C.primaryInk },
  handle: { position: 'absolute' as const, top: 0, bottom: 0, width: PAD * 2, alignItems: 'center' as const, justifyContent: 'center' as const },
  grip: { width: 8, height: 52, borderRadius: R.pill, backgroundColor: C.primary, borderWidth: 2, borderColor: C.surface },
  stepBtn: {
    minHeight: TOUCH, minWidth: TOUCH, paddingHorizontal: S.sm, borderRadius: R.sm,
    borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center' as const, justifyContent: 'center' as const,
  },
  timeInput: {
    minHeight: TOUCH, minWidth: 68, paddingHorizontal: S.sm, borderRadius: R.sm,
    borderWidth: 1, borderColor: C.lineInput, backgroundColor: C.surface,
    color: C.ink, fontFamily: F.num, fontSize: 14, textAlign: 'center' as const,
  },
});
