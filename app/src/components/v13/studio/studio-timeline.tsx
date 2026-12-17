import { createElement, memo, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import { syntheticPeaks } from '@/lib/v13/audio-engine';
import { useI18n } from '@/lib/v13/i18n';
import { getV13State, patchV13Ui, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioClip, StudioLayer, StudioProject } from '@/types/v13';

import { dragStudioClip, studioEnd, type ClipDrag } from './studio-math';
import { StudioButton, studioPointerX, studioStyles } from './studio-ui';
import { STUDIO_STRINGS } from './strings';

const CHANNELS = { stereo: 'STER', mono: 'MONO', left: 'L', right: 'R' };

type TimelineProps = {
  project: StudioProject; compact: boolean; onSeek: (sec: number) => void;
  onEditLayer: () => void; onEditClip: () => void;
};

export function StudioTimeline({ project, compact, onSeek, onEditLayer, onEditClip }: TimelineProps) {
  const { t } = useI18n();
  const { selectedLayerId, selectedClipId, timelineUnit, zoomPct, clipEdgeMode } = useV13Store((s) => s.ui);
  const headerWidth = compact ? 148 : 224;
  const rowHeight = compact ? 100 : 71;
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
      <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
        <View style={{ minWidth: headerWidth + gridWidth, flexGrow: 1 }}>
          <View style={[styles.row, styles.ruler, { height: rulerHeight }]}>
            <View style={[styles.header, styles.corner, { width: headerWidth }]}>
              <Text style={studioStyles.mono}>TRACKS</Text>
              <Text style={studioStyles.mono}>{tickLabels[timelineUnit]}</Text>
            </View>
            <Pressable accessibilityRole="adjustable" accessibilityLabel={t('playhead')}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={(e) => {
                const delta = e.nativeEvent.actionName === 'increment' ? tickStep : -tickStep;
                onSeek(Math.min(end, Math.max(0, getV13State().transport.currentTimeSec + delta)));
              }}
              onPress={(e) => onSeek(Math.min(end, studioPointerX(e) / pxPerSec))}
              style={{ flex: 1 }}>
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
            </Pressable>
          </View>
          {project.layers.map((layer, index) => (
            <View key={layer.id} style={[styles.row, { height: rowHeight, borderBottomWidth: index === project.layers.length - 1 ? 0 : 1 }]}>
              <View style={[styles.header, { width: headerWidth }, selectedLayerId === layer.id && styles.selectedHeader]}>
                <Pressable accessibilityRole="button" accessibilityLabel={layer.name}
                  accessibilityState={{ selected: selectedLayerId === layer.id }}
                  onPress={() => select(layer.id)} style={styles.trackTitle}>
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
                    onDrag={(edge, dx, dy) => {
                      const to = edge === 'move' ? Math.min(project.layers.length - 1, Math.max(0, index + Math.round(dy / rowHeight))) : index;
                      commitClip(dragStudioClip(clip, clipEdgeMode, edge, dx / pxPerSec), layer.id, project.layers[to].id);
                    }} />
                ))}
              </View>
            </View>
          ))}
          <Playhead offset={headerWidth} scale={pxPerSec} limit={end} />
        </View>
      </ScrollView>
    </View>
  );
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
        height: compact ? 30 : 16, margin: 0, accentColor: T.accent, cursor: 'pointer',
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

function ClipBlock({ clip, layer, scale, compact, mode, selected, onSelect, onEdit, onDrag }: {
  clip: StudioClip; layer: StudioLayer; scale: number; compact: boolean; selected: boolean;
  mode: 'trim' | 'stretch'; onSelect: () => void; onEdit: () => void;
  onDrag: (edge: ClipDrag, dx: number, dy: number) => void;
}) {
  const { t } = useI18n();
  const [draggedClip, setDraggedClip] = useState<StudioClip | null>(null);
  const grab = useRef<{ x: number; y: number; edge: ClipDrag } | null>(null);
  const clipWidth = Math.max(44, clip.duration * scale);
  const width = Math.max(44, (draggedClip ?? clip).duration * scale);
  const showGear = width >= (compact ? 92 : 65);
  const waveWidth = Math.max(16, width - 21);
  const peaks = clip.peaks.length ? clip.peaks : syntheticPeaks(clip.id, 42);
  const barWidth = Math.max(2, Math.min(5, waveWidth / peaks.length));
  const count = Math.min(peaks.length, Math.floor(waveWidth / barWidth));
  return (
    <View style={[styles.clip, {
      left: (draggedClip ?? clip).startSec * scale, width, borderLeftColor: layer.color,
    }, selected && styles.selectedClip, draggedClip && { zIndex: 1 }]}>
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
            <Text numberOfLines={1} style={styles.clipName}>{clip.name}{clip.tag ? ` · ${clip.tag}` : ''}</Text>
            {!compact && width > 155 && <Text style={studioStyles.mono}>{clip.startSec.toFixed(1)}s · {(clip.startSec + clip.duration).toFixed(1)}s</Text>}
          </View>
          {compact && width > 120 && <Text pointerEvents="none" style={studioStyles.mono}>{clip.startSec.toFixed(1)}s · {(clip.startSec + clip.duration).toFixed(1)}s</Text>}
          <Svg width={waveWidth} height={22} pointerEvents="none">
            {Array.from({ length: count }, (_, i) => {
              const peak = peaks[Math.floor(i * peaks.length / count)];
              const height = Math.max(3, Math.min(19, peak * 19));
              return <Rect key={i} x={i * waveWidth / count} y={(22 - height) / 2} width={Math.min(4, waveWidth / count - 1)} height={height}
                rx={1} fill={layer.color} opacity={layer.muted || clip.silenced ? 0.32 : 0.84} />;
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
  trackName: { color: T.text, flex: 1, fontFamily: F.semibold, fontSize: 12 },
  tag: { borderWidth: 1, borderColor: T.border, paddingHorizontal: 4, borderRadius: 4, backgroundColor: T.bgDeep },
  dot: { width: 8, height: 8, borderRadius: 4 },
  trackControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  compactControls: { gap: 0, marginHorizontal: -3 },
  slider: { flex: 1, height: 24, justifyContent: 'center', paddingHorizontal: 2 },
  compactSlider: { flex: 0, height: 30 },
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
});
