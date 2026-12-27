import { useState, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { GlassModal } from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { useI18n } from '@/lib/v13/i18n';
import { getV13State, patchV13Prefs, patchV13Transport, patchV13Ui, removeV13Layer, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import type { ChannelMode, StudioClip, StudioLayer, StudioProject, WaveMode } from '@/types/v13';

import { studioId } from './studio-media';
import { resizeStudioClip } from './studio-math';
import { patchStudioLayer } from './studio-timeline';
import { StudioButton, StudioGroup, StudioSlider, studioStyles } from './studio-ui';

const CHANNELS: Record<ChannelMode, string> = {
  stereo: 'studioChannelStereo', mono: 'studioChannelMono', left: 'studioChannelLeft', right: 'studioChannelRight',
};
// 'split' (left over right) is left out: a clip keeps one set of peaks, so both halves would show the same wave.
const WAVES: Partial<Record<WaveMode, string>> = { wave: 'btnWaveWave', infrared: 'btnWaveInfrared' };

export function StudioTools({ children, onClose, onImport, onVideo, onTranscribe, onToggleVideo, videoHidden, hasVideo, busy }: {
  children?: ReactNode;
  onClose: () => void; onImport: () => void; onVideo: () => void; onTranscribe?: () => void;
  onToggleVideo: () => void; videoHidden?: boolean; hasVideo: boolean; busy: boolean;
}) {
  const { t } = useI18n();
  const { timelineUnit, zoomPct, gridHidden } = useV13Store((s) => s.ui);
  const push = useV13Store((s) => s.prefs.sameLayerPushSnap);
  const { loopOn, loopA, loopB, masterVol } = useV13Store((s) => s.transport);
  const units = { bars: 'unitBars', sec: 'unitSec', min: 'unitMin' } as const;
  const loop = (on: boolean, a: number, b: number) => {
    v13AudioEngine.setLoop(on, a, b);
    patchV13Transport({ loopOn: on, loopA: a, loopB: b });
  };
  return (
    <GlassModal visible title={t('btnMoreTools')} onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.stack}>
        <StudioGroup>
          {(Object.keys(units) as (keyof typeof units)[]).map((unit) =>
            <StudioButton key={unit} compact label={t(units[unit])} active={unit === timelineUnit}
              onPress={() => patchV13Ui({ timelineUnit: unit })} />)}
        </StudioGroup>
        <StudioGroup>
          <StudioButton compact label={`− ${t('zoom')}`} onPress={() => patchV13Ui({ zoomPct: Math.max(50, zoomPct - 25) })} />
          <StudioButton compact label={t('btnResetZoom')} icon={`${zoomPct}%`} onPress={() => patchV13Ui({ zoomPct: 100 })} />
          <StudioButton compact label={`+ ${t('zoom')}`} onPress={() => patchV13Ui({ zoomPct: Math.min(250, zoomPct + 25) })} />
          <StudioButton compact label={t(gridHidden ? 'btnGridOff' : 'btnGridOn')} active={!gridHidden}
            onPress={() => patchV13Ui({ gridHidden: !gridHidden })} />
          <StudioButton compact label={t('collModePush')} active={push} onPress={() => patchV13Prefs({ sameLayerPushSnap: !push })} />
        </StudioGroup>
        <StudioGroup>
          <StudioButton compact label={t('btnLoop')} active={loopOn} onPress={() => loop(!loopOn, loopA, loopB)} />
          <StudioButton compact label={`A · ${loopA.toFixed(1)}s`} onPress={() => {
            const sec = getV13State().transport.currentTimeSec;
            loop(true, sec, Math.max(sec + 0.25, loopB));
          }} />
          <StudioButton compact label={`B · ${loopB.toFixed(1)}s`} onPress={() => {
            const sec = getV13State().transport.currentTimeSec;
            loop(true, Math.min(loopA, Math.max(0, sec - 0.25)), Math.max(0.25, sec));
          }} />
          <StudioButton compact label={masterVol === 0 ? t('unmuteMaster') : `${t('studioMuteMaster')} · ${Math.round(masterVol * 100)}%`}
            gold={masterVol === 0} onPress={() => {
              const volume = masterVol > 0 ? 0 : 0.82;
              v13AudioEngine.setMasterVolume(volume);
              patchV13Transport({ masterVol: volume });
            }} />
        </StudioGroup>
        <View style={styles.master}>
          <Text style={studioStyles.label}>{t('studioMasterVol')}</Text>
          <StudioSlider label={t('studioMasterVol')} value={masterVol} onLive={(volume) => v13AudioEngine.setMasterVolume(volume)}
            onChange={(volume) => {
              v13AudioEngine.setMasterVolume(volume);
              patchV13Transport({ masterVol: volume });
            }} />
        </View>
        {children}
        <StudioGroup>
          <StudioButton compact label={t('importTranscribe')} disabled={busy} onPress={onImport} />
          <StudioButton compact label={t('btnTranscribeSelection')} disabled={!onTranscribe || busy} onPress={() => onTranscribe?.()} />
          <StudioButton compact label={t('attachVideo')} disabled={busy} onPress={onVideo} />
          {hasVideo && <StudioButton compact label={t(videoHidden ? 'upOpenRefVideo' : 'upHideRefVideo')} onPress={onToggleVideo} />}
        </StudioGroup>
      </ScrollView>
    </GlassModal>
  );
}

export function LayerEditor({ project, layer, onClose }: { project: StudioProject; layer: StudioLayer; onClose: () => void }) {
  const { t } = useI18n();
  const canDelete = project.layers.length > 1;
  const index = project.layers.findIndex((l) => l.id === layer.id);
  const move = (by: -1 | 1) => updateActiveV13Project((p) => {
    const layers = [...p.layers];
    [layers[index], layers[index + by]] = [layers[index + by], layers[index]];
    return { ...p, layers };
  });
  const [name, setName] = useState(layer.name);
  const duplicate = () => {
    const id = studioId('layer');
    updateActiveV13Project((p) => ({
      ...p, layers: p.layers.flatMap((l) => l.id !== layer.id ? [l] : [{ ...l, name: name.trim() || l.name }, {
        ...l, id, name: `${name.trim() || l.name} (2)`, clips: l.clips.map((c) => ({ ...c, id: studioId('clip') })),
      }]),
    }));
    patchV13Ui({ selectedLayerId: id, selectedClipId: null });
    onClose();
  };
  const [deleting, setDeleting] = useState(false);
  return (
    <GlassModal visible title={t(deleting ? 'confirmDeleteLayerTitle' : 'editLayerTitle')} onClose={onClose}>
      {deleting ? (
        <View style={styles.stack}>
          <Text style={studioStyles.label}>{t('confirmDeleteLayerBody')}</Text>
          <StudioGroup>
            <StudioButton compact label={t('btnCancel')} onPress={() => setDeleting(false)} />
            <StudioButton compact gold label={t('btnConfirm')} onPress={() => { removeV13Layer(layer.id); onClose(); }} />
          </StudioGroup>
        </View>
      ) : (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.stack} keyboardShouldPersistTaps="handled">
          <Field label={t('lblLayerName')} value={name} onChange={setName} />
          <StudioGroup>
            <StudioButton compact label={t('btnMoveUp')} disabled={index <= 0} onPress={() => move(-1)} />
            <StudioButton compact label={t('btnMoveDown')} disabled={index >= project.layers.length - 1} onPress={() => move(1)} />
            <StudioButton compact label={t('btnDuplicate')} onPress={duplicate} />
          </StudioGroup>
          {Platform.OS === 'web' && <>
            <Text style={studioStyles.label}>{t('lblChannelMode')}</Text>
            <StudioGroup>
              {(Object.keys(CHANNELS) as ChannelMode[]).map((channelMode) =>
                <StudioButton key={channelMode} compact label={t(CHANNELS[channelMode])} active={layer.channelMode === channelMode}
                  onPress={() => patchStudioLayer(layer.id, { channelMode })} />)}
            </StudioGroup>
          </>}
          <Text style={studioStyles.label}>{t('lblWaveMode')}</Text>
          <StudioGroup>
            {(Object.entries(WAVES) as [WaveMode, string][]).map(([waveMode, label]) =>
              <StudioButton key={waveMode} compact label={t(label)} active={layer.waveMode === waveMode}
                onPress={() => patchStudioLayer(layer.id, { waveMode })} />)}
          </StudioGroup>
          <StudioGroup>
            <StudioButton compact gold label={t('btnConfirm')} disabled={!name.trim()} onPress={() => {
              patchStudioLayer(layer.id, { name: name.trim() });
              onClose();
            }} />
            <StudioButton compact label={t('btnDelLayer')} disabled={!canDelete} onPress={() => setDeleting(true)} />
          </StudioGroup>
        </ScrollView>
      )}
    </GlassModal>
  );
}

