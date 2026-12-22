import * as DocumentPicker from 'expo-document-picker';
import { friendlyError } from '@/lib/v13/friendly-error';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { RecordPanel } from '@/components/source/record-panel';
import { GlassModal } from '@/components/v13/glass/primitives';
import { CassetteDeck } from '@/components/v13/studio/cassette-deck';
import { StudioControls } from '@/components/v13/studio/studio-controls';
import { ClipEditor, LayerEditor, StudioTools } from '@/components/v13/studio/studio-editors';
import { splitStudioClip, studioEnd } from '@/components/v13/studio/studio-math';
import {
  canImportStudioFile, decodeStudioAsset, isStudioVideo, keepStudioAsset, studioId, useRestoreStudioMedia,
  type StudioAsset,
} from '@/components/v13/studio/studio-media';
import { StudioEmptyZone, StudioOverview } from '@/components/v13/studio/studio-overview';
import { useStudioPlayback } from '@/components/v13/studio/studio-playback';
import { StudioTimeline } from '@/components/v13/studio/studio-timeline';
import { studioStyles } from '@/components/v13/studio/studio-ui';
import { TranscribeClipModal } from '@/components/v13/studio/transcribe-clip-modal';
import { VideoDock } from '@/components/v13/studio/video-dock';
import { useI18n } from '@/lib/v13/i18n';
import {
  addV13Layer, getActiveV13Project, getV13State, patchV13Transport, patchV13Ui, selectV13Project,
  updateActiveV13Project, useV13Store,
} from '@/state/v13-store';
import type { StudioClip, StudioProject } from '@/types/v13';

type Dialog = 'tools' | 'layer' | 'clip' | 'record';
type ImportMode = 'clip' | 'transcribe' | 'video' | 'record';

let rulerInitialized = false;

export default function StudioScreen() {
  const { t } = useI18n();
  const project = useV13Store(getActiveV13Project);
  const { width } = useWindowDimensions();
  useEffect(() => {
    if (rulerInitialized) return;
    rulerInitialized = true;
    patchV13Ui({ timelineUnit: 'sec' });
  }, []);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, width <= 768 && styles.mobileContent]}
      keyboardShouldPersistTaps="handled">
      {project ? <StudioWorkspace key={project.id} project={project} width={width} />
        : <Text style={studioStyles.label}>{t('selectProject')}</Text>}
    </ScrollView>
  );
}

