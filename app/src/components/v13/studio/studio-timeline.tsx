/**
 * Melody Studio v1.3 — Multi-Layer Studio Timeline (React Native SVG)
 *
 * Features:
 * - Multiple layers with color bar, Mute / Solo / Volume / Delete layer (×) button
 * - Waveform clips rendered with react-native-svg
 * - Clip selection, move clip up/down layer, nudge startSec, trim / stretch + stretch reset
 * - Timeline ruler scrubbing + A-B Loop indicator + Zoom (bars | sec | min)
 */
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { syntheticPeaks, v13AudioEngine } from '@/lib/v13/audio-engine';
import {
  addV13Layer,
  patchV13Transport,
  patchV13Ui,
  removeV13Layer,
  updateActiveV13Project,
  useV13Store,
} from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_RADIUS, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { StudioClip, StudioLayer, StudioProject, TimelineUnit } from '@/types/v13';

export interface StudioTimelineProps {
  project: StudioProject;
  onRequestTranscribeClip?: (clip: StudioClip, layer: StudioLayer) => void;
}

const UNITS: { id: TimelineUnit; label: string }[] = [
  { id: 'bars', label: 'ห้อง (Bars)' },
  { id: 'sec', label: 'วินาที' },
  { id: 'min', label: 'นาที' },
];

