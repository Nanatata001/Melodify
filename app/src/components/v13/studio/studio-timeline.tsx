import {
  createElement, memo, useEffect, useEffectEvent, useRef, useState,
  type ChangeEvent, type ComponentRef, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactElement,
} from 'react';
import {
  Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View,
  type GestureResponderEvent, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import { syntheticPeaks } from '@/lib/v13/audio-engine';
import { useI18n } from '@/lib/v13/i18n';
import { getV13State, patchV13Ui, subscribeV13, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T, V13_LAYER_COLORS } from '@/theme/v13-tokens';
import type { StudioClip, StudioLayer, StudioProject } from '@/types/v13';

import { MEDIA_DRAG_TYPE } from './studio-files';
import { dragStudioClip, studioEdges, studioEnd, type ClipDrag } from './studio-math';
import { StudioButton, studioPointerX, studioStyles } from './studio-ui';
import { STUDIO_STRINGS } from './strings';

const CHANNELS = { stereo: 'STER', mono: 'MONO', left: 'L', right: 'R' };

type TimelineProps = {
  project: StudioProject; compact: boolean; onSeek: (sec: number) => void;
  onScrub: (sec: number, done: boolean) => void;
  onDropMedia: (mediaId: string, place: { layerId: string; sec: number }) => void;
  onDropFiles: (files: File[], place: { layerId: string; sec: number }) => void;
  onEditLayer: () => void; onEditClip: () => void;
};

type ColorMenu = { layerId: string; clipId: string; x: number; y: number };

export function StudioTimeline({
  project, compact, onSeek, onScrub, onDropMedia, onDropFiles, onEditLayer, onEditClip,
}: TimelineProps) {
  const { t } = useI18n();
  const { selectedLayerId, selectedClipId, timelineUnit, zoomPct, clipEdgeMode } = useV13Store((s) => s.ui);
  const headerWidth = compact ? 148 : 224;
  const rowHeight = compact ? 116 : 71;
  const rulerHeight = compact ? 44 : 30;
  const pxPerSec = 44 * zoomPct / 100;
  const end = Math.max(16, Math.ceil(studioEnd(project) + 2));
  const gridWidth = Math.max(compact ? 572 : 676, Math.ceil(end * pxPerSec));
  const barSec = 240 / (project.bpm || 108);
  const tickStep = timelineUnit === 'bars' ? barSec : 2;
  const tickStride = Math.max(1, Math.ceil(39 / (tickStep * pxPerSec)), Math.ceil(end / tickStep / 500));

  const select = (layerId: string, clipId: string | null = null) =>
    patchV13Ui({ selectedLayerId: layerId, selectedClipId: clipId });
  const tickLabels = { bars: 'BAR', sec: 'SEC', min: 'MIN' };
  const ruler = useRef<ComponentRef<typeof View>>(null);
  const scrubAt = (e: GestureResponderEvent, done: boolean) => {
    // On web measure against the ruler itself: during a drag the event target can be anything under the mouse.
    const box = Platform.OS === 'web' ? (ruler.current as unknown as HTMLElement | null)?.getBoundingClientRect() : null;
    const x = box ? e.nativeEvent.pageX - window.scrollX - box.left : e.nativeEvent.locationX;
    onScrub(Math.min(end, Math.max(0, x / pxPerSec)), done);
  };
  const scroller = useFollowPlayhead(headerWidth, pxPerSec);
  const [hover, setHover] = useState<{ row: number; sec: number } | null>(null);
  const [menu, setMenu] = useState<ColorMenu | null>(null);

  // Where a dragged file would land: the row under the mouse, snapped to a clip edge or the playhead within 8 px.
  const dropAt = (e: DragEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const row = Math.floor((e.clientY - box.top - rulerHeight) / rowHeight);
    if (row < 0 || row >= project.layers.length) return null;
    const raw = Math.max(0, (e.clientX - box.left - headerWidth) / pxPerSec);
    const snaps = [...studioEdges(project), getV13State().transport.currentTimeSec];
    const near = snaps.reduce((best, s) => Math.abs(s - raw) < Math.abs(best - raw) ? s : best, Infinity);
    return { row, sec: Math.abs(near - raw) * pxPerSec <= 8 ? near : raw };
  };
  const trackDrop = (child: ReactElement) => Platform.OS !== 'web' ? child : createElement('div', {
    style: { display: 'flex', flexGrow: 1 },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      const { types } = e.dataTransfer;
      const at = types.includes(MEDIA_DRAG_TYPE) || types.includes('Files') ? dropAt(e) : null;
      if (!at) return setHover(null);
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setHover((h) => h && h.row === at.row && Math.abs(h.sec - at.sec) < 0.01 ? h : at);
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget as Node)) setHover(null);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      const at = dropAt(e);
      setHover(null);
      if (!at) return;
      e.preventDefault();
      const place = { layerId: project.layers[at.row].id, sec: at.sec };
      const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE);
      if (id) onDropMedia(id, place);
      else if (e.dataTransfer.files.length) onDropFiles(Array.from(e.dataTransfer.files), place);
    },
  }, child);

  const commitClip = (updated: StudioClip, from: string, to: string) => {
    updateActiveV13Project((p) => ({
      ...p, layers: p.layers.map((l) => {
        if (l.id === from) return {
          ...l, clips: l.clips.flatMap((c) => c.id === updated.id ? (l.id === to ? [updated] : []) : [c]),
        };
        return l.id === to ? { ...l, clips: [...l.clips, updated] } : l;
      }),
    }));
    select(to, updated.id);
  };
  return (
    <View style={[studioStyles.panel, styles.card]}>
      <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled {...scroller}>
        {trackDrop(<View style={{ minWidth: headerWidth + gridWidth, flexGrow: 1 }}>
          <View style={[styles.row, styles.ruler, { height: rulerHeight }]}>
            <View style={[styles.header, styles.corner, { width: headerWidth }]}>
              <Text style={studioStyles.mono}>TRACKS</Text>
              <Text style={studioStyles.mono}>{tickLabels[timelineUnit]}</Text>
            </View>
            {/* Click or drag anywhere on the ruler to scrub the playhead, as in Premiere/Audition. */}
            <View ref={ruler} accessible accessibilityRole="adjustable" accessibilityLabel={t('playhead')}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={(e) => {
                const delta = e.nativeEvent.actionName === 'increment' ? tickStep : -tickStep;
                onSeek(Math.min(end, Math.max(0, getV13State().transport.currentTimeSec + delta)));
              }}
              onStartShouldSetResponder={() => true}
              onResponderTerminationRequest={() => false}
              onResponderGrant={(e) => scrubAt(e, false)}
              onResponderMove={(e) => scrubAt(e, false)}
              onResponderRelease={(e) => scrubAt(e, true)}
              onResponderTerminate={(e) => scrubAt(e, true)}
              style={[{ flex: 1 }, Platform.OS === 'web' && styles.scrubCursor]}>
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <LoopStrip scale={pxPerSec} />
                {Array.from({ length: Math.floor(end / (tickStep * tickStride)) + 1 }, (_, i) => {
                  const tick = i * tickStride;
                  const sec = tick * tickStep;
                  const label = timelineUnit === 'bars' ? `B${tick + 1}`
                    : timelineUnit === 'min' ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : `${sec}s`;
                  return <Text key={tick} style={[studioStyles.mono, styles.tick, { left: sec * pxPerSec }]}>{label}</Text>;
                })}
              </View>
            </View>
          </View>
          {project.layers.map((layer, index) => (
            <View key={layer.id} style={[styles.row, { height: rowHeight, borderBottomWidth: index === project.layers.length - 1 ? 0 : 1 }]}>
              <View style={[styles.header, { width: headerWidth }, selectedLayerId === layer.id && styles.selectedHeader]}>
                <Pressable accessibilityRole="button" accessibilityLabel={layer.name}
                  accessibilityState={{ selected: selectedLayerId === layer.id }}
                  onPress={() => select(layer.id)} style={[styles.trackTitle, compact && styles.touchTitle]}>
                  <View style={[styles.dot, { backgroundColor: layer.color }]} />
                  <Text numberOfLines={1} style={styles.trackName}>{layer.name}</Text>
                  {!compact && <Text style={[studioStyles.mono, styles.tag]}>{CHANNELS[layer.channelMode]}</Text>}
                </Pressable>
                <View style={[styles.trackControls, compact && styles.compactControls]}>
                  <StudioButton label={`${t(STUDIO_STRINGS.studioTrackMute)} · ${layer.name}`} icon="M" compact={compact} small active={layer.muted}
                    onPress={() => patchStudioLayer(layer.id, { muted: !layer.muted })} />
                  <StudioButton label={`${t('tagSolo')} · ${layer.name}`} icon="S" compact={compact} small active={layer.solo}
                    onPress={() => patchStudioLayer(layer.id, { solo: !layer.solo })} />
                  <StudioButton label={`${t('studioEditLayer')} · ${layer.name}`} icon="✎" compact={compact} small
                    onPress={() => { select(layer.id); onEditLayer(); }} />
                  {!compact && <VolumeSlider layer={layer} compact={false} />}
                </View>
                {compact && <VolumeSlider layer={layer} compact />}
              </View>
              <View style={[styles.lane, { width: gridWidth }]}>
                <LaneGrid width={gridWidth} spacing={pxPerSec} />
                {layer.clips.map((clip) => (
                  <ClipBlock key={clip.id} clip={clip} layer={layer} scale={pxPerSec} compact={compact}
                    mode={clipEdgeMode}
                    selected={selectedClipId === clip.id && selectedLayerId === layer.id}
                    onSelect={() => select(layer.id, clip.id)}
                    onEdit={() => { select(layer.id, clip.id); onEditClip(); }}
                    onMenu={(x, y) => { select(layer.id, clip.id); setMenu({ layerId: layer.id, clipId: clip.id, x, y }); }}
                    onDrag={(edge, dx, dy) => {
                      const to = edge === 'move' ? Math.min(project.layers.length - 1, Math.max(0, index + Math.round(dy / rowHeight))) : index;
                      commitClip(dragStudioClip(clip, clipEdgeMode, edge, dx / pxPerSec), layer.id, project.layers[to].id);
                    }} />
                ))}
              </View>
            </View>
          ))}
          {hover && (
            <View pointerEvents="none" style={[styles.dropMark, {
              top: rulerHeight + hover.row * rowHeight, height: rowHeight, left: headerWidth + hover.sec * pxPerSec,
            }]} />
          )}
          <Playhead offset={headerWidth} scale={pxPerSec} limit={end} />
        </View>)}
      </ScrollView>
      {menu && <ClipColorMenu project={project} menu={menu} onClose={() => setMenu(null)} />}
    </View>
  );
}