function StudioWorkspace({ project, width }: { project: StudioProject; width: number }) {
  const { t } = useI18n();
  const { selectedLayerId, selectedClipId } = useV13Store((s) => s.ui);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [transcription, setTranscription] = useState<{ clip: StudioClip; rollbackLayerId: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const importing = useRef(false);

  const compact = width <= 768 || Platform.OS !== 'web';
  const stacked = width <= 960;
  const layer = project.layers.find((item) => item.id === selectedLayerId) ?? project.layers[0];
  const clip = layer?.clips.find((item) => item.id === selectedClipId);
  const playback = useStudioPlayback(project, setPlaybackNotice);
  const { stop } = playback;
  useRestoreStudioMedia(project);

  const switchTape = useCallback((delta: -1 | 1) => {
    const { projects } = getV13State();
    if (projects.length < 2) return;
    const current = projects.findIndex((item) => item.id === project.id);
    stop();
    selectV13Project(projects[(current + delta + projects.length) % projects.length].id);
  }, [project.id, stop]);

  const importAsset = async (asset: StudioAsset, mode: ImportMode, recordedAt?: number) => {
    const mediaId = studioId('med');
    const video = isStudioVideo(asset);
    const uri = await keepStudioAsset(mediaId, asset);
    const decoded = mode === 'video' ? null : await decodeStudioAsset(asset, uri);
    const active = getActiveV13Project();
    if (active?.id !== project.id) return;

    const refVideo = video || mode === 'video'
      ? { type: 'local' as const, mediaId, title: asset.name, uri: Platform.OS === 'web' ? undefined : uri }
      : null;
    if (!decoded) {
      updateActiveV13Project((p) => ({ ...p, refVideo, videoHidden: false }));
      return;
    }
    const existing = active.layers.find((l) => l.id === getV13State().ui.selectedLayerId) ?? active.layers[0];
    const created = !existing || mode === 'transcribe' || mode === 'record'
      ? addV13Layer({ name: asset.name.replace(/\.[^.]+$/, '') }) : null;
    const target = created ?? existing;
    if (!target) return;
    const nextClip: StudioClip = {
      id: studioId('clip'), name: asset.name, startSec: recordedAt ?? 0,
      duration: decoded.duration || 20, trimStart: 0, gain: 1, stretchRate: 1,
      fadeIn: false, fadeOut: false, mediaId, uri, peaks: decoded.peaks, synthNotes: null,
    };
    updateActiveV13Project((p) => ({
      ...p, sourceAudioUri: p.sourceAudioUri ?? uri,
      refVideo: refVideo ?? p.refVideo, videoHidden: refVideo ? false : p.videoHidden,
      layers: p.layers.map((l) => l.id === target.id ? { ...l, clips: [...l.clips, nextClip] } : l),
    }), { recordUndo: !created });
    patchV13Ui({ selectedLayerId: target.id, selectedClipId: nextClip.id });

    if (mode === 'transcribe') setTranscription({ clip: nextClip, rollbackLayerId: created?.id ?? null });
    else setNotice(mode === 'record' ? t('toastRecSaved') : t('clipAdded', { name: asset.name }));
  };

  const runImport = async (operation: () => Promise<void>) => {
    if (importing.current) return;
    importing.current = true;
    setBusy(true);
    setNotice(null);
    setPlaybackNotice(null);
    try {
      await operation();
    } catch (error) {
      setNotice(friendlyError(error, t, t('importFailed')));
    } finally {
      importing.current = false;
      setBusy(false);
    }
  };

  const pick = (mode: ImportMode) => runImport(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: mode === 'video' ? 'video/*' : ['audio/*', 'video/*'],
      copyToCacheDirectory: true,
      base64: false,
    });
    if (!result.canceled && result.assets[0]) await importAsset(result.assets[0], mode);
  });

  const drop = (files: File[]) => runImport(async () => {
    const media = files.filter((file) => canImportStudioFile({ name: file.name, mimeType: file.type }));
    if (!media.length) {
      if (files.length) setNotice(t('importFailed'));
      return;
    }
    for (const file of media) {
      if (getActiveV13Project()?.id !== project.id) break;
      const uri = URL.createObjectURL(file);
      try {
        await importAsset({ name: file.name, mimeType: file.type, uri }, 'clip');
      } catch (error) {
        URL.revokeObjectURL(uri);
        throw error;
      }
    }
  });

  const split = () => {
    const sec = getV13State().transport.currentTimeSec;
    const candidate = clip ?? layer?.clips.find((c) => c.startSec < sec && c.startSec + c.duration > sec);
    const splitParts = candidate ? splitStudioClip(candidate, sec, studioId('clip')) : null;
    if (!layer || !candidate || !splitParts) {
      setNotice(t('studioSplitErr'));
      return;
    }
    updateActiveV13Project((p) => ({
      ...p, layers: p.layers.map((l) => l.id === layer.id
        ? { ...l, clips: l.clips.flatMap((c) => c.id === candidate.id ? splitParts : [c]) } : l),
    }));
    patchV13Ui({ selectedLayerId: layer.id, selectedClipId: splitParts[1].id });
    setNotice(t('studioSplitOk'));
  };

  const close = () => setDialog(null);
  const transcribe = () => {
    if (!clip) return;
    playback.stop(false);
    close();
    setTranscription({ clip, rollbackLayerId: null });
  };
  const toggleVideo = () => {
    if (!project.videoHidden && project.refVideo?.type === 'local' && !studioEnd(project) && !project.sourceAudioUri) {
      patchV13Transport({ playing: false });
    }
    updateActiveV13Project((p) => ({ ...p, videoHidden: !p.videoHidden }), { recordUndo: false });
  };

  const empty = !project.refVideo && !project.sourceAudioUri && project.layers.every((item) => !item.clips.length);

  return (
    <>
      {empty && <StudioEmptyZone compact={compact} busy={busy} onPick={() => void pick('clip')} onDrop={(files) => void drop(files)} />}
      <View style={[styles.hero, stacked && styles.stack]}>
        <View style={!stacked && styles.deckColumn}>
          <CassetteDeck project={project} compact={compact} onSwitch={switchTape} />
        </View>
        <StudioControls project={project} layer={layer} compact={compact} busy={busy} hasClip={Boolean(clip)} noAudio={empty}
          playback={playback} moreOpen={dialog === 'tools'} onMore={() => setDialog('tools')}
          onAdd={() => {
            const next = addV13Layer();
            if (next) patchV13Ui({ selectedLayerId: next.id, selectedClipId: null });
          }} onEditLayer={() => setDialog('layer')} onEditClip={() => setDialog('clip')}
          onRecord={() => { playback.stop(false); setDialog('record'); }} onSplit={split} />
      </View>
      <StudioOverview project={project} compact={compact} busy={busy} hideDrop={empty}
        onSeek={playback.seek} onPick={() => void pick('clip')} onDrop={(files) => void drop(files)} />
      {!empty && <StudioTimeline project={project} compact={compact} onSeek={playback.seek}
        onEditLayer={() => setDialog('layer')} onEditClip={() => setDialog('clip')} />}
      {(notice || playbackNotice) && <Text accessibilityLiveRegion="polite" style={studioStyles.label}>{notice ?? t(playbackNotice ?? '')}</Text>}
      <VideoDock refVideo={project.refVideo} hidden={project.videoHidden}
        videoOnly={!project.sourceAudioUri && project.layers.every((item) => !item.clips.length)} />

      {dialog === 'tools' && <StudioTools onClose={close} busy={busy} hasVideo={Boolean(project.refVideo)} videoHidden={project.videoHidden}
        onToggleVideo={() => { toggleVideo(); close(); }} onTranscribe={clip ? transcribe : undefined}
        onImport={() => { close(); void pick('transcribe'); }} onVideo={() => { close(); void pick('video'); }} />}
      {dialog === 'layer' && layer && <LayerEditor key={layer.id} layer={layer} canDelete={project.layers.length > 1} onClose={close} />}
      {dialog === 'clip' && clip && layer && <ClipEditor key={clip.id} project={project} layer={layer}
        clip={clip} onClose={close} onTranscribe={transcribe} />}
      {dialog === 'record' && <GlassModal visible title={t('btnRec')} onClose={close}>
        <RecordPanel onDone={(recording) => {
          const position = getV13State().transport.currentTimeSec;
          close();
          void runImport(() => importAsset({ uri: recording.uri, name: recording.name, duration: recording.dur }, 'record', position));
        }} />
      </GlassModal>}
      {transcription && <TranscribeClipModal
        visible clip={transcription.clip} rollbackLayerId={transcription.rollbackLayerId}
        onClose={() => setTranscription(null)}
        onCompleted={() => { playback.stop(); router.navigate('/score'); }} />}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 54 },
  mobileContent: { paddingHorizontal: 10, paddingTop: 10 },
  hero: { flexDirection: 'row', alignItems: 'stretch', gap: 12 },
  stack: { flexDirection: 'column' },
  deckColumn: { width: 370, justifyContent: 'center' },
});
