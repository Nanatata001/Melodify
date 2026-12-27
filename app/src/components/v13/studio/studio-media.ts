import { useEffect } from 'react';
import { Platform } from 'react-native';

import { isVideoFile, readDuration } from '@/components/source/source-utils';
import { keepAudio, restoreAudio } from '@/lib/audio-store';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { persistV13Media } from '@/lib/v13/storage';
import { getActiveV13Project, updateActiveV13Project } from '@/state/v13-store';
import type { StudioProject } from '@/types/v13';

export type StudioAsset = { uri: string; name: string; mimeType?: string | null; duration?: number };

const AUDIO_EXT = /\.(wav|mp3|m4a|aac|ogg|opus|flac|webm|aif|aiff|caf)$/i;
const liveUris = new Set<string>();
const restorations = new Map<string, Promise<string | null>>();

export function isStudioVideo(asset: { name: string; mimeType?: string | null }) {
  if (asset.mimeType?.startsWith('audio/')) return false;
  return isVideoFile(asset.name, asset.mimeType) || isVideoFile(asset.name);
}

export function canImportStudioFile(asset: { name: string; mimeType?: string | null }) {
  return Boolean(asset.mimeType?.startsWith('audio/')) || isStudioVideo(asset) || AUDIO_EXT.test(asset.name);
}

export function studioId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function keepStudioAsset(id: string, asset: StudioAsset) {
  if (Platform.OS !== 'web') return persistV13Media(id, asset.uri, asset.name);
  await keepAudio(id, asset.uri, asset.name);
  liveUris.add(asset.uri);
  return asset.uri;
}

/** Null when no sound can be read. Native has no decoder: its peaks are made up, but its length is the file's. */
export async function decodeStudioAsset(asset: StudioAsset) {
  const { peaks, duration } = await v13AudioEngine.decodePeaks(asset.uri, 2000);
  const sec = Platform.OS === 'web' ? duration : asset.duration || await readDuration(asset.uri).catch(() => 0);
  return sec > 0 ? { peaks, duration: sec } : null;
}

function restoreClipUri(mediaId: string) {
  let restoration = restorations.get(mediaId);
  if (!restoration) {
    restoration = restoreAudio(mediaId, null).then((uri) => {
      if (uri) liveUris.add(uri);
      return uri;
    });
    restorations.set(mediaId, restoration);
  }
  return restoration;
}

/** Rehydrate only file URLs from Studio. Remote media and native paths already survive a reload. */
export function useRestoreStudioMedia(project: StudioProject) {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let cancelled = false;
    const stale = new Map<string, string>();
    for (const { uri, mediaId } of [...project.layers.flatMap((layer) => layer.clips), ...(project.media ?? []).map((m) => ({ uri: m.uri, mediaId: m.id }))]) {
      if (mediaId && uri?.startsWith('blob:') && !liveUris.has(uri)) stale.set(mediaId, uri);
    }
    if (!stale.size) return;
    void Promise.all([...stale].map(async ([id, uri]) => [uri, await restoreClipUri(id)] as const)).then((pairs) => {
      if (cancelled || getActiveV13Project()?.id !== project.id) return;
      const restored = new Map(pairs.filter(([, uri]) => uri));
      if (!restored.size) return;
      updateActiveV13Project((p) => ({
        ...p,
        sourceAudioUri: p.sourceAudioUri ? restored.get(p.sourceAudioUri) ?? p.sourceAudioUri : p.sourceAudioUri,
        media: p.media?.map((m) => ({ ...m, uri: m.uri ? restored.get(m.uri) ?? m.uri : m.uri })),
        layers: p.layers.map((layer) => ({
          ...layer,
          clips: layer.clips.map((clip) => ({ ...clip, uri: clip.uri ? restored.get(clip.uri) ?? clip.uri : clip.uri })),
        })),
      }), { recordUndo: false });
    });
    return () => { cancelled = true; };
  }, [project]);
}