const SWATCHES = [...V13_LAYER_COLORS, '#e58bb8', '#5fc4d0', '#f2f0ea'];

/** Right-click menu on a clip: its label and waveform colours, and its track's colour. */
function ClipColorMenu({ project, menu, onClose }: { project: StudioProject; menu: ColorMenu; onClose: () => void }) {
  const { t } = useI18n();
  const layer = project.layers.find((l) => l.id === menu.layerId);
  const clip = layer?.clips.find((c) => c.id === menu.clipId);
  if (!layer || !clip) return null;
  const patchClip = (patch: Partial<StudioClip>) => updateActiveV13Project((p) => ({
    ...p, layers: p.layers.map((l) => l.id !== layer.id ? l : {
      ...l, clips: l.clips.map((c) => c.id === clip.id ? { ...c, ...patch } : c),
    }),
  }));
  const rows: { label: string; value?: string; set: (color?: string) => void }[] = [
    { label: t('studioColorLabel'), value: clip.labelColor, set: (labelColor) => patchClip({ labelColor }) },
    { label: t('studioColorWave'), value: clip.waveColor, set: (waveColor) => patchClip({ waveColor }) },
    { label: t('studioColorTrack'), value: layer.color, set: (color) => color && patchStudioLayer(layer.id, { color }) },
  ];
  const width = 236;
  const left = typeof window === 'undefined' ? menu.x : Math.min(menu.x, window.innerWidth - width - 8);
  const top = typeof window === 'undefined' ? menu.y : Math.min(menu.y, window.innerHeight - 210);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('btnClose')} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View role="menu" accessibilityLabel={clip.name} style={[styles.menu, { left, top, width }]}>
        <Text numberOfLines={1} style={styles.menuTitle}>{clip.name}</Text>
        {rows.map((row, r) => (
          <View key={row.label} style={styles.menuRow}>
            <Text style={studioStyles.mono}>{row.label}</Text>
            <View style={styles.swatches}>
              {SWATCHES.map((color) => (
                <Pressable key={color} role="menuitem" accessibilityLabel={`${row.label} ${color}`}
                  accessibilityState={{ checked: row.value === color }}
                  onPress={() => row.set(color)}
                  style={[styles.swatch, { backgroundColor: color }, row.value === color && styles.swatchOn]} />
              ))}
              {r < 2 && (
                <Pressable role="menuitem" accessibilityLabel={`${row.label} · ${t('studioColorFollow')}`}
                  accessibilityState={{ checked: !row.value }} onPress={() => row.set(undefined)}
                  style={[styles.swatch, styles.swatchAuto, !row.value && styles.swatchOn]}>
                  <Text style={styles.swatchAutoText}>A</Text>
                </Pressable>
              )}
            </View>
          </View>
        ))}
      </View>
    </Modal>
  );
}

