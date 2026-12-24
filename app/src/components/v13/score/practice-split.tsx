/** A workspace (Practice score, Studio) and its reference video as two panes with a draggable divider. */
import { useEffect, useState, type ReactNode } from 'react';
import { PanResponder, Platform, StyleSheet, View, type KeyDownEvent, type ViewStyle } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { patchV13Prefs, useV13Store } from '@/state/v13-store';
import { V13_DARK as T } from '@/theme/v13-tokens';

/** Which saved ratio the divider sets. */
type SplitPref = 'practiceSplit' | 'studioSplit';

const HIT = 36;
const STEP = 0.05;
// VideoDock's card padding + title row around the picture.
const DOCK_CHROME = 64;
const MIN = { row: { video: 240, score: 320 }, column: { video: 160, score: 200 } };

/** Video pane size in px for a ratio, kept inside both panes' minimums. */
export function splitSize(ratio: number, total: number, vertical: boolean): number {
  const min = MIN[vertical ? 'column' : 'row'];
  const max = total - HIT - min.score;
  return Math.max(0, Math.round(Math.max(Math.min(min.video, max), Math.min(max, ratio * total))));
}

/** Divider drag handlers; they read the latest layout through `update` (called after each render). */
function createPan(pref: SplitPref, setDrag: (ratio: number | null) => void) {
  let live = { size: 0, total: 0, vertical: false };
  let start = 0;
  let next = 0;
  // web: a mouse drag would otherwise select the score text it crosses
  const selectable = (on: boolean) => {
    if (Platform.OS === 'web') document.body.style.userSelect = on ? '' : 'none';
  };
  const end = () => { selectable(true); setDrag(null); };
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { start = live.size; next = start; selectable(false); },
    onPanResponderMove: (_e, g) => {
      const all = Math.max(1, live.total);
      // video is on top in a column and on the right in a row
      next = splitSize((start + (live.vertical ? g.dy : -g.dx)) / all, live.total, live.vertical);
      setDrag(next / all);
    },
    onPanResponderRelease: () => {
      end();
      if (next !== start) patchV13Prefs({ [pref]: next / Math.max(1, live.total) });
    },
    onPanResponderTerminate: end,
  });
  return { responder, update: (value: typeof live) => { live = value; } };
}

export function PracticeSplit({ vertical, pref = 'practiceSplit', video, children }: {
  vertical: boolean;
  pref?: SplitPref;
  /** renders the video pane for the given picture height; null = no pane, with `children` kept mounted */
  video: ((height: number) => ReactNode) | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  // Restored from storage, so guard against a bad value.
  const ratio = useV13Store((s) => (Number.isFinite(s.prefs[pref]) ? s.prefs[pref]! : pref === 'studioSplit' && !vertical ? 0.3 : 0.4));
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<number | null>(null);
  const total = vertical ? box.height : box.width;
  const size = total ? splitSize(drag ?? ratio, total, vertical) : 0;
  const [pan] = useState(() => createPan(pref, setDrag));
  useEffect(() => { pan.update({ size, total, vertical }); });

  const nudge = (d: number) => {
    if (!total) return;
    patchV13Prefs({ [pref]: splitSize(size / total + d, total, vertical) / total });
  };
  const onKeyDown = (e: KeyDownEvent) => {
    const { key } = e.nativeEvent;
    const grow = vertical ? 'ArrowDown' : 'ArrowLeft';
    if (key !== grow && key !== (vertical ? 'ArrowUp' : 'ArrowRight')) return;
    e.preventDefault();
    nudge(key === grow ? STEP : -STEP);
  };

  const pct = total ? Math.round((size / total) * 100) : 0;
  const divider = video && (
    <View
      {...pan.responder.panHandlers}
      onKeyDown={onKeyDown}
      testID="practice-split-divider"
      accessible
      focusable
      accessibilityRole="adjustable"
      accessibilityLabel={t('practiceSplitLabel')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => nudge(e.nativeEvent.actionName === 'increment' ? STEP : -STEP)}
      style={[styles.divider, vertical ? styles.dividerColumn : styles.dividerRow,
        Platform.OS === 'web' && ({ cursor: vertical ? 'row-resize' : 'col-resize' } as unknown as ViewStyle)]}
    >
      <View style={[styles.grip, vertical ? styles.gripColumn : styles.gripRow, drag !== null && styles.gripActive]} />
    </View>
  );
  const pane = video && (
    <View style={[styles.video, vertical ? [styles.videoColumn, { height: size }] : [styles.videoRow, { width: size }]]}>
      {size > 0 && video(Math.max(80, (vertical ? size - 8 : box.height - 24) - DOCK_CHROME))}
    </View>
  );

  return (
    <View
      style={[styles.split, vertical && styles.column]}
      onLayout={(e) => setBox({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
    >
      {vertical && pane}
      {vertical && divider}
      <View style={styles.score}>{children}</View>
      {!vertical && divider}
      {!vertical && pane}
    </View>
  );
}

const styles = StyleSheet.create({
  split: { flex: 1, flexDirection: 'row' },
  column: { flexDirection: 'column' },
  score: { flex: 1, minWidth: 0, minHeight: 0 },
  video: { overflow: 'hidden' },
  videoRow: { paddingVertical: 12, paddingRight: 12 },
  videoColumn: { paddingHorizontal: 12, paddingTop: 8 },
  divider: { alignItems: 'center', justifyContent: 'center' },
  dividerRow: { width: HIT },
  dividerColumn: { height: HIT },
  grip: { borderRadius: 2, backgroundColor: T.borderStrong },
  gripRow: { width: 4, height: 48 },
  gripColumn: { width: 48, height: 4 },
  gripActive: { backgroundColor: T.accent },
});
