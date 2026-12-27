import * as DocumentPicker from 'expo-document-picker';
import { friendlyError } from '@/lib/v13/friendly-error';
import { router } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { RecordPanel } from '@/components/source/record-panel';
import { GlassModal } from '@/components/v13/glass/primitives';
import { PracticeSplit } from '@/components/v13/score/practice-split';
import { CassetteDeck } from '@/components/v13/studio/cassette-deck';
import { StudioControls } from '@/components/v13/studio/studio-controls';
import { MissingAudio } from '@/components/v13/studio/missing-audio';
import { ClipEditor, LayerEditor, StudioTools } from '@/components/v13/studio/studio-editors';
import { StudioEffects } from '@/components/v13/studio/studio-effects';
import { StudioFiles } from '@/components/v13/studio/studio-files';
import { StudioImport } from '@/components/v13/studio/studio-import';
import { clipFromMedia, pushStudioClips, splitStudioClip, studioEnd, studioMediaList } from '@/components/v13/studio/studio-math';
import {
  canImportStudioFile, decodeStudioAsset, isStudioVideo, keepStudioAsset, studioId, useRestoreStudioMedia,
  type StudioAsset,
} from '@/components/v13/studio/studio-media';
import { StudioOverview } from '@/components/v13/studio/studio-overview';
import { useStudioKeys, useStudioPlayback } from '@/components/v13/studio/studio-playback';
import { StudioTimeline } from '@/components/v13/studio/studio-timeline';
import { studioStyles } from '@/components/v13/studio/studio-ui';
import { TranscribeClipModal } from '@/components/v13/studio/transcribe-clip-modal';
import { VideoDock } from '@/components/v13/studio/video-dock';
import { onWidth } from '@/hooks/use-layout';
import { hasPicture } from '@/lib/media-kind';
import { applyClipFx, joinClips, type ClipFx, type RenderedClip } from '@/lib/v13/clip-fx';
import { useI18n } from '@/lib/v13/i18n';
import { FX_MEDIA } from '@/lib/v13/storage';
import {
  addV13Layer, getActiveV13Project, getV13State, patchV13Transport, patchV13Ui, selectV13Project,
  updateActiveV13Project, useV13Store,
} from '@/state/v13-store';
import { isTouchDevice } from '@/theme/layout';
import type { StudioClip, StudioMedia, StudioProject } from '@/types/v13';

type Dialog = 'tools' | 'layer' | 'clip' | 'record' | 'import';
type ImportMode = 'clip' | 'transcribe' | 'video' | 'record';
type Place = { layerId: string; sec: number };

const FX_TAGS: Record<ClipFx, string> = {
  denoise: 'DeNoise', compress: 'Comp', reverse: 'Rev', reverb: 'Reverb', normalize: 'Norm', pitch: 'Pitch',
};

let rulerInitialized = false;

const isVideoOnly = (p: StudioProject) => !p.sourceAudioUri && p.layers.every((item) => !item.clips.length);