/** Page-scroll follow (Premiere's default): when the playhead leaves the view, jump the view so it is near the left again. */
function useFollowPlayhead(headerWidth: number, pxPerSec: number) {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const view = useRef({ x: 0, width: 0 });
  const follow = useEffectEvent((sec: number) => {
    const { x, width } = view.current;
    const at = headerWidth + sec * pxPerSec;
    if (width && (at > x + width - 24 || at < x + headerWidth)) {
      ref.current?.scrollTo({ x: Math.max(0, at - headerWidth - 40), animated: false });
    }
  });
  useEffect(() => {
    let last = getV13State().transport.currentTimeSec;
    return subscribeV13(() => {
      const sec = getV13State().transport.currentTimeSec;
      if (sec !== last) follow(sec);
      last = sec;
    });
  }, []);
  return {
    ref, scrollEventThrottle: 32,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => { view.current.x = e.nativeEvent.contentOffset.x; },
    onLayout: (e: LayoutChangeEvent) => { view.current.width = e.nativeEvent.layout.width; },
  };
}

export function patchStudioLayer(id: string, patch: Partial<StudioLayer>) {
  updateActiveV13Project((project) => ({
    ...project, layers: project.layers.map((layer) => layer.id === id ? { ...layer, ...patch } : layer),
  }));
}

