import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassIconButton } from '@/components/v13/glass/controls';
import { GlassModal } from '@/components/v13/glass/primitives';
import { isRecorded, withTempo } from '@/components/v13/score/editor-items';
import { useI18n } from '@/lib/v13/i18n';
import { getV13State, patchV13Transport, patchV13Ui, redoV13, undoV13, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { MusicalKeyId, StudioInstrument, StudioLayer, StudioProject } from '@/types/v13';

import { studioEnd } from './studio-math';
import { StudioButton, StudioGroup, studioStyles } from './studio-ui';

export const INSTRUMENTS: Record<StudioInstrument, string> = {
  phin: 'studioInstPhin', piano: 'studioInstPiano', khaen: 'studioInstKhaen', ranat: 'studioInstRanat', guitar: 'studioInstGuitar',
};
const KEYS: Record<MusicalKeyId, string> = {
  phin_pentatonic: 'keyPhinOpt', C_major: 'keyCmaj', D_major: 'keyDmaj', E_major: 'keyEmaj',
  F_major: 'keyFmaj', G_major: 'keyGmaj', A_major: 'keyAmaj', A_minor: 'keyAmin', D_minor: 'keyDmin',
};

type ControlsProps = {
  project: StudioProject; layer?: StudioLayer; compact: boolean; busy: boolean; hasClip: boolean; noAudio?: boolean;
  moreOpen: boolean; onMore: () => void; onAdd: () => void; onEditLayer: () => void;
  onEditClip: () => void; onSplit: () => void; onRecord: () => void;
  playback: { loading: boolean; stop: () => void; toggle: () => void; seek: (sec: number) => void };
};

export function StudioControls({ project, layer, compact, busy, hasClip, noAudio, moreOpen, onMore, onAdd,
  onEditLayer, onEditClip, onSplit, onRecord, playback }: ControlsProps) {
  const { t } = useI18n();
  const playing = useV13Store((s) => s.transport.playing);
  const canUndo = useV13Store((s) => s.undoStack.length > 0);
  const canRedo = useV13Store((s) => s.redoStack.length > 0);
  const { clipEdgeMode, timelineUnit, zoomPct } = useV13Store((s) => s.ui);

  const [bpmDraft, setBpmDraft] = useState<string | null>(null);
  const [select, setSelect] = useState<'key' | 'instrument' | null>(null);
  const unit = t({ bars: 'unitBars', sec: 'unitSec', min: 'unitMin' }[timelineUnit]);
  const keyName = t(KEYS[project.musicalKey] ?? KEYS.phin_pentatonic);
  const layerName = layer?.name ?? '—';
  const clipCount = t('studioClipCount', { n: layer?.clips.length ?? 0 });
  const taps = useRef<number[]>([]);

  const setBpm = (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return;
    const bpm = Math.max(40, Math.min(220, Math.round(value)));
    if (bpm === project.bpm) return;
    updateActiveV13Project((p) => withTempo(p, bpm));
    // The loop stays on its bars, which moved with the written notes.
    const { loopA, loopB } = getV13State().transport;
    const scale = isRecorded(project) || !(project.bpm > 0) ? 1 : project.bpm / bpm;
    if (scale !== 1) patchV13Transport({ loopA: loopA * scale, loopB: loopB * scale });
  };
  const tapBpm = () => {
    const now = Date.now();
    const last = taps.current.at(-1);
    taps.current = last && now - last < 2000 ? [...taps.current.slice(-4), now] : [now];
    const count = taps.current.length - 1;
    if (count) {
      setBpmDraft(null);
      setBpm(60_000 * count / (now - taps.current[0]));
    }
  };
  const shift = (by: number) => {
    const end = Math.max(16, studioEnd(project) + 2);
    playback.seek(Math.max(0, Math.min(end, getV13State().transport.currentTimeSec + by)));
  };
  const layerActions = (
    <>
      <View style={styles.tools}>
        <GlassIconButton icon={<Icon name="scissors" color={T.text2} />} label={t('btnSplit')} onPress={onSplit} disabled={noAudio} />
        <GlassIconButton icon={<Icon name="plus" color={T.text2} />} label={t('btnAddLayer')} onPress={onAdd} />
        <GlassIconButton icon={<Icon name="pen" color={T.text2} />} label={t('btnEditLayerTop')} onPress={onEditLayer} disabled={!layer || noAudio} />
        <GlassIconButton icon={<Icon name="settings" color={T.text2} />} label={t('btnTrackSettings')} onPress={onEditClip} disabled={!hasClip} />
      </View>
      <StudioButton compact={compact} label={t(INSTRUMENTS[layer?.instrument ?? project.instrument])}
        icon={`${t(INSTRUMENTS[layer?.instrument ?? project.instrument])}   ⌄`}
        onPress={() => setSelect('instrument')} style={[styles.select, compact && styles.touch]} />
    </>
  );
  const historyActions = (
    <>
      <GlassIconButton icon={<Icon name="undo" color={T.text2} />} label={t('btnUndo')} disabled={!canUndo} onPress={undoV13} />
      <GlassIconButton icon={<Icon name="redo" color={T.text2} />} label={t('btnRedo')} disabled={!canRedo} onPress={redoV13} />
      <StudioButton compact={compact} active expanded={moreOpen} label={t('btnMoreTools')} icon={`···  ${t('btnMoreTools')}`} onPress={onMore} />
    </>
  );

  return (
    <View style={[studioStyles.panel, styles.panel]}>
      <View style={styles.bar}>
        <StudioGroup>
          <GlassIconButton icon={<Text style={styles.glyph}>⏮</Text>} label={t('btnRew')} disabled={noAudio} onPress={() => shift(-2)} />
          <StudioButton compact={compact} round gold label={t(playing || playback.loading ? 'btnPause' : 'btnPlay')}
            icon={playing || playback.loading ? `Ⅱ  ${t('btnPause')}` : `▶  ${t('btnPlay')}`} onPress={playback.toggle} disabled={noAudio} />
          <GlassIconButton icon={<Text style={styles.glyph}>■</Text>} label={t('btnStop')} disabled={noAudio} onPress={playback.stop} />
          <GlassIconButton icon={<Text style={styles.glyph}>⏭</Text>} label={t('btnFf')} disabled={noAudio} onPress={() => shift(2)} />
          <StudioButton compact={compact} round label={t('btnRec')} icon={`●  ${t('btnRec')}`} onPress={onRecord} disabled={busy} />
        </StudioGroup>
        <View style={styles.readouts}>
          <Readout label={`${t('activeLayerLbl')}: ${layerName} (${clipCount})`} dot={layer?.color} value={layerName} name={clipCount} />
          <Readout label={t(clipEdgeMode === 'trim' ? 'btnEdgeTrim' : 'btnEdgeStretch')} name={t('studioEdgeLbl')}
            value={t(clipEdgeMode === 'trim' ? 'studioEdgeTrimShort' : 'studioEdgeStretchShort')}
            onPress={() => patchV13Ui({ clipEdgeMode: clipEdgeMode === 'trim' ? 'stretch' : 'trim' })} />
          <Readout label={t('studioZoomShort', { pct: zoomPct, unit })} name={`${t('zoom')} · ${unit}`} value={`${zoomPct}%`} onPress={onMore} />
        </View>
        <StudioGroup>
          <StudioButton compact={compact} label={keyName}
            icon={`${compact ? keyName.replace(/^[^:：]*[:：]\s*/, '').replace('Pentatonic', 'Pent.') : keyName}   ⌄`}
            onPress={() => setSelect('key')} style={[styles.select, compact && styles.compactKey]} />
          <View style={styles.bpm}>
            <Text style={studioStyles.mono}>BPM</Text>
            <TextInput style={[styles.bpmInput, compact && styles.touch]} accessibilityLabel="BPM" keyboardType="number-pad"
              value={bpmDraft ?? (project.bpm > 0 ? String(project.bpm) : '—')} selectTextOnFocus maxLength={3}
              onChangeText={setBpmDraft} onBlur={() => {
                if (bpmDraft !== null) setBpm(Number(bpmDraft));
                setBpmDraft(null);
              }} />
            <StudioButton compact={compact} small label={t('studioTapBpm')} onPress={tapBpm} style={styles.tap} />
          </View>
        </StudioGroup>
      </View>
      <View style={styles.bar}>
        <StudioGroup>{layerActions}</StudioGroup>
        <StudioGroup>{historyActions}</StudioGroup>
      </View>
      <GlassModal visible={select !== null} title={t(select === 'key' ? 'pubKeyLbl' : 'upInstrumentLbl')} onClose={() => setSelect(null)}>
        <ScrollView style={styles.options} keyboardShouldPersistTaps="handled">
          {select === 'key' ? (Object.entries(KEYS) as [MusicalKeyId, string][]).map(([key, label]) => (
            <StudioButton key={key} compact label={t(label)} active={project.musicalKey === key} style={styles.option}
              onPress={() => {
                updateActiveV13Project((p) => ({ ...p, musicalKey: key }));
                setSelect(null);
              }} />
          )) : (Object.entries(INSTRUMENTS) as [StudioInstrument, string][]).map(([instrument, label]) => (
            <StudioButton key={instrument} compact label={t(label)} active={(layer?.instrument ?? project.instrument) === instrument} style={styles.option}
              onPress={() => {
                const guitar = instrument === 'guitar';
                updateActiveV13Project((p) => ({
                  ...p, instrument,
                  ...(guitar !== (p.instrument === 'guitar') && {
                    strings: guitar ? 6 : 3, tuning: guitar ? 'standard' : p.lai === 'noi' ? 'Gm' : 'Am', capo: 0,
                    // A string and fret belong to the instrument they were chosen on.
                    compositionItems: p.compositionItems.map((item) => item.type === 'note'
                      ? { ...item, stringIdx: undefined, fret: undefined, fingerLocked: undefined } : item),
                  }),
                  layers: p.layers.map((l) => l.id === layer?.id ? { ...l, instrument } : l),
                }));
                setSelect(null);
              }} />
          ))}
        </ScrollView>
      </GlassModal>
    </View>
  );
}

/** A value with its small name under it, so one sweep along the row reads the values alone, like a DAW's LCD. */
function Readout({ label, value, name, dot, onPress }: {
  label: string; value: string; name: string; dot?: string; onPress?: () => void;
}) {
  const copy = (
    <>
      <Text numberOfLines={1} style={[styles.value, onPress && styles.mode]}>{dot && <Text style={{ color: dot }}>●  </Text>}{value}</Text>
      <Text numberOfLines={1} style={styles.name}>{name}</Text>
    </>
  );
  if (!onPress) return <View accessible role="group" accessibilityLabel={label} style={[styles.readout, styles.layer]}>{copy}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.readout, (pressed || hovered) && styles.hover]}>
      {copy}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1, minWidth: 0, padding: 12, gap: 8, justifyContent: 'space-evenly' },
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' },
  // Takes the free middle of the transport row; the row wraps rather than squeeze this below 240 px.
  readouts: { flexDirection: 'row', alignItems: 'center', flexGrow: 1, flexShrink: 1, flexBasis: 240, gap: 4 },
  readout: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 10 },
  layer: { flexShrink: 1, maxWidth: 260 },
  hover: { backgroundColor: T.glass2 },
  value: { color: T.text, fontFamily: F.semibold, fontSize: 14 },
  mode: { color: T.text2 },
  name: { color: T.text3, fontFamily: F.regular, fontSize: 12 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  glyph: { color: T.text, fontFamily: F.semibold, fontSize: 15 },
  select: { backgroundColor: '#0a0c1290', paddingHorizontal: 13, minHeight: 40 },
  compactKey: { maxWidth: 186, minHeight: 44 },
  bpm: {
    flexDirection: 'row', alignItems: 'center', minHeight: 34, gap: 4, borderWidth: 1,
    borderColor: T.border, borderRadius: 99, backgroundColor: '#0a0c1290', paddingHorizontal: 8,
  },
  bpmInput: { color: T.text, fontFamily: F.numBold, fontSize: 12, width: 40, height: 32, padding: 0 },
  touch: { height: 44 },
  tap: { paddingHorizontal: 5, backgroundColor: 'transparent', borderColor: 'transparent' },
  options: { maxHeight: 390 },
  option: { alignItems: 'flex-start', marginBottom: 5 },
});