export default function StudioScreen() {
  const { t } = useI18n();
  const project = useV13Store(getActiveV13Project);
  const { width, height } = useWindowDimensions();
  // The workspace lays itself out for its own pane, which the video beside it can make narrower than the window.
  const [pane, setPane] = useState<number | null>(null);
  const paneWidth = pane ?? width;
  const showVideo = project?.refVideo?.type === 'local' && !project.videoHidden;
  useEffect(() => {
    if (rulerInitialized) return;
    rulerInitialized = true;
    patchV13Ui({ timelineUnit: 'sec' });
  }, []);
  return (
    <PracticeSplit pref="studioSplit" vertical={width <= 960 && height > width}
      video={showVideo ? (h) => <VideoDock refVideo={project.refVideo} hidden={false} videoOnly={isVideoOnly(project)} height={h} /> : null}>
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, paneWidth <= 768 && styles.mobileContent]}
        onLayout={onWidth(setPane)} keyboardShouldPersistTaps="handled">
        {project ? <StudioWorkspace key={project.id} project={project} width={paneWidth} />
          : <Text style={studioStyles.label}>{t('selectProject')}</Text>}
      </ScrollView>
    </PracticeSplit>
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
  const importing = useRef<Promise<void> | null>(null);

  const compact = width <= 768 || isTouchDevice();
  const stacked = width <= 960;
  const layer = project.layers.find((item) => item.id === selectedLayerId) ?? project.layers[0];
  const clip = layer?.clips.find((item) => item.id === selectedClipId);
  const playback = useStudioPlayback(project, setPlaybackNotice);
  const { stop } = playback;
  useStudioKeys(project, playback, useIsFocused() && !dialog && !transcription);
  useRestoreStudioMedia(project);

  const switchTape = useCallback((delta: -1 | 1) => {
    const { projects } = getV13State();
    if (projects.length < 2) return;
    const current = projects.findIndex((item) => item.id === project.id);
    stop();
    selectV13Project(projects[(current + delta + projects.length) % projects.length].id);
  }, [project.id, stop]);

  /** Put a Files-panel item on a track as a new clip (default: selected track, at the playhead). */
  const placeMedia = (item: StudioMedia, place?: Place) => {
    const active = getActiveV13Project();
    if (active?.id !== project.id) return;
    const existing = active.layers.find((l) => l.id === (place?.layerId ?? getV13State().ui.selectedLayerId)) ?? active.layers[0];
    const target = existing ?? addV13Layer();
    if (!target) return;
    const nextClip = clipFromMedia(item, place?.sec ?? getV13State().transport.currentTimeSec, studioId('clip'));
    updateActiveV13Project((p) => ({
      ...p, layers: p.layers.map((l) => l.id === target.id ? {
        ...l, clips: getV13State().prefs.sameLayerPushSnap ? pushStudioClips([...l.clips, nextClip], nextClip.id) : [...l.clips, nextClip],
      } : l),
    }), { recordUndo: !!existing });
    patchV13Ui({ selectedLayerId: target.id, selectedClipId: nextClip.id });
    setNotice(t('clipAdded', { name: item.name }));
  };

  const importAsset = async (asset: StudioAsset, mode: ImportMode, recordedAt?: number, place?: Place) => {
    const mediaId = studioId('med');
    const video = (mode === 'video' || isStudioVideo(asset)) && await hasPicture(asset.uri);
    const decoded = mode === 'video' ? null : await decodeStudioAsset(asset);
    if (!decoded && (!video || mode === 'transcribe')) throw new Error('Unreadable audio');
    const uri = await keepStudioAsset(mediaId, asset);
    const active = getActiveV13Project();
    if (active?.id !== project.id) return;

    const refVideo = video
      ? { type: 'local' as const, mediaId, title: asset.name, uri: Platform.OS === 'web' ? undefined : uri }
      : null;
    if (!decoded) {
      updateActiveV13Project((p) => ({ ...p, refVideo, videoHidden: false }));
      return;
    }
    const item: StudioMedia = { id: mediaId, name: asset.name, uri, duration: decoded.duration, peaks: decoded.peaks };
    const withMedia = (p: StudioProject): StudioProject => ({
      ...p, media: [...(p.media ?? []), item], sourceAudioUri: p.sourceAudioUri ?? uri,
      refVideo: refVideo ?? p.refVideo, videoHidden: refVideo ? false : p.videoHidden,
    });
    if (mode === 'clip') {
      // Files panel: an import waits in the list until it is dragged onto a track, unless it was dropped on one.
      updateActiveV13Project(withMedia, { recordUndo: !place });
      if (place) placeMedia(item, place);
      else setNotice(t('studioFileImported', { name: asset.name }));
      return;
    }
    const existing = active.layers.find((l) => l.id === getV13State().ui.selectedLayerId) ?? active.layers[0];
    const created = !existing || mode === 'transcribe' || mode === 'record'
      ? addV13Layer({ name: asset.name.replace(/\.[^.]+$/, '') }) : null;
    const target = created ?? existing;
    if (!target) return;
    const nextClip = clipFromMedia(item, recordedAt ?? 0, studioId('clip'));
    updateActiveV13Project((p) => ({
      ...withMedia(p),
      layers: p.layers.map((l) => l.id === target.id ? { ...l, clips: [...l.clips, nextClip] } : l),
    }), { recordUndo: !created });
    patchV13Ui({ selectedLayerId: target.id, selectedClipId: nextClip.id });

    if (mode === 'transcribe') setTranscription({ clip: nextClip, rollbackLayerId: created?.id ?? null });
    else setNotice(mode === 'record' ? t('toastRecSaved') : t('clipAdded', { name: asset.name }));
  };

  const runImport = async (operation: () => Promise<void>, failed = t('importFailed')) => {
    while (importing.current) await importing.current; // one at a time: a file dropped meanwhile waits its turn
    const run = async () => {
      setBusy(true);
      setNotice(null);
      setPlaybackNotice(null);
      try {
        await operation();
      } catch (error) {
        setNotice(friendlyError(error, t, failed));
      } finally {
        importing.current = null;
        setBusy(false);
      }
    };
    importing.current = run();
    await importing.current;
  };

  const pick = (mode: ImportMode) => runImport(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: mode === 'video' ? 'video/*' : ['audio/*', 'video/*'],
      copyToCacheDirectory: true,
      base64: false,
    });
    if (!result.canceled && result.assets[0]) await importAsset(result.assets[0], mode);
  });

  const drop = (files: File[], place?: Place) => runImport(async () => {
    const media = files.filter((file) => canImportStudioFile({ name: file.name, mimeType: file.type }));
    if (!media.length) {
      if (files.length) setNotice(t('importFailed'));
      return;
    }
    let at = place?.sec ?? 0;
    const failed: string[] = [];
    for (const file of media) {
      if (getActiveV13Project()?.id !== project.id) break;
      const uri = URL.createObjectURL(file);
      try {
        // Several files dropped on a track go end to end, as in Audition.
        await importAsset({ name: file.name, mimeType: file.type, uri }, 'clip', undefined, place && { ...place, sec: at });
        if (place) at += getActiveV13Project()?.media?.at(-1)?.duration ?? 0;
      } catch (error) {
        URL.revokeObjectURL(uri);
        failed.push(`${file.name}: ${friendlyError(error, t, t('importFailed'))}`);
      }
    }
    if (failed.length) setNotice(failed.join('\n'));
  });

  /** The bytes are kept once per media id, so another project's file is shared, not copied. */
  const reuse = (item: StudioMedia, from: StudioProject) => {
    const video = from.refVideo?.type === 'local' && from.refVideo.mediaId === item.id ? from.refVideo : null;
    updateActiveV13Project((p) => ({
      ...p, media: [...(p.media ?? []), item], sourceAudioUri: p.sourceAudioUri ?? item.uri,
      refVideo: video ?? p.refVideo, videoHidden: video ? false : p.videoHidden,
    }));
    setNotice(t('studioFileImported', { name: item.name }));
  };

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

  /** Keep a rendered clip as a new file and put it in place of `sources`, unless they changed meanwhile. */
  const replaceClips = async (sources: StudioClip[], rendered: RenderedClip, patch: Partial<StudioClip>) => {
    const mediaId = studioId(FX_MEDIA);
    const blob = new Blob([rendered.wav], { type: 'audio/wav' });
    const uri = await keepStudioAsset(mediaId, { uri: URL.createObjectURL(blob), name: `${mediaId}.wav` });
    const current = getActiveV13Project()?.layers.find((l) => l.id === layer?.id)?.clips ?? [];
    const same = (a: StudioClip) => current.some((b) => b.id === a.id && b.uri === a.uri && b.trimStart === a.trimStart
      && b.duration === a.duration && b.stretchRate === a.stretchRate);
    if (!sources.every(same)) throw new Error(t('studioFxFailed'));
    const [first, ...rest] = sources;
    updateActiveV13Project((p) => ({
      ...p,
      // The original file stays in the Files panel; earlier effect steps are reached with undo.
      media: [...(p.media ?? []), ...studioMediaList(p).filter((m) => !p.media?.some((kept) => kept.id === m.id)
        && sources.some((c) => !c.fxTag && c.mediaId === m.id))],
      layers: p.layers.map((l) => l.id !== layer?.id ? l : {
        ...l, clips: l.clips.filter((c) => !rest.some((r) => r.id === c.id)).map((c) => c.id !== first.id ? c : {
          ...c, mediaId, uri, trimStart: 0, stretchRate: 1, duration: rendered.duration, peaks: rendered.peaks, ...patch,
        }),
      }),
    }));
  };
  const applyFx = (fx: ClipFx, semitones = 0, sampleOffset = 0, strength = 20) => {
    if (!clip) return;
    close();
    void runImport(async () => {
      setNotice(t('studioFxWorking'));
      const tag = fx === 'pitch' ? `${FX_TAGS.pitch} ${semitones > 0 ? '+' : ''}${semitones}` : FX_TAGS[fx];
      const rendered = await applyClipFx(project, clip, fx, semitones, sampleOffset, strength);
      await replaceClips([clip], rendered, { fxTag: [clip.fxTag, tag].filter(Boolean).join(' · ') });
      setNotice(t('toastFxApplied'));
    }, t('studioFxFailed'));
  };
  const join = () => {
    if (!layer || layer.clips.length < 2) return;
    const clips = [...layer.clips].sort((a, b) => a.startSec - b.startSec);
    close();
    void runImport(async () => {
      setNotice(t('studioFxWorking'));
      const { startSec, ...rendered } = await joinClips(project, clips);
      await replaceClips(clips, rendered, {
        startSec, gain: 1, fadeIn: false, fadeOut: false, silenced: false, fxTag: 'Join',
      });
      patchV13Ui({ selectedLayerId: layer.id, selectedClipId: clips[0].id });
      setNotice(t('toastJoined'));
    }, t('studioFxFailed'));
  };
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

  const empty = !project.refVideo && isVideoOnly(project);

  return (
    <>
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
      <MissingAudio project={project} />
      <StudioOverview project={project} compact={compact} onSeek={playback.seek} />
      <StudioFiles project={project} compact={compact} busy={busy}
        onImport={() => setDialog('import')} onDropFiles={(files) => void drop(files)}
        onPlace={(item) => placeMedia(item)}
        onRemove={(item) => updateActiveV13Project((p) => ({ ...p, media: p.media?.filter((m) => m.id !== item.id) }))} />
      <StudioTimeline project={project} compact={compact} onSeek={playback.seek} onScrub={playback.scrub}
        onDropMedia={(id, place) => {
          const item = studioMediaList(project).find((m) => m.id === id);
          if (item) placeMedia(item, place);
        }}
        onDropFiles={(files, place) => void drop(files, place)}
        onEditLayer={() => setDialog('layer')} onEditClip={() => setDialog('clip')} />
      {(notice || playbackNotice) && <Text accessibilityLiveRegion="polite" style={studioStyles.label}>{notice ?? t(playbackNotice ?? '')}</Text>}
      {(project.videoHidden || project.refVideo?.type !== 'local') && (
        <VideoDock refVideo={project.refVideo} hidden={project.videoHidden} videoOnly={isVideoOnly(project)} />
      )}

      {dialog === 'tools' && <StudioTools onClose={close} busy={busy} hasVideo={Boolean(project.refVideo)} videoHidden={project.videoHidden}
        onToggleVideo={() => { toggleVideo(); close(); }} onTranscribe={clip ? transcribe : undefined}
        onImport={() => { close(); void pick('transcribe'); }} onVideo={() => { close(); void pick('video'); }}>
        <StudioEffects project={project} layer={layer} clip={clip} busy={busy} onFx={applyFx} onJoin={join}
          onPause={() => playback.stop(false)} />
      </StudioTools>}
      {dialog === 'import' && <StudioImport project={project} onClose={close}
        onPick={() => { close(); void pick('clip'); }} onDropFiles={(files) => { close(); void drop(files); }}
        onReuse={(item, from) => { close(); reuse(item, from); }} />}
      {dialog === 'layer' && layer && <LayerEditor key={layer.id} project={project} layer={layer} onClose={close} />}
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