function VolumeSlider({ layer, compact }: { layer: StudioLayer; compact: boolean }) {
  const { t } = useI18n();
  const [width, setWidth] = useState(1);
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? layer.volume;
  const fromEvent = (e: GestureResponderEvent) =>
    Math.round(Math.max(0, Math.min(1, e.nativeEvent.locationX / width)) * 100) / 100;

  if (Platform.OS === 'web') {
    const commit = (next: number) => {
      if (next !== layer.volume) patchStudioLayer(layer.id, { volume: next });
      setDraft(null);
    };
    return createElement('input', {
      type: 'range', min: 0, max: 1, step: 0.01,
      'aria-label': `${t('lblTrackGain')} · ${layer.name}`,
      value,
      onChange: (e: ChangeEvent<HTMLInputElement>) => setDraft(e.currentTarget.valueAsNumber),
      onPointerUp: (e: PointerEvent<HTMLInputElement>) => commit(e.currentTarget.valueAsNumber),
      onKeyUp: (e: KeyboardEvent<HTMLInputElement>) => commit(e.currentTarget.valueAsNumber),
      onBlur: () => { if (draft !== null) commit(draft); },
      style: {
        minWidth: 0, flex: compact ? undefined : 1, width: compact ? '100%' : undefined,
        height: compact ? 36 : 16, margin: 0, accentColor: T.accent, cursor: 'pointer',
      },
    });
  }
  return (
    <View accessible accessibilityRole="adjustable" accessibilityLabel={`${t('lblTrackGain')} · ${layer.name}`}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => patchStudioLayer(layer.id, {
        volume: Math.max(0, Math.min(1, value + (e.nativeEvent.actionName === 'increment' ? 0.05 : -0.05))),
      })}
      onLayout={(e) => setWidth(Math.max(1, e.nativeEvent.layout.width))}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e) => setDraft(fromEvent(e))}
      onResponderMove={(e) => setDraft(fromEvent(e))}
      onResponderRelease={(e) => {
        const volume = fromEvent(e);
        if (volume !== layer.volume) patchStudioLayer(layer.id, { volume });
        setDraft(null);
      }}
      onResponderTerminate={() => setDraft(null)}
      style={[styles.slider, compact && styles.compactSlider]}
    >
      <View pointerEvents="none" style={styles.sliderTrack}>
        <View style={[styles.sliderFill, { width: `${value * 100}%` }]} />
        <View style={[styles.thumb, { left: value * Math.max(0, width - 14) }]} />
      </View>
    </View>
  );
}

