/**
 * Timeline strip: bar ticks, loop range with draggable A/B handles, and the playhead.
 * Tap the strip to move the playhead. Handles snap to half beats; screen readers adjust them
 * with increment/decrement (the transport also has visible ±½ buttons).
 */
import { useEffect, useState } from 'react';
import { PanResponder, Platform, StyleSheet, View, type PanResponderInstance, type ViewStyle } from 'react-native';

import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { useHead, type HeadStore, type Loop } from '@/lib/player';
import { F, shadowsFor, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles, type Colors } from '@/theme/use-theme';

const H = 44;
const snap = (v: number) => Math.round(v * 2) / 2;

export function barBeatText(beat: number) {
  const bar = Math.floor(beat / 4) + 1;
  const k = (beat % 4) + 1;
  return `ห้อง ${bar} จังหวะ ${Number.isInteger(k) ? k : k.toFixed(1)}`;
}

type Props = {
  totalBeats: number;
  bars: number;
  head: HeadStore;
  loop: Loop;
  showHandles: boolean;
  /** Optional normalized 0..1 amplitude/note-activity bins across 0..totalBeats */
  waveform?: readonly number[];
  onSeek: (beat: number) => void;
  /** commit a new loop range (called on release / accessibility action) */
  onLoopChange: (a: number, b: number) => void;
};

type WebKeyEvent = { key: string; shiftKey?: boolean; preventDefault?: () => void };

function webFocusRing(active: boolean, focusColor: string): ViewStyle | undefined {
  if (Platform.OS === 'web' && active) {
    return { outlineWidth: 2, outlineColor: focusColor, outlineStyle: 'solid', outlineOffset: 2 } as ViewStyle;
  }
  return undefined;
}

