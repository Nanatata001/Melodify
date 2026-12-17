/**
 * Melody Studio v1.3 — Cross-Platform Persistence (Native expo-file-system + Web storage)
 *
 * Persists:
 * - StudioProject[] + activeProjectId + prefs + eq + masterVol
 * - Local audio / refVideo media URIs (copied into documentDirectory on native so they survive restarts)
 * - videoHidden flag per project
 */
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { getApiBase, getSessionGeneration, hasStorageSession, subscribeApiSession } from '@/lib/api';
import { restoreAudio } from '@/lib/audio-store';
import {
  getV13SyncOwner,
  listV13CloudProjects,
  pushV13CloudProject,
  type V13CloudProject,
  type V13DeletedProject,
} from '@/lib/v13/backend-bridge';
import {
  clampMasterVolume,
  getV13State,
  patchV13Eq,
  patchV13Prefs,
  patchV13Transport,
  resetV13Store,
  selectV13Project,
  setV13Projects,
  subscribeV13,
} from '@/state/v13-store';
import type { EqSettings, StudioProject, V13Prefs } from '@/types/v13';

const STORAGE_KEY = 'melodify.v13.workspace.v1';
const MEDIA_REF = 'idb:';
const localMedia = (uri: string) => /^(blob:|data:)/i.test(uri);
const liveMedia = new Map<string, string>();
const restoredUrls = new Set<string>();
const webMediaKey = (key: string) => /^(med_|v13-)/.test(key) ? key : `v13-${key}`;
const migratedLegacySections = new Set<string>();

interface PersistedWorkspace {
  projects: StudioProject[];
  activeProjectId: string | null;
  prefs: V13Prefs;
  eq: EqSettings;
  masterVol: number;
  syncOwners?: Record<string, string>;
  syncDeletes?: V13DeletedProject[];
  migratedLegacySections?: string[];
}

type MediaUri = string | null | undefined;

function mapProjectMedia(project: StudioProject, map: (uri: MediaUri, key: string) => MediaUri): StudioProject {
  const keysByUri = new Map<string, string>();
  for (const layer of project.layers) {
    for (const clip of layer.clips) {
      if (clip.uri) keysByUri.set(clip.uri, clip.mediaId ?? `v13-${project.id}-${clip.id}`);
    }
  }
  const sourceKey = keysByUri.get(project.sourceAudioUri ?? '') ?? `v13-${project.id}-source`;
  const video = project.refVideo;
  return {
    ...project,
    sourceAudioUri: map(project.sourceAudioUri, sourceKey),
    separatedAudioUri: map(project.separatedAudioUri, `v13-${project.id}-stem`),
    refVideo: video?.type === 'local' ? { ...video, uri: map(video.uri, video.mediaId) ?? undefined } : video,
    layers: project.layers.map((layer) => {
      const clips = layer.clips.map((clip) => ({
        ...clip,
        uri: map(clip.uri, clip.mediaId ?? `v13-${project.id}-${clip.id}`),
      }));
      return { ...layer, clips, missingMedia: clips.some((clip) => Boolean(clip.mediaId && !clip.uri && !clip.synthNotes)) };
    }),
  };
}

async function encodeWebProjects(projects: StudioProject[]) {
  const writes = new Map<string, string>();
  const encoded = projects.map((project) => mapProjectMedia(project, (uri, key) => {
    if (!uri || !localMedia(uri)) return uri;
    const id = webMediaKey(key);
    if (liveMedia.get(id) !== uri) writes.set(id, uri);
    return MEDIA_REF + id;
  }));
  for (const [id, uri] of writes) {
    const previous = id.startsWith('med_') && uri.startsWith('blob:') ? await restoreAudio(id, null) : null;
    if (previous) URL.revokeObjectURL(previous);
    else await writeWebMedia(id, uri);
    liveMedia.set(id, uri);
  }
  return encoded;
}