const LaneGrid = memo(function LaneGrid({ width, spacing }: { width: number; spacing: number }) {
  const steps = Math.ceil(width / spacing);
  const stride = Math.max(1, Math.ceil(steps / 500));
  return (
    <Svg width={width} height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
      {Array.from({ length: Math.ceil(steps / stride) }, (_, i) => i * stride * spacing).map((x) =>
        <Line key={x} x1={x} x2={x} y1={0} y2="100%" stroke="#ffffff0a" />)}
    </Svg>
  );
});

function ClipBlock({ clip, layer, scale, compact, mode, selected, onSelect, onEdit, onMenu, onDrag }: {
  clip: StudioClip; layer: StudioLayer; scale: number; compact: boolean; selected: boolean;
  mode: 'trim' | 'stretch'; onSelect: () => void; onEdit: () => void; onMenu: (x: number, y: number) => void;
  onDrag: (edge: ClipDrag, dx: number, dy: number) => void;
}) {
  const { t } = useI18n();
  const [draggedClip, setDraggedClip] = useState<StudioClip | null>(null);
  const grab = useRef<{ x: number; y: number; edge: ClipDrag } | null>(null);
  const box = useRef<ComponentRef<typeof View>>(null);
  const openMenu = useEffectEvent((e: MouseEvent) => {
    e.preventDefault();
    onMenu(e.clientX, e.clientY);
  });
  useEffect(() => {
    // RN-web drops onContextMenu, so listen on the DOM node for right-click.
    const node = Platform.OS === 'web' ? box.current as unknown as HTMLElement | null : null;
    if (!node) return;
    const listener = (e: MouseEvent) => openMenu(e);
    node.addEventListener('contextmenu', listener);
    return () => node.removeEventListener('contextmenu', listener);
  }, []);
  const labelColor = clip.labelColor ?? layer.color;
  const waveColor = clip.waveColor ?? layer.color;
  const clipWidth = Math.max(44, clip.duration * scale);
  const width = Math.max(44, (draggedClip ?? clip).duration * scale);
  const showGear = width >= (compact ? 92 : 65);
  const waveWidth = Math.max(16, width - 21);
  const peaks = clip.peaks.length ? clip.peaks : syntheticPeaks(clip.id, 42);
  // One bar per 3 px; each bar shows the loudest peak in its slice, so short sounds are not skipped.
  const count = Math.max(1, Math.floor(waveWidth / 3));
  return (
    <View ref={box} style={[styles.clip, {
      left: (draggedClip ?? clip).startSec * scale, width, borderLeftColor: labelColor,
    }, clip.labelColor && { backgroundColor: `${clip.labelColor}1f` }, selected && styles.selectedClip, draggedClip && { zIndex: 1 }]}>
      <View style={styles.clipGesture}
        onStartShouldSetResponderCapture={(event) => {
          const x = studioPointerX(event);
          grab.current = {
            x: event.nativeEvent.pageX, y: event.nativeEvent.pageY,
            edge: x < 9 ? 'left' : x > clipWidth - 9 ? 'right' : 'move',
          };
          return false;
        }}
        onMoveShouldSetResponderCapture={(event) => {
          const origin = grab.current;
          return selected && Boolean(origin && Math.hypot(event.nativeEvent.pageX - origin.x, event.nativeEvent.pageY - origin.y) > 6);
        }}
        onResponderMove={(event) => {
          const origin = grab.current;
          if (origin) setDraggedClip(dragStudioClip(clip, mode, origin.edge, (event.nativeEvent.pageX - origin.x) / scale));
        }}
        onResponderRelease={(event) => {
          const origin = grab.current;
          if (origin) onDrag(origin.edge, event.nativeEvent.pageX - origin.x, event.nativeEvent.pageY - origin.y);
          grab.current = null;
          setDraggedClip(null);
        }}
        onResponderTerminate={() => {
          grab.current = null;
          setDraggedClip(null);
        }}>
        <Pressable accessibilityRole="button" accessibilityLabel={clip.name} accessibilityState={{ selected }}
          onPress={onSelect} onLongPress={onEdit} style={styles.clipBody}>
          <View pointerEvents="none" style={[styles.clipHead, showGear && { paddingRight: compact ? 45 : 23 }]}>
            <Text numberOfLines={1} style={[styles.clipName, clip.labelColor && { color: clip.labelColor }]}>{clip.name}{clip.tag ? ` · ${clip.tag}` : ''}</Text>
            {!compact && width > 155 && <Text style={studioStyles.mono}>{clip.startSec.toFixed(1)}s · {(clip.startSec + clip.duration).toFixed(1)}s</Text>}
          </View>
          {compact && width > 120 && <Text pointerEvents="none" style={studioStyles.mono}>{clip.startSec.toFixed(1)}s · {(clip.startSec + clip.duration).toFixed(1)}s</Text>}
          <Svg width={waveWidth} height={22} pointerEvents="none">
            {Array.from({ length: count }, (_, i) => {
              const from = Math.floor(i * peaks.length / count);
              const peak = Math.max(...peaks.slice(from, Math.max(from + 1, Math.floor((i + 1) * peaks.length / count))));
              const height = Math.max(3, Math.min(19, peak * 19));
              return <Rect key={i} x={i * waveWidth / count} y={(22 - height) / 2} width={Math.min(4, waveWidth / count - 1)} height={height}
                rx={1} fill={waveColor} opacity={layer.muted || clip.silenced ? 0.32 : 0.84} />;
            })}
          </Svg>
        </Pressable>
      </View>
      {showGear && <StudioButton label={`${t('btnTrackSettings')} · ${clip.name}`} icon="⚙" compact={compact} small
        onPress={onEdit} style={styles.gear} />}
    </View>
  );
}