export function ClipEditor({ project, layer, clip, onClose, onTranscribe }: {
  project: StudioProject; layer: StudioLayer; clip: StudioClip; onClose: () => void; onTranscribe: () => void;
}) {
  const { t } = useI18n();
  const mode = useV13Store((s) => s.ui.clipEdgeMode);
  const [name, setName] = useState(clip.name);
  const [tag, setTag] = useState(clip.tag ?? '');
  const [start, setStart] = useState(String(clip.startSec));
  const [duration, setDuration] = useState(String(clip.duration));
  const [gain, setGain] = useState(String(clip.gain));
  const [target, setTarget] = useState(layer.id);
  const [resetRate, setResetRate] = useState(false);
  const seconds = Number(start.replace(',', '.'));
  const length = Number(duration.replace(',', '.'));
  const volume = Number(gain.replace(',', '.'));
  const valid = Boolean(name.trim() && start.trim() && duration.trim() && gain.trim()
    && Number.isFinite(seconds) && seconds >= 0 && Number.isFinite(length) && length >= 0.05
    && Number.isFinite(volume) && volume >= 0 && volume <= 2);
  const index = project.layers.findIndex((l) => l.id === target);

  const save = () => {
    if (!valid) return;
    const changed: StudioClip = {
      ...clip, name: name.trim(), tag: tag.trim() || undefined, startSec: seconds, duration: length, gain: volume,
      stretchRate: resetRate ? 1 : mode === 'stretch' ? clip.stretchRate * clip.duration / length : clip.stretchRate,
    };
    const updated = mode === 'trim' && !resetRate && length !== clip.duration
      ? resizeStudioClip(changed, length, project.media?.find(({ id }) => id === clip.mediaId)) : changed;
    updateActiveV13Project((p) => ({
      ...p, layers: p.layers.map((l) => {
        if (l.id === layer.id) return {
          ...l, clips: l.clips.flatMap((c) => c.id !== clip.id ? [c] : l.id === target ? [updated] : []),
        };
        return l.id === target ? { ...l, clips: [...l.clips, updated] } : l;
      }),
    }));
    patchV13Ui({ selectedLayerId: target, selectedClipId: clip.id });
    onClose();
  };

  return (
    <GlassModal visible title={t('trackSetTitle')} onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.stack} keyboardShouldPersistTaps="handled">
        <Field label={t('lblTrackName')} value={name} onChange={setName} />
        <Field label={t('lblTrackTag')} value={tag} onChange={setTag} />
        <View style={studioStyles.group}>
          <Field label={t('lblTrackStartSec')} value={start} onChange={setStart} numeric />
          <Field label={t('lblTrackDurSec')} value={duration} onChange={setDuration} numeric />
          <Field label={t('lblTrackGain')} value={gain} onChange={setGain} numeric />
        </View>
        <Text style={studioStyles.label}>{t('lblTrackTargetLayer')} · {project.layers[index]?.name}</Text>
        <StudioGroup>
          <StudioButton compact label={t('btnMoveTrackUp')} disabled={index <= 0} onPress={() => setTarget(project.layers[index - 1].id)} />
          <StudioButton compact label={t('btnMoveTrackDown')} disabled={index >= project.layers.length - 1} onPress={() => setTarget(project.layers[index + 1].id)} />
          <StudioButton compact label={t('btnStretchReset')} disabled={clip.stretchRate === 1 && !resetRate}
            active={resetRate} onPress={() => {
              setDuration(String(resetRate ? clip.duration : clip.duration * clip.stretchRate));
              setResetRate(!resetRate);
            }} />
        </StudioGroup>
        <StudioGroup>
          <StudioButton compact gold label={t('btnConfirm')} disabled={!valid} onPress={save} />
          <StudioButton compact label={t('btnTranscribeSelection')} onPress={onTranscribe} />
          <StudioButton compact label={t('deleteClip')} onPress={() => {
            patchStudioLayer(layer.id, { clips: layer.clips.filter((c) => c.id !== clip.id) });
            patchV13Ui({ selectedClipId: null });
            onClose();
          }} />
        </StudioGroup>
      </ScrollView>
    </GlassModal>
  );
}

function Field({ label, value, onChange, numeric }: { label: string; value: string; onChange: (s: string) => void; numeric?: boolean }) {
  return (
    <View style={numeric ? styles.numberField : styles.field}>
      <Text style={studioStyles.label}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} style={studioStyles.input}
        keyboardType={numeric ? 'decimal-pad' : 'default'} />
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { maxHeight: 450 },
  stack: { gap: 10, paddingBottom: 4 },
  master: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  field: { gap: 4 },
  numberField: { gap: 4, flexGrow: 1, minWidth: 120 },
});