async function decodeWebProjects(projects: StudioProject[]) {
  const reads = new Map<string, string | null>();
  const remember = (uri: MediaUri, key: string): MediaUri => {
    if (uri?.startsWith(MEDIA_REF)) reads.set(uri.slice(MEDIA_REF.length), null);
    else if (uri?.startsWith('blob:') && !reads.has(key)) reads.set(key, null);
    return uri;
  };
  for (const project of projects) {
    mapProjectMedia(project, remember);
    if (project.refVideo?.type === 'local' && !project.refVideo.uri) remember(MEDIA_REF + project.refVideo.mediaId, '');
  }
  for (const key of reads.keys()) {
    const live = liveMedia.get(key);
    const uri = live?.startsWith('blob:') ? live : await restoreAudio(key, null);
    if (!uri) continue;
    if (uri !== live) restoredUrls.add(uri);
    liveMedia.set(key, uri);
    reads.set(key, uri);
  }
  return projects.map((project) => {
    const video = project.refVideo;
    const restored = mapProjectMedia(project, (uri, key) => {
      if (uri?.startsWith(MEDIA_REF)) return reads.get(uri.slice(MEDIA_REF.length)) ?? null;
      if (uri?.startsWith('blob:')) return reads.get(key) ?? null;
      return uri;
    });
    const videoUri = video?.type === 'local' && !video.uri ? reads.get(video.mediaId) : null;
    return video?.type === 'local' && videoUri ? { ...restored, refVideo: { ...video, uri: videoUri } } : restored;
  });
}

async function mutateWebMedia(mutate: (store: IDBObjectStore) => void) {
  // Studio imports and legacy audio share this database. Only delete v1.3 keys.
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('melodify-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('files', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      mutate(transaction.objectStore('files'));
    });
  } finally {
    db.close();
  }
}

async function writeWebMedia(key: string, uri: string) {
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`Media read failed (${response.status})`);
  const blob = await response.blob();
  await mutateWebMedia((store) => { store.put(blob, key); });
}

async function clearWebMedia() {
  if (typeof indexedDB === 'undefined') return;
  try {
    await mutateWebMedia((store) => {
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && /^(med_|v13-)/.test(cursor.key)) cursor.delete();
        cursor.continue();
      };
    });
  } finally {
    restoredUrls.forEach((uri) => URL.revokeObjectURL(uri));
    restoredUrls.clear();
    liveMedia.clear();
  }
}

let pendingStorage: Promise<unknown> = Promise.resolve();
function serializeStorage<T>(operation: () => Promise<T>): Promise<T> {
  const next = pendingStorage.then(operation);
  pendingStorage = next.catch(() => undefined);
  return next;
}

function nativeStorePath(): string | null {
  const dir = (FileSystem as unknown as { documentDirectory?: string | null }).documentDirectory;
  return dir ? `${dir}melodify-v13-workspace.json` : null;
}

function nativeMediaDir(): string | null {
  const dir = (FileSystem as unknown as { documentDirectory?: string | null }).documentDirectory;
  return dir ? `${dir}melodify-v13-media/` : null;
}

export function saveV13Workspace(): Promise<void> {
  return serializeStorage(() => writeWorkspace());
}

export function hasMigratedLegacySection(id: string): boolean {
  return migratedLegacySections.has(id);
}

export function saveV13LegacyMigration(sectionIds: string[]): Promise<void> {
  return serializeStorage(async () => {
    const next = new Set([...migratedLegacySections, ...sectionIds]);
    await writeWorkspace(next);
    for (const id of sectionIds) migratedLegacySections.add(id);
  });
}

async function writeWorkspace(migrated = migratedLegacySections): Promise<void> {
  const s = getV13State();
  const payload: PersistedWorkspace = {
    projects: s.projects,
    activeProjectId: s.activeProjectId,
    prefs: s.prefs,
    eq: s.eq,
    masterVol: s.transport.masterVol,
    syncOwners: Object.fromEntries(syncOwners),
    syncDeletes: [...syncDeletes.values()],
    migratedLegacySections: [...migrated],
  };

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.localStorage) {
      payload.projects = await encodeWebProjects(payload.projects);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    }
    return;
  }

  const path = nativeStorePath();
  if (!path) return;
  await FileSystem.writeAsStringAsync(path, JSON.stringify(payload));
}

export function loadV13Workspace({ strict = false } = {}): Promise<boolean> {
  return serializeStorage(() => readWorkspace(strict)).finally(startSync);
}