export function StudioTimeline({ project, onRequestTranscribeClip }: StudioTimelineProps) {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const transport = useV13Store((s) => s.transport);
  const ui = useV13Store((s) => s.ui);

  const pxPerSec = Math.max(18, Math.round(36 * (ui.zoomPct / 100)));
  const maxClipEnd = project.layers.reduce(
    (acc, l) => l.clips.reduce((m, c) => Math.max(m, c.startSec + c.duration), acc),
    16,
  );
  const totalSec = Math.max(20, Math.ceil(maxClipEnd + 4));
  const trackWidth = Math.max(520, totalSec * pxPerSec);
  const barSec = (60 / (project.bpm || 112)) * 4;
  const tickStepSec = ui.timelineUnit === 'bars' ? barSec : 2;
  const tickCount = Math.ceil(totalSec / tickStepSec);

  const toggleMute = (layerId: string) => {
    updateActiveV13Project((p) => ({
      ...p,
      layers: p.layers.map((l) => (l.id === layerId ? { ...l, muted: !l.muted } : l)),
    }));
  };

  const toggleSolo = (layerId: string) => {
    updateActiveV13Project((p) => ({
      ...p,
      layers: p.layers.map((l) => (l.id === layerId ? { ...l, solo: !l.solo } : l)),
    }));
  };

  const moveClipLayer = (layerIdx: number, clip: StudioClip, dir: -1 | 1) => {
    const targetIdx = layerIdx + dir;
    if (targetIdx < 0 || targetIdx >= project.layers.length) return;
    updateActiveV13Project((p) => {
      const next = p.layers.map((l) => ({ ...l, clips: [...l.clips] }));
      next[layerIdx].clips = next[layerIdx].clips.filter((c) => c.id !== clip.id);
      next[targetIdx].clips.push(clip);
      return { ...p, layers: next };
    });
    patchV13Ui({ selectedLayerId: project.layers[targetIdx].id, selectedClipId: clip.id });
  };

  const updateSelectedClip = (patch: Partial<StudioClip>) => {
    if (!ui.selectedLayerId || !ui.selectedClipId) return;
    updateActiveV13Project((p) => ({
      ...p,
      layers: p.layers.map((l) =>
        l.id === ui.selectedLayerId
          ? {
              ...l,
              clips: l.clips.map((c) => (c.id === ui.selectedClipId ? { ...c, ...patch } : c)),
            }
          : l,
      ),
    }));
  };

  const deleteSelectedClip = () => {
    if (!ui.selectedLayerId || !ui.selectedClipId) return;
    updateActiveV13Project((p) => ({
      ...p,
      layers: p.layers.map((l) =>
        l.id === ui.selectedLayerId
          ? { ...l, clips: l.clips.filter((c) => c.id !== ui.selectedClipId) }
          : l,
      ),
    }));
    patchV13Ui({ selectedClipId: null });
  };

  const selectedLayerIdx = project.layers.findIndex((l) => l.id === ui.selectedLayerId);
  const selectedLayer = selectedLayerIdx >= 0 ? project.layers[selectedLayerIdx] : null;
  const selectedClip = selectedLayer?.clips.find((c) => c.id === ui.selectedClipId) ?? null;

  const scrubTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(totalSec, sec));
    void v13AudioEngine.seek(clamped);
    patchV13Transport({ currentTimeSec: clamped });
  };

  return (
    <GlassCard padding="md" style={styles.container}>
      {/* Toolbar */}
      <View style={styles.toolbar}>
        <GlassButton
          variant="primary"
          size="sm"
          label="+ เพิ่มแทร็ก"
          onPress={() => addV13Layer()}
        />
        <View style={styles.unitGroup}>
          {UNITS.map((u) => (
            <GlassPill
              key={u.id}
              label={u.label}
              active={ui.timelineUnit === u.id}
              onPress={() => patchV13Ui({ timelineUnit: u.id })}
            />
          ))}
        </View>
        <View style={styles.zoomGroup}>
          <GlassButton
            variant="ghost"
            size="sm"
            label="- ซูม"
            onPress={() => patchV13Ui({ zoomPct: Math.max(50, ui.zoomPct - 25) })}
          />
          <GlassBadge label={`${ui.zoomPct}%`} tone="neutral" />
          <GlassButton
            variant="ghost"
            size="sm"
            label="+ ซูม"
            onPress={() => patchV13Ui({ zoomPct: Math.min(250, ui.zoomPct + 25) })}
          />
        </View>
      </View>

      {/* Interactive Ruler + Layers */}
      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={{ width: trackWidth + 170 }}>
          {/* Ruler Row */}
          <View style={[styles.rulerRow, { borderBottomColor: T.border }]}>
            <View style={styles.trackHeaderCol}>
              <Text style={[styles.rulerLabel, { color: T.text3 }]}>
                {`Playhead: ${transport.currentTimeSec.toFixed(1)}s`}
              </Text>
            </View>
            <View style={[styles.rulerTrack, { width: trackWidth }]}>
              {/* A-B Loop Highlight */}
              {transport.loopOn ? (
                <View
                  style={[
                    styles.loopOverlay,
                    {
                      left: transport.loopA * pxPerSec,
                      width: Math.max(8, (transport.loopB - transport.loopA) * pxPerSec),
                      backgroundColor: T.accentSoft,
                      borderColor: T.accentBorder,
                    },
                  ]}
                />
              ) : null}

              {/* Clickable BPM-synced bar or 2-second ruler ticks */}
              {Array.from({ length: tickCount }).map((_, i) => {
                const sec = i * tickStepSec;
                const roundedSec = Math.round(sec);
                const label =
                  ui.timelineUnit === 'bars'
                    ? `B${i + 1}`
                    : ui.timelineUnit === 'min'
                      ? `${Math.floor(roundedSec / 60)}:${String(roundedSec % 60).padStart(2, '0')}`
                      : `${roundedSec}s`;
                return (
                  <Pressable
                    key={`tick-${i}`}
                    onPress={() => scrubTo(sec)}
                    style={[styles.tickBtn, { left: sec * pxPerSec, width: pxPerSec * tickStepSec }]}
                  >
                    <Text style={[styles.tickText, { color: T.text3 }]}>{label}</Text>
                  </Pressable>
                );
              })}

              {/* Playhead Needle */}
              <View
                pointerEvents="none"
                style={[
                  styles.playheadNeedle,
                  { left: transport.currentTimeSec * pxPerSec, backgroundColor: T.accent },
                ]}
              />
            </View>
          </View>

          {/* Layers */}
          {project.layers.map((layer, layerIdx) => {
            const isLayerSelected = ui.selectedLayerId === layer.id;
            return (
              <View
                key={layer.id}
                style={[
                  styles.layerRow,
                  {
                    borderBottomColor: T.border,
                    backgroundColor: isLayerSelected ? T.glass2 : 'transparent',
                  },
                ]}
              >
                {/* Left Track Header */}
                <Pressable
                  onPress={() => patchV13Ui({ selectedLayerId: layer.id })}
                  style={[styles.trackHeaderCol, { borderRightColor: T.border }]}
                >
                  <View style={styles.layerTitleRow}>
                    <View style={[styles.colorDot, { backgroundColor: layer.color }]} />
                    <Text numberOfLines={1} style={[styles.layerName, { color: T.text }]}>
                      {layer.name}
                    </Text>
                    {project.layers.length > 1 ? (
                      <Pressable
                        accessibilityLabel={`ลบแทร็ก ${layer.name}`}
                        hitSlop={8}
                        onPress={() => removeV13Layer(layer.id)}
                        style={styles.deleteLayerBtn}
                      >
                        <Text style={[styles.deleteLayerText, { color: T.danger }]}>×</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={styles.layerControls}>
                    <GlassPill label="M" active={layer.muted} onPress={() => toggleMute(layer.id)} />
                    <GlassPill label="S" active={layer.solo} onPress={() => toggleSolo(layer.id)} />
                  </View>
                </Pressable>

                {/* Right Clips Lane */}
                <View style={[styles.clipsLane, { width: trackWidth }]}>
                  {layer.clips.map((clip) => {
                    const left = clip.startSec * pxPerSec;
                    const width = Math.max(44, clip.duration * pxPerSec);
                    const isClipSelected = ui.selectedClipId === clip.id;
                    const peaks = clip.peaks.length ? clip.peaks : syntheticPeaks(clip.id, 36);

                    return (
                      <Pressable
                        key={clip.id}
                        onPress={() =>
                          patchV13Ui({ selectedLayerId: layer.id, selectedClipId: clip.id })
                        }
                        style={[
                          styles.clipBox,
                          {
                            left,
                            width,
                            backgroundColor: isClipSelected ? T.accentSoft : T.glass3,
                            borderColor: isClipSelected ? T.accent : layer.color,
                          },
                        ]}
                      >
                        <Text numberOfLines={1} style={[styles.clipName, { color: T.text }]}>
                          {`${clip.name}${clip.stretchRate !== 1 ? ` (${clip.stretchRate.toFixed(2)}×)` : ''}`}
                        </Text>
                        <Svg width={width - 8} height={28}>
                          {peaks.map((pk, idx) => {
                            const x = (idx / Math.max(1, peaks.length)) * (width - 8);
                            const h = Math.max(3, pk * 24);
                            return (
                              <Rect
                                key={idx}
                                x={x}
                                y={14 - h / 2}
                                width={Math.max(1.5, (width - 8) / peaks.length - 1)}
                                height={h}
                                rx={1}
                                fill={layer.color}
                                opacity={layer.muted ? 0.3 : 0.85}
                              />
                            );
                          })}
                          <Line x1={0} y1={14} x2={width - 8} y2={14} stroke={T.border} strokeWidth={0.5} />
                        </Svg>
                      </Pressable>
                    );
                  })}

                  {/* Vertical playhead line across lane */}
                  <View
                    pointerEvents="none"
                    style={[
                      styles.playheadNeedle,
                      { left: transport.currentTimeSec * pxPerSec, backgroundColor: T.accent },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>

      {/* Selected Clip Controls */}
      {selectedClip && selectedLayer ? (
        <View style={[styles.clipInspector, { borderTopColor: T.border }]}>
          <Text style={[styles.inspectorTitle, { color: T.accent }]}>
            {`คลิปที่เลือก: ${selectedClip.name} (${selectedClip.startSec.toFixed(1)}s · ยาว ${selectedClip.duration.toFixed(1)}s)`}
          </Text>
          <View style={styles.inspectorActions}>
            <GlassButton
              variant="primary"
              size="sm"
              label="ถอดโน้ตจากคลิปนี้"
              onPress={() => onRequestTranscribeClip?.(selectedClip, selectedLayer)}
            />
            <GlassButton
              variant="ghost"
              size="sm"
              label="← เลื่อนซ้าย"
              onPress={() =>
                updateSelectedClip({ startSec: Math.max(0, Number((selectedClip.startSec - 0.5).toFixed(2))) })
              }
            />
            <GlassButton
              variant="ghost"
              size="sm"
              label="เลื่อนขวา →"
              onPress={() =>
                updateSelectedClip({ startSec: Number((selectedClip.startSec + 0.5).toFixed(2)) })
              }
            />
            <GlassButton
              variant="ghost"
              size="sm"
              label="ย้ายขึ้น"
              disabled={selectedLayerIdx <= 0}
              onPress={() => moveClipLayer(selectedLayerIdx, selectedClip, -1)}
            />
            <GlassButton
              variant="ghost"
              size="sm"
              label="ย้ายลง"
              disabled={selectedLayerIdx >= project.layers.length - 1}
              onPress={() => moveClipLayer(selectedLayerIdx, selectedClip, 1)}
            />
            <GlassButton
              variant="ghost"
              size="sm"
              label="รีเซ็ต Stretch"
              disabled={selectedClip.stretchRate === 1}
              onPress={() => updateSelectedClip({ stretchRate: 1 })}
            />
            <GlassButton variant="danger" size="sm" label="ลบคลิป" onPress={deleteSelectedClip} />
          </View>
        </View>
      ) : null}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: V13_SPACE.sm,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: V13_SPACE.xs,
  },
  unitGroup: {
    flexDirection: 'row',
    gap: 4,
  },
  zoomGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: 'auto',
  },
  rulerRow: {
    flexDirection: 'row',
    height: 30,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  trackHeaderCol: {
    width: 170,
    paddingHorizontal: V13_SPACE.sm,
    paddingVertical: 6,
    justifyContent: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  rulerLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  rulerTrack: {
    position: 'relative',
    height: 30,
  },
  loopOverlay: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    borderWidth: 1,
    borderRadius: 4,
  },
  tickBtn: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    paddingLeft: 4,
  },
  tickText: {
    fontSize: 10,
    fontWeight: '600',
  },
  layerRow: {
    flexDirection: 'row',
    minHeight: 74,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  layerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  colorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  layerName: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
  },
  deleteLayerBtn: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  deleteLayerText: {
    fontSize: 16,
    fontWeight: '800',
  },
  layerControls: {
    flexDirection: 'row',
    gap: 6,
  },
  clipsLane: {
    position: 'relative',
    minHeight: 74,
    justifyContent: 'center',
  },
  clipBox: {
    position: 'absolute',
    top: 8,
    bottom: 8,
    borderRadius: V13_RADIUS.sm,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    paddingVertical: 3,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  clipName: {
    fontSize: 11,
    fontWeight: '700',
  },
  playheadNeedle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
  },
  clipInspector: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: V13_SPACE.sm,
    gap: V13_SPACE.xs,
  },
  inspectorTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  inspectorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
});