function LoopStrip({ scale }: { scale: number }) {
  const { loopOn, loopA, loopB } = useV13Store((s) => s.transport);
  if (!loopOn) return null;
  return <View style={[styles.loop, { left: loopA * scale, width: (loopB - loopA) * scale }]} />;
}

function Playhead({ offset, scale, limit }: { offset: number; scale: number; limit: number }) {
  const sec = useV13Store((s) => s.transport.currentTimeSec);
  return (
    <View pointerEvents="none" style={[styles.playhead, { left: offset + Math.min(limit, sec) * scale }]}>
      <View style={styles.needle} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: T.border },
  ruler: { backgroundColor: '#ffffff0a' },
  header: { paddingHorizontal: 8, justifyContent: 'center', borderRightWidth: 1, borderRightColor: T.border, borderLeftWidth: 2, borderLeftColor: 'transparent' },
  corner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tick: { position: 'absolute', bottom: 0, paddingLeft: 4, borderLeftWidth: 1, borderLeftColor: T.borderStrong },
  selectedHeader: { backgroundColor: '#ffffff0f', borderLeftColor: T.accent },
  trackTitle: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 24 },
  touchTitle: { minHeight: 36 },
  trackName: { color: T.text, flex: 1, fontFamily: F.semibold, fontSize: 12 },
  tag: { borderWidth: 1, borderColor: T.border, paddingHorizontal: 4, borderRadius: 4, backgroundColor: T.bgDeep },
  dot: { width: 8, height: 8, borderRadius: 4 },
  trackControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  compactControls: { gap: 0, marginHorizontal: -3 },
  slider: { flex: 1, height: 24, justifyContent: 'center', paddingHorizontal: 2 },
  compactSlider: { flex: 0, height: 36 },
  sliderTrack: { height: 4, backgroundColor: '#555862', borderRadius: 3 },
  sliderFill: { height: 4, borderRadius: 3, backgroundColor: T.accent },
  thumb: { width: 14, height: 14, borderRadius: 7, top: -5, position: 'absolute', backgroundColor: T.accent },
  lane: { backgroundColor: '#080a0f8f' },
  clip: {
    position: 'absolute', top: 7, bottom: 7, borderRadius: 10, borderWidth: 1, borderLeftWidth: 3,
    borderColor: T.borderStrong, backgroundColor: '#242a3ac7', overflow: 'hidden',
  },
  selectedClip: { borderTopColor: T.accentBorder, borderBottomColor: T.accentBorder, borderRightColor: T.accentBorder, backgroundColor: '#3a342a' },
  clipGesture: { flex: 1 },
  clipBody: { flex: 1, paddingHorizontal: 8, paddingVertical: 4, justifyContent: 'center', gap: 2 },
  clipHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  clipName: { fontFamily: F.semibold, color: T.text, fontSize: 11.5, flex: 1 },
  gear: { position: 'absolute', right: 4, top: 3 },
  playhead: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: T.accent },
  needle: { left: -4, width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: T.accent },
  loop: { position: 'absolute', top: 0, bottom: 0, backgroundColor: T.accentSoft },
  scrubCursor: { cursor: 'pointer' },
  dropMark: { position: 'absolute', width: 2, marginLeft: -1, backgroundColor: T.accent, opacity: 0.9 },
  menu: {
    position: 'absolute', padding: 10, gap: 8, borderRadius: 12, borderWidth: 1, borderColor: T.borderStrong,
    backgroundColor: T.bgDeep, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 18, elevation: 12,
  },
  menuTitle: { color: T.text, fontFamily: F.bold, fontSize: 13 },
  menuRow: { gap: 5 },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  swatch: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: T.text },
  swatchAuto: { backgroundColor: T.glass1, alignItems: 'center', justifyContent: 'center', borderColor: T.border },
  swatchAutoText: { color: T.text2, fontFamily: F.bold, fontSize: 10 },
});