async function readWorkspace(strict: boolean): Promise<boolean> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw = typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(STORAGE_KEY)
        : null;
    } else {
      const path = nativeStorePath();
      if (path) {
        const info = await FileSystem.getInfoAsync(path);
        if (info.exists) raw = await FileSystem.readAsStringAsync(path);
      }
    }
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    migratedLegacySections.clear();
    for (const id of parsed.migratedLegacySections ?? []) migratedLegacySections.add(id);
    syncOwners = new Map(Object.entries(parsed.syncOwners ?? {}));
    syncDeletes = new Map((parsed.syncDeletes ?? []).map((snapshot) => [snapshot.id, snapshot]));
    if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
      const projects = Platform.OS === 'web' ? await decodeWebProjects(parsed.projects) : parsed.projects;
      projectsSeen = projects;
      setV13Projects(projects, parsed.activeProjectId ?? projects[0].id);
    }
    if (parsed.prefs) patchV13Prefs(parsed.prefs);
    if (parsed.eq) patchV13Eq(parsed.eq);
    if (parsed.masterVol !== undefined) {
      patchV13Transport({ masterVol: clampMasterVolume(parsed.masterVol) });
    }
    if (Platform.OS === 'web' && Array.isArray(parsed.projects)) {
      try {
        await writeWorkspace();
      } catch {
        // An IndexedDB quota error must leave the original workspace available.
      }
    }
    return true;
  } catch (error) {
    if (strict) throw error;
    return false;
  }
}

/**
 * Forget the persisted v1.3 workspace (`melodify.v13.workspace.v1`) and its kept media, then reset the
 * in-memory store. Called by wipeLocalData() / deleteAccountAndData() so v1.3 projects are wiped too.
 */
export function clearV13Workspace(): Promise<void> {
  invalidateSync();
  return serializeStorage(clearWorkspace);
}

async function clearWorkspace(): Promise<void> {
  if (Platform.OS === 'web') {
    await clearWebMedia();
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } else {
    const path = nativeStorePath();
    const media = nativeMediaDir();
    for (const target of [path, media]) {
      if (!target) continue;
      try {
        await FileSystem.deleteAsync(target, { idempotent: true });
      } catch {
        /* best effort */
      }
    }
  }
  syncOwners.clear();
  syncDeletes.clear();
  migratedLegacySections.clear();
  invalidateSync();
  projectsSeen = undefined;
  resetV13Store();
}

/** Keep a picked/recorded audio or reference video file in persistent app storage on native. */
export async function persistV13Media(
  mediaId: string,
  sourceUri: string,
  fileName = 'media.bin',
): Promise<string> {
  if (/^https?:\/\//i.test(sourceUri)) {
    return sourceUri;
  }
  if (Platform.OS === 'web') {
    await serializeStorage(async () => {
      const key = webMediaKey(mediaId);
      await writeWebMedia(key, sourceUri);
      liveMedia.set(key, sourceUri);
    });
    return sourceUri;
  }
  const dir = nativeMediaDir();
  if (!dir) return sourceUri;
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
  const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : '.bin';
  const target = `${dir}${mediaId.replace(/[^a-zA-Z0-9_-]/g, '_')}${ext}`;
  if (sourceUri !== target) {
    await FileSystem.copyAsync({ from: sourceUri, to: target });
  }
  return target;
}

export async function deleteV13Media(uri: string | null | undefined): Promise<void> {
  if (!uri || Platform.OS === 'web' || /^https?:\/\//i.test(uri)) return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    /* best effort */
  }
}

let syncOwners = new Map<string, string>();
let syncDeletes = new Map<string, V13DeletedProject>();
let projectsSeen: StudioProject[] | undefined;
let syncStarted = false;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let syncEpoch = 0;
let syncing = false;
let syncAgain = false;
let syncOwner: string | undefined;
const syncedVersions = new Map<string, number>();

function invalidateSync() {
  clearTimeout(syncTimer);
  syncEpoch++;
  syncAgain = false;
  syncOwner = undefined;
  syncedVersions.clear();
}