export function Timeline({ totalBeats, bars, head, loop, showHandles, waveform, onSeek, onLoopChange }: Props) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { isCompact } = useLayout();
  const handleSize = isCompact ? TOUCH : 32;
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const [focused, setFocused] = useState<'a' | 'b' | 'scrub' | null>(null);
  const a = drag?.a ?? loop.a;
  const b = drag?.b ?? loop.b;
  const x = (beat: number) => (width * beat) / Math.max(1, totalBeats);

  const [responders] = useState(() => createHandles(setDrag));
  const [scrubAt, setScrubAt] = useState<number | null>(null);
  const [{ pan: scrubPan, attach: attachStrip, update: updateScrub }] = useState(() => createScrub(setScrubAt));
  useEffect(() => {
    responders.update({ width, totalBeats, loop, onLoopChange });
    updateScrub({ width, totalBeats, onSeek });
  });

  const nudge = (which: 'a' | 'b', d: number) => {
    if (which === 'a') onLoopChange(Math.max(0, Math.min(loop.a + d, loop.b - 0.5)), loop.b);
    else onLoopChange(loop.a, Math.min(totalBeats, Math.max(loop.b + d, loop.a + 0.5)));
  };

  const onHandleKeyDown = (which: 'a' | 'b', e: WebKeyEvent) => {
    const step = e.shiftKey ? 4 : 0.5;
    if (e.key === 'ArrowLeft') {
      e.preventDefault?.();
      nudge(which, -step);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault?.();
      nudge(which, step);
    } else if (e.key === 'Home') {
      e.preventDefault?.();
      if (which === 'a') onLoopChange(0, loop.b);
      else onLoopChange(loop.a, Math.min(totalBeats, loop.a + 0.5));
    } else if (e.key === 'End') {
      e.preventDefault?.();
      if (which === 'a') onLoopChange(Math.max(0, loop.b - 0.5), loop.b);
      else onLoopChange(loop.a, totalBeats);
    }
  };

  const onScrubKeyDown = (e: WebKeyEvent) => {
    const s = head.get();
    const cur = s.playing ? s.head : s.beat;
    const step = e.shiftKey ? 4 : 0.5;
    if (e.key === 'ArrowLeft') {
      e.preventDefault?.();
      onSeek(Math.max(0, snap(cur - step)));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault?.();
      onSeek(Math.min(totalBeats, snap(cur + step)));
    } else if (e.key === 'Home') {
      e.preventDefault?.();
      onSeek(0);
    } else if (e.key === 'End') {
      e.preventDefault?.();
      onSeek(totalBeats);
    }
  };

  const webA11y = (target: 'a' | 'b' | 'scrub', onKeyDown: (e: WebKeyEvent) => void): Record<string, unknown> =>
    Platform.OS === 'web'
      ? {
          tabIndex: 0,
          onKeyDown,
          onFocus: () => setFocused(target),
          onBlur: () => setFocused((cur) => (cur === target ? null : cur)),
        }
      : {};

  const handle = (which: 'a' | 'b') => {
    const v = which === 'a' ? a : b;
    return (
      <View
        key={which}
        {...responders[which].panHandlers}
        {...webA11y(which, (e) => onHandleKeyDown(which, e))}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={which === 'a' ? 'จุดเริ่มวน' : 'จุดจบวน'}
        accessibilityValue={{ min: 0, max: totalBeats, now: v, text: which === 'a' ? barBeatText(v) : `ถึงห้อง ${Math.ceil(v / 4)}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(ev) => nudge(which, ev.nativeEvent.actionName === 'increment' ? 0.5 : -0.5)}
        hitSlop={8}
        style={[
          styles.handle,
          {
            width: handleSize,
            height: handleSize,
            top: (H - handleSize) / 2,
            left: Math.max(0, Math.min(width - handleSize, x(v) - handleSize / 2)),
          },
          webFocusRing(focused === which, C.focus),
        ]}>
        <T style={styles.handleTxt}>{which.toUpperCase()}</T>
      </View>
    );
  };

  return (
    <View style={styles.tl} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {/* Tap or drag along the strip to move; the position is applied when the finger lifts. */}
      <View
        ref={attachStrip}
        {...scrubPan.panHandlers}
        {...webA11y('scrub', onScrubKeyDown)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="เลื่อนตำแหน่งเล่น"
        style={[StyleSheet.absoluteFill, webFocusRing(focused === 'scrub', C.focus)]}>
        <View style={styles.track} pointerEvents="none" />
        {waveform && waveform.length > 0 && width > 0 ? (
          <View style={styles.wave} pointerEvents="none">
            {waveform.map((raw, i) => {
              const v = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
              const active = v > 0.12;
              const beatPos = ((i + 0.5) / waveform.length) * totalBeats;
              const inLoop = loop.on && beatPos >= a && beatPos <= b;
              const barH = active ? Math.max(3, Math.round(3 + v * 21)) : 3;
              const barW = Math.max(1.5, Math.min(3, (width / waveform.length) * 0.55));
              const bg = !active ? C.lineStrong : inLoop ? C.mint : C.primary;
              const opacity = !active ? 0.45 : inLoop ? 0.72 : 0.38;
              return (
                <View
                  key={i}
                  style={[
                    styles.waveBar,
                    {
                      width: barW,
                      height: barH,
                      backgroundColor: bg,
                      opacity,
                    },
                  ]}
                />
              );
            })}
          </View>
        ) : null}
        <View style={styles.ticks} pointerEvents="none">
          {Array.from({ length: bars }, (_, i) => <View key={i} style={[styles.tick, { left: x(i * 4) }]} />)}
        </View>
      </View>
      {width ? (
        <View pointerEvents="none" style={[styles.loop, !loop.on && styles.loopOff, { left: x(a), width: Math.max(2, x(b) - x(a)) }]} />
      ) : null}
      {width ? <Playhead head={head} x={x} at={scrubAt} style={styles.ph} /> : null}
      {width && showHandles ? [handle('a'), handle('b')] : null}
    </View>
  );
}

type Live = { width: number; totalBeats: number; loop: Loop; onLoopChange: (a: number, b: number) => void };

/** A/B drag handlers; they read the latest props through `update` (called after each render). */
function createHandles(setDrag: (d: { a: number; b: number } | null) => void) {
  let live: Live = { width: 0, totalBeats: 1, loop: { on: false, a: 0, b: 4 }, onLoopChange: () => {} };
  const make = (which: 'a' | 'b'): PanResponderInstance => {
    let start = { a: 0, b: 0 };
    let cur = { a: 0, b: 0 };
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
        const d = (g.dx / Math.max(1, live.width)) * live.totalBeats;
        const next = { ...start };
        if (which === 'a') next.a = Math.max(0, Math.min(snap(start.a + d), start.b - 0.5));
        else next.b = Math.min(live.totalBeats, Math.max(snap(start.b + d), start.a + 0.5));
        cur = next;
        setDrag(next);
      },
      onPanResponderRelease: () => {
        setDrag(null);
        if (cur.a !== start.a || cur.b !== start.b) live.onLoopChange(cur.a, cur.b);
      },
      onPanResponderTerminate: () => setDrag(null),
    });
  };
  return {
    a: make('a'),
    b: make('b'),
    update: (next: Live) => {
      live = next;
    },
  };
}

function Playhead({ head, x, at: dragging, style }: { head: HeadStore; x: (beat: number) => number; at: number | null; style: ViewStyle }) {
  const at = useHead(head, (s) => (s.playing ? s.head : s.beat));
  const beat = dragging ?? at;
  return <View pointerEvents="none" style={[style, { left: x(Number.isFinite(beat) ? beat : 0) - 1.5 }]} />;
}

type Measurable = {
  measure: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void;
  getBoundingClientRect?: () => { left: number };
};
type ScrubLive = { width: number; totalBeats: number; onSeek: (beat: number) => void };

/**
 * Tap/drag-to-seek on the strip. Positions come from page coordinates measured from the strip
 * itself, so a touch that lands on a child element (tick, track) can't produce NaN on web.
 */
function createScrub(setAt: (beat: number | null) => void) {
  let live: ScrubLive = { width: 0, totalBeats: 1, onSeek: () => {} };
  let el: Measurable | null = null;
  let left = Number.NaN;
  let last: number | null = null;
  const beatAt = (pageX: number) => {
    if (!live.width || !Number.isFinite(left) || !Number.isFinite(pageX)) return null;
    const b = snap(((pageX - left) / live.width) * live.totalBeats);
    return Number.isFinite(b) ? Math.max(0, Math.min(live.totalBeats, b)) : null;
  };
  const show = (pageX: number) => {
    const b = beatAt(pageX);
    if (b !== null) {
      last = b;
      setAt(b);
    }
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
        return;
      }
      el?.measure((_x, _y, _w, _h, pageLeft) => {
        left = pageLeft;
        show(px);
      });
    },
    onPanResponderMove: (_e, g) => show(g.moveX),
    onPanResponderRelease: () => {
      if (last !== null) live.onSeek(last);
      last = null;
      setAt(null);
    },
    onPanResponderTerminate: () => {
      last = null;
      setAt(null);
    },
  });
  return {
    pan,
    attach: (v: unknown) => {
      el = v && typeof (v as Measurable).measure === 'function' ? (v as Measurable) : null;
    },
    update: (next: ScrubLive) => {
      live = next;
    },
  };
}

const makeStyles = (C: Colors, isDark: boolean) => ({
  tl: { flex: 1, height: H, minWidth: 120 },
  track: { position: 'absolute' as const, left: 0, right: 0, top: 18, height: 8, borderRadius: 99, backgroundColor: C.surface2 },
  wave: {
    position: 'absolute' as const, left: 0, right: 0, top: 10, height: 24,
    flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const,
  },
  waveBar: { borderRadius: 2 },
  ticks: { position: 'absolute' as const, left: 0, right: 0, top: 14, height: 16 },
  tick: { position: 'absolute' as const, top: 0, bottom: 0, width: 1, backgroundColor: C.lineStrong },
  loop: {
    position: 'absolute' as const, top: 12, height: 20, borderRadius: 6, borderWidth: 2, borderColor: C.mint,
    backgroundColor: isDark ? 'rgba(52, 211, 153, 0.22)' : 'rgba(52, 201, 165, 0.25)',
  },
  loopOff: { backgroundColor: 'transparent', borderStyle: 'dashed' as const, borderColor: C.lineStrong },
  ph: { position: 'absolute' as const, top: 4, bottom: 4, width: 3, borderRadius: 2, backgroundColor: C.primary },
  handle: {
    position: 'absolute' as const, borderRadius: 9, borderWidth: 2.5, borderColor: C.surface,
    backgroundColor: C.mintInk, alignItems: 'center' as const, justifyContent: 'center' as const, ...shadowsFor(isDark).shadow2,
  },
  handleTxt: { fontFamily: F.numBold, fontSize: 12, lineHeight: 16, color: isDark ? C.bg : C.onPrimary },
});
