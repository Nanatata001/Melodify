import { useEvent, useEventListener } from 'expo';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { useVideoPlayer, type VideoPlayer } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { Button } from '@/components/ui/button';
import { Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { fmtTime } from '@/lib/music';
import { C, R, S } from '@/theme/tokens';
import { clampSel, defaultSel, MAX_SEL, readVideoAspect } from './source-utils';
import { VideoPreview } from './video-preview';

const PAD = 22; // half of the 44px handle, so handles at the edges stay inside the touch area
const H = 96;
const NUDGE = 5;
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

/** Seek a video player. expo-video seeks by assigning currentTime; kept out of the component body. */
function seekVideo(player: VideoPlayer, t: number) {
  try { player.currentTime = t; } catch { /* player released */ }
}
/** Mutable values for gesture callbacks and the player. Changed only through set(); read in handlers. */
class LiveBag {
  w = 0;
  player: ReturnType<typeof createAudioPlayer> | null = null;
  timer: ReturnType<typeof setTimeout> | null = null;
  start: Sel;
  /** the range the video frame last followed, to tell which edge moved */
  shown: Sel;
  constructor(public dur: number, public onChange: (s: Sel) => void, public sel: Sel) {
    this.start = sel;
    this.shown = sel;
  }
  set(patch: Partial<Pick<LiveBag, 'w' | 'dur' | 'onChange' | 'sel' | 'start' | 'shown' | 'player' | 'timer'>>) {
    Object.assign(this, patch);
  }
}

/** Time ruler with draggable selection and a preview: the video picture for clips, else audio. */
export function RangePicker({ uri, duration, sel, onChange, video = false }: {
  uri: string; duration: number; sel: Sel; onChange: (s: Sel) => void; video?: boolean;
}) {
  const [w, setW] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [a, b] = sel;

  // Mutable bag for gesture callbacks and the player: written in effects/handlers, never read in render.
  const [live] = useState(() => new LiveBag(duration, onChange, sel));
  useEffect(() => {
    live.set({ w: w });
    live.set({ dur: duration });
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
          if (kind === 'a') change(clampSel(start[0] + dt, start[1], dur, 'a'));
          else if (kind === 'b') change(clampSel(start[0], start[1] + dt, dur, 'b'));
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
  const step = (kind: 'a' | 'b', d: number) => change(kind === 'a' ? clampSel(a + d, b, duration, 'a') : clampSel(a, b + d, duration, 'b'));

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
  const atDefaultRange = a === 0 && b === defaultSel(duration)[1];

  const accessibleHandle = (kind: 'a' | 'b') => ({
    accessible: true,
    accessibilityRole: 'adjustable' as const,
    accessibilityLabel: kind === 'a' ? 'จุดเริ่ม' : 'จุดจบ',
    accessibilityValue: { text: `${kind === 'a' ? 'เริ่ม' : 'จบ'} ${fmtTime(kind === 'a' ? a : b)}` },
    accessibilityActions: [{ name: 'increment' as const }, { name: 'decrement' as const }],
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) =>
      step(kind, e.nativeEvent.actionName === 'increment' ? 1 : -1),
  });

  const listenLabel = showVideo ? (playing ? 'หยุดวิดีโอ' : 'ดูช่วงนี้') : (playing ? 'หยุดฟัง' : 'ฟังช่วงนี้');
  const listenIcon = playing ? 'pause' : showVideo ? 'play' : 'headphones';

  return (
    <View style={{ gap: S.md }}>
      {showVideo ? (
        <VideoPreview player={vp} aspect={aspect} status={status} playing={playing} now={now} sel={sel} onToggle={listen} />
      ) : null}
      {video && !showVideo ? (
        <T v="small" muted>เปิดภาพวิดีโอนี้ไม่ได้ ยังฟังเสียงและถอดโน้ตได้ตามปกติ</T>
      ) : null}
      <View style={{ paddingHorizontal: PAD }}>
        <View style={styles.wave} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
          <View style={styles.ruler} pointerEvents="none">
            {Array.from({ length: 9 }, (_, i) => <View key={i} style={styles.tick} />)}
          </View>
          {w > 0 ? (
            <>
              <View
                {...pans.w.panHandlers}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel="ย้ายช่วงที่เลือก"
                accessibilityValue={{ text: `${fmtTime(a)} ถึง ${fmtTime(b)}` }}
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
        <T v="num" accessibilityLiveRegion="polite">{`${fmtTime(a)}–${fmtTime(b)} · ${Math.round(b - a)} วินาที`}</T>
        <T v="small" muted>{`ทั้งหมด ${fmtTime(duration)}`}</T>
      </Row>
      <Row wrap>
        <Button kind="ghost" label="−5 วิ" icon="left" onPress={() => nudge(-NUDGE)} accessibilityLabel="เลื่อนช่วงย้อนกลับ 5 วินาที" />
        <Button kind="ghost" label="+5 วิ" iconRight="right" onPress={() => nudge(NUDGE)} accessibilityLabel="เลื่อนช่วงไปข้างหน้า 5 วินาที" />
        <Button kind="ghost" label={duration > MAX_SEL ? `เลือกช่วงแรก ${MAX_SEL / 60} นาที` : 'ทั้งเพลง'} disabled={atDefaultRange} onPress={() => change(defaultSel(duration))} />
        <Button kind="soft" label={listenLabel} icon={listenIcon} onPress={listen} />
      </Row>
    </View>
  );
}

const styles = StyleSheet.create({
  wave: { height: H, justifyContent: 'center' },
  ruler: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: C.lineStrong },
  tick: { width: 1, height: 12, backgroundColor: C.lineStrong },
  win: {
    position: 'absolute', top: 0, bottom: 0, backgroundColor: 'rgba(91,76,240,0.14)',
    borderTopWidth: 2, borderBottomWidth: 2, borderColor: C.primary,
  },
  head: { position: 'absolute', top: 6, bottom: 6, width: 2, borderRadius: 1, backgroundColor: C.primaryInk },
  handle: { position: 'absolute', top: 0, bottom: 0, width: PAD * 2, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 8, height: 52, borderRadius: R.pill, backgroundColor: C.primary, borderWidth: 2, borderColor: C.surface },
});