function scheduleSync() {
  clearTimeout(syncTimer);
  if (!hasStorageSession() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  syncTimer = setTimeout(() => void syncProjects(), 600);
}

function startSync() {
  if (syncStarted) return;
  syncStarted = true;
  projectsSeen = getV13State().projects;
  subscribeV13(() => {
    const { projects, activeProjectId } = getV13State();
    if (projects === projectsSeen) return;
    const prior = projectsSeen;
    projectsSeen = projects;
    if (!prior) return;
    const previousById = new Map(prior.map((project) => [project.id, project]));
    // Undo and redo restore older snapshots, but the edit itself is new.
    const revised = projects.map((project) => {
      const previous = previousById.get(project.id);
      return previous && previous !== project && previous.updatedAt >= project.updatedAt
        ? { ...project, updatedAt: Math.max(Date.now(), previous.updatedAt + 1) }
        : project;
    });
    if (revised.some((project, index) => project !== projects[index])) {
      projectsSeen = revised;
      setV13Projects(revised, activeProjectId);
    }
    const currentIds = new Set(projects.map((project) => project.id));
    for (const { id, updatedAt } of prior) {
      if (!currentIds.has(id) && syncOwners.has(id)) {
        syncDeletes.set(id, { id, updatedAt: Math.max(Date.now(), updatedAt + 1), deleted: true });
      }
    }
    scheduleSync();
  });
  subscribeApiSession(() => {
    invalidateSync();
    scheduleSync();
  });
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('online', scheduleSync);
  scheduleSync();
}

function applyCloudProjects(rows: V13CloudProject[], owner: string) {
  const { projects, activeProjectId } = getV13State();
  const merged = new Map(projects.map((project) => [project.id, project]));
  for (const { snapshot } of rows) {
    const local = merged.get(snapshot.id);
    const boundOwner = syncOwners.get(snapshot.id);
    if (boundOwner && boundOwner !== owner) continue;
    syncOwners.set(snapshot.id, owner);
    syncedVersions.set(snapshot.id, snapshot.updatedAt);
    const pendingDelete = syncDeletes.get(snapshot.id);
    if (pendingDelete && pendingDelete.updatedAt > snapshot.updatedAt) continue;
    syncDeletes.delete(snapshot.id);
    if (local && local.updatedAt > snapshot.updatedAt) continue;
    if ('deleted' in snapshot) {
      merged.delete(snapshot.id);
      continue;
    }

    const localUris = new Map<string, string>();
    if (local) mapProjectMedia(local, (uri, key) => {
      if (uri) localUris.set(key, uri);
      return uri;
    });
    const restored = mapProjectMedia(snapshot, (uri, key) => uri ?? localUris.get(key));
    merged.set(snapshot.id, { ...restored, sourceAudioUri: snapshot.sourceAudioUri ?? local?.sourceAudioUri });
  }
  const next = [...merged.values()];
  if (next.length === projects.length && next.every((project, index) => project === projects[index])) return;
  const active = activeProjectId && merged.has(activeProjectId) ? activeProjectId : next[0]?.id;
  projectsSeen = next;
  setV13Projects(next, active);
  if (active && active !== activeProjectId) selectV13Project(active);
}

async function syncProjects() {
  if (!hasStorageSession() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  const epoch = syncEpoch;
  const session = getSessionGeneration();
  const base = getApiBase();
  const isCurrent = () => epoch === syncEpoch && session === getSessionGeneration();
  try {
    if (!syncOwner) {
      const { owner } = await getV13SyncOwner();
      if (!isCurrent()) return;
      const rows = await listV13CloudProjects();
      if (!isCurrent()) return;
      syncOwner = JSON.stringify([base, owner]);
      applyCloudProjects(rows, syncOwner);
      await saveV13Workspace();
    }
    const owner = syncOwner;
    for (const project of [...getV13State().projects, ...syncDeletes.values()]) {
      if (!isCurrent()) return;
      const boundOwner = syncOwners.get(project.id);
      if (boundOwner && boundOwner !== owner) continue;
      if (syncedVersions.get(project.id) === project.updatedAt) continue;
      if (!boundOwner) {
        syncOwners.set(project.id, owner);
        await saveV13Workspace();
        if (!isCurrent()) return;
      }
      const snapshot = 'deleted' in project ? project : mapProjectMedia(project, (uri) =>
        uri?.startsWith(`${base}/api/`) ? uri : undefined);
      const row = await pushV13CloudProject(snapshot);
      if (!isCurrent()) return;
      applyCloudProjects([row], owner);
      if ('deleted' in project) await saveV13Workspace();
    }
  } catch {
    // Keep unsynced edits on-device so a later change, reconnect or sign-in can retry.
  } finally {
    syncing = false;
    if (syncAgain) {
      syncAgain = false;
      scheduleSync();
    }
  }
}
