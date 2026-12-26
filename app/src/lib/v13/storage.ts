/**
 * Melody Studio v1.3 — Cross-Platform Persistence (Native expo-file-system + Web storage)
 *
 * Persists:
 * - StudioProject[] + activeProjectId + prefs + masterVol
 * - Local audio / refVideo media URIs (copied into documentDirectory on native so they survive restarts)
 * - videoHidden flag per project
 */
import * as FileSystem from 'expo-file-system/legacy';
import { AppState, Platform, ToastAndroid } from 'react-native';

import { getApiBase, getSessionGeneration, hasSessionHint, hasStorageSession, subscribeApiSession } from '@/lib/api';
import { restoreAudio } from '@/lib/audio-store';
import type { FingeringPreference } from '@/lib/v13/fingering';
import { showAlert } from '@/lib/dialog-queue';
import {
  getV13AuthHeaders,
  getV13SyncOwner,
  listV13CloudProjects,
  pushV13CloudProject,
  type V13CloudProject,
  type V13DeletedProject,
} from '@/lib/v13/backend-bridge';
import { translate } from '@/lib/v13/i18n';
import {
  clampMasterVolume,
  createStarterProject,
  createV13ConflictCopy,
  getV13State,
  patchV13Prefs,
  patchV13Transport,
  resetV13Store,
  selectV13Project,
  setV13Projects,
  subscribeV13,
} from '@/state/v13-store';
import { V13_DARK } from '@/theme/v13-tokens';
import type { BackendInstrument, BackendTuningKey, StudioProject, V13Prefs } from '@/types/v13';

const STORAGE_KEY = 'melodify.v13.workspace.v1';
const BACKUPS_KEY = `${STORAGE_KEY}.backups`;
const MEDIA_REF = 'idb:';
/** Ids of audio an effect made. Only these are ever cleaned up; imported and recorded files are not. */
export const FX_MEDIA = 'med_fx';
const localMedia = (uri: string) => /^(blob:|data:)/i.test(uri);
const liveMedia = new Map<string, string>();
const restoredUrls = new Set<string>();
const webMediaKey = (key: string) => /^(med_|v13-)/.test(key) ? key : `v13-${key}`;
const migratedLegacySections = new Set<string>();
/** A queued server transcription, kept on this device only so it can resume after a reload. */
export type PendingTranscription = {
  queueId: string;
  projectId: string;
  instrument: BackendInstrument;
  tuning: BackendTuningKey;
  capo?: number;
  scoreRevision?: number;
  lai?: 'yai' | 'noi';
  fingeringPref?: FingeringPreference;
  consentStoreAudio: boolean;
  clipUri: string;
  /** The part of the file that was sent; unset means all of it. */
  startSec?: number;
  endSec?: number;
  clipDuration: number;
  fileName?: string;
  /** Set once the server lost this job and it was sent again, so that happens only once. */
  resubmitted?: boolean;
};
let pendingTranscriptions: PendingTranscription[] = [];
/** One account's (or the signed-out user's) projects, set aside on this device while someone else uses it. */
type OwnerWorkspace = { projects: StudioProject[]; activeProjectId: string | null };
// Set while a saved workspace exists but could not be read, so autosave cannot replace it with the starter state.
let writesBlocked = false;

interface PersistedWorkspace {
  projects: StudioProject[];
  activeProjectId: string | null;
  prefs: V13Prefs;
  masterVol: number;
  syncOwners?: Record<string, string>;
  syncDeletes?: V13DeletedProject[];
  syncBases?: Record<string, SyncBase>;
  migratedLegacySections?: string[];
  pendingTranscriptions?: PendingTranscription[];
  /** Whose projects these are: a sync owner, or '' for signed-out work. Absent until an account first opens them. */
  owner?: string;
  otherWorkspaces?: Record<string, OwnerWorkspace>;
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
    separatedAudioUri: map(project.separatedAudioUri, keysByUri.get(project.separatedAudioUri ?? '') ?? `v13-${project.id}-stem`),
    refVideo: video?.type === 'local' ? { ...video, uri: map(video.uri, video.mediaId) ?? undefined } : video,
    media: project.media?.map((item) => ({ ...item, uri: map(item.uri, item.id) })),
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
        if (typeof cursor.key === 'string' && (/^(med_|v13-)/.test(cursor.key) || cursor.key.startsWith(STORAGE_KEY))) {
          cursor.delete();
        }
        cursor.continue();
      };
    });
  } finally {
    restoredUrls.forEach((uri) => URL.revokeObjectURL(uri));
    restoredUrls.clear();
    liveMedia.clear();
  }
}

/**
 * Delete effect audio that no saved workspace mentions. Undo lives in memory, so this runs as the page opens and
 * only when no other tab is open: each tab holds a shared lock for as long as it lives.
 */
async function cleanFxMedia(): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (Platform.OS !== 'web' || !locks) return;
  await locks.request('melodify-studio', { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    await mutateWebMedia((store) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        const made = keys.result.filter((key): key is string => typeof key === 'string' && key.startsWith(FX_MEDIA));
        if (!made.length) return;
        const aside = store.get(`${STORAGE_KEY}.unreadable`);
        const backups = store.get(BACKUPS_KEY);
        const saved = store.get(STORAGE_KEY);
        saved.onsuccess = () => {
          if (typeof saved.result !== 'string') return;
          // Every account's projects and queued jobs are in this text, so one search covers them all.
          const used = saved.result + (aside.result ?? '') + (backups.result ?? '');
          for (const key of made) if (!used.includes(key)) store.delete(key);
        };
      };
    });
  }).catch(() => undefined); // tried again next time
  void locks.request('melodify-studio', { mode: 'shared' }, () => new Promise(() => {})).catch(() => undefined);
}

/** A backup file names its audio but does not hold it, so what it names stays on this device for a later import. */
export async function keepBackupMedia(backup: string): Promise<void> {
  const ids = Platform.OS === 'web' ? backup.match(new RegExp(`${FX_MEDIA}_\\w+`, 'g')) : null;
  if (!ids) return;
  await mutateWebMedia((store) => {
    const before = store.get(BACKUPS_KEY);
    before.onsuccess = () => { store.put([...new Set([...(before.result ?? '').split(' '), ...ids])].join(' '), BACKUPS_KEY); };
  });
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

export function getPendingTranscriptions(): PendingTranscription[] {
  return pendingTranscriptions;
}

/** Remember a queued job, or forget it when job is null; saved at once so a reload can find it. */
export function setPendingTranscription(queueId: string, job: PendingTranscription | null): Promise<void> {
  pendingTranscriptions = pendingTranscriptions.filter((p) => p.queueId !== queueId);
  if (job) pendingTranscriptions.push(job);
  return saveV13Workspace();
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
  if (writesBlocked) throw new Error('The saved workspace could not be read, so it is not overwritten');
  const s = getV13State();
  const payload: PersistedWorkspace = {
    projects: s.projects,
    activeProjectId: s.activeProjectId,
    prefs: s.prefs,
    masterVol: s.transport.masterVol,
    syncOwners: Object.fromEntries(syncOwners),
    syncDeletes: [...syncDeletes.values()],
    syncBases: Object.fromEntries(syncBases),
    migratedLegacySections: [...migrated],
    pendingTranscriptions,
    owner: workspaceOwner,
    otherWorkspaces: Object.fromEntries(otherWorkspaces),
  };

  if (Platform.OS === 'web') {
    payload.projects = await encodeWebProjects(payload.projects);
    for (const [owner, other] of otherWorkspaces) {
      payload.otherWorkspaces![owner] = { ...other, projects: await encodeWebProjects(other.projects) };
    }
    const json = JSON.stringify(payload);
    // IndexedDB, not localStorage: localStorage holds only ~5 MB and long transcriptions outgrow it.
    // shortcut: no localStorage fallback when IndexedDB is missing (saves show as failed); add one if a supported browser lacks it.
    await mutateWebMedia((store) => { store.put(json, STORAGE_KEY); });
    window.localStorage?.removeItem(STORAGE_KEY);
    return;
  }

  const path = nativeStorePath();
  if (!path) return;
  // Write beside the old file, then rename over it (atomic on Android): a killed app never leaves half a file.
  await FileSystem.writeAsStringAsync(`${path}.tmp`, JSON.stringify(payload));
  await FileSystem.moveAsync({ from: `${path}.tmp`, to: path });
}

export function loadV13Workspace({ strict = false } = {}): Promise<boolean> {
  return serializeStorage(async () => {
    const loaded = await readWorkspace(strict);
    await cleanFxMedia();
    return loaded;
  }).finally(startSync);
}

async function readWorkspace(strict: boolean): Promise<boolean> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      let stored: unknown;
      await mutateWebMedia((store) => {
        const request = store.get(STORAGE_KEY);
        request.onsuccess = () => { stored = request.result; };
      });
      // Older builds kept it in localStorage; the save that follows a good read moves it into IndexedDB.
      raw = typeof stored === 'string' ? stored : window.localStorage?.getItem(STORAGE_KEY) ?? null;
    } else {
      const path = nativeStorePath();
      if (path) {
        const info = await FileSystem.getInfoAsync(path);
        if (info.exists) raw = await FileSystem.readAsStringAsync(path);
      }
    }
    writesBlocked = false;
    if (!raw) return false;
    let parsed: Partial<PersistedWorkspace>;
    try {
      parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    } catch {
      await keepUnreadableWorkspace(raw);
      return false;
    }
    migratedLegacySections.clear();
    for (const id of parsed.migratedLegacySections ?? []) migratedLegacySections.add(id);
    pendingTranscriptions = Array.isArray(parsed.pendingTranscriptions) ? parsed.pendingTranscriptions : [];
    syncOwners = new Map(Object.entries(parsed.syncOwners ?? {}));
    syncDeletes = new Map((parsed.syncDeletes ?? []).map((snapshot) => [snapshot.id, snapshot]));
    syncBases = new Map(Object.entries(parsed.syncBases ?? {}));
    workspaceOwner = parsed.owner;
    otherWorkspaces = new Map(Object.entries(parsed.otherWorkspaces ?? {}));
    if (Platform.OS === 'web') {
      for (const [owner, other] of otherWorkspaces) otherWorkspaces.set(owner, { ...other, projects: await decodeWebProjects(other.projects) });
    }
    if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
      const projects = Platform.OS === 'web' ? await decodeWebProjects(parsed.projects) : parsed.projects;
      for (const project of projects) syncDeletes.delete(project.id);
      projectsSeen = projects;
      setV13Projects(projects, parsed.activeProjectId ?? projects[0].id);
    }
    if (parsed.prefs) patchV13Prefs(parsed.prefs);
    if (parsed.masterVol !== undefined) {
      patchV13Transport({ masterVol: clampMasterVolume(parsed.masterVol) });
    }
    // A web session that ended while the app was closed leaves no sign-in hint: put its projects away.
    if (workspaceOwner && Platform.OS === 'web' && !hasStorageSession() && !hasSessionHint()) showWorkspace('');
    if (Platform.OS === 'web' && Array.isArray(parsed.projects)) {
      try {
        await writeWorkspace();
      } catch {
        // An IndexedDB quota error must leave the original workspace available.
      }
    }
    return true;
  } catch (error) {
    // It exists but could not be read (or kept aside); it may read fine next launch, so never overwrite it.
    writesBlocked = true;
    if (strict) throw error;
    return false;
  }
}

/** Move a damaged workspace aside (kept until local data is wiped) so the app starts fresh, and tell the user. */
async function keepUnreadableWorkspace(raw: string): Promise<void> {
  if (Platform.OS === 'web') {
    await mutateWebMedia((store) => {
      store.put(raw, `${STORAGE_KEY}.unreadable`);
      store.delete(STORAGE_KEY);
    });
    window.localStorage?.removeItem(STORAGE_KEY);
  } else {
    const path = nativeStorePath();
    if (path) await FileSystem.moveAsync({ from: path, to: `${path}.unreadable` });
  }
  const { lang } = getV13State().prefs;
  showAlert({
    title: translate(lang, 'workspaceUnreadableTitle'),
    message: translate(lang, 'workspaceUnreadableDetail'),
    tone: 'danger',
  });
}

/** What a wipe can fail to remove from this device. */
export type LocalDataPart = 'projects' | 'audio';

/** A wipe left some local data on this device; `parts` says what, so the user can be told and retry. */
export class LocalDataNotCleared extends Error {
  readonly parts: LocalDataPart[];
  constructor(parts: Iterable<LocalDataPart>) {
    super('Local data was not fully cleared');
    this.parts = [...new Set(parts)];
  }
}

/**
 * Forget the persisted v1.3 workspace (`melodify.v13.workspace.v1`) and its kept media, then reset the
 * in-memory store. Called by wipeLocalData() / deleteAccountAndData() so v1.3 projects are wiped too.
 * Rejects with LocalDataNotCleared when a file stays behind.
 */
export function clearV13Workspace(): Promise<void> {
  invalidateSync();
  return serializeStorage(clearWorkspace);
}

async function clearWorkspace(): Promise<void> {
  const failed: LocalDataPart[] = [];
  if (Platform.OS === 'web') {
    // The workspace and its media go in one IndexedDB transaction, so they fail together.
    await clearWebMedia().catch(() => failed.push('projects', 'audio'));
    try {
      if (typeof window !== 'undefined') window.localStorage?.removeItem(STORAGE_KEY);
    } catch {
      failed.push('projects');
    }
  } else {
    const path = nativeStorePath();
    const targets = [
      [path, 'projects'], [path && `${path}.tmp`, 'projects'], [path && `${path}.unreadable`, 'projects'], [nativeMediaDir(), 'audio'],
    ] as const;
    for (const [target, part] of targets) {
      if (target) await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => failed.push(part));
    }
  }
  syncOwners.clear();
  syncDeletes.clear();
  syncBases.clear();
  workspaceOwner = undefined;
  otherWorkspaces.clear();
  migratedLegacySections.clear();
  pendingTranscriptions = [];
  writesBlocked = false;
  invalidateSync();
  projectsSeen = undefined;
  resetV13Store();
  if (failed.length) throw new LocalDataNotCleared(failed);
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

/**
 * Download server audio (the Demucs stem) into app storage, so it still plays offline, signed out and after the
 * server's audio expiry. Falls back to the server URL, which keeps working while it lasts.
 */
export async function keepRemoteMedia(url: string, mediaId: string): Promise<string> {
  try {
    if (Platform.OS === 'web') {
      const res = await fetch(url, { credentials: 'include', headers: getV13AuthHeaders() });
      if (!res.ok) return url;
      return await persistV13Media(mediaId, URL.createObjectURL(await res.blob()), 'stem.wav');
    }
    const cache = (FileSystem as unknown as { cacheDirectory?: string | null }).cacheDirectory;
    if (!cache) return url;
    const download = await FileSystem.downloadAsync(url, `${cache}${mediaId}.wav`, { headers: getV13AuthHeaders() });
    return download.status === 200 ? await persistV13Media(mediaId, download.uri, 'stem.wav') : url;
  } catch {
    return url;
  }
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
type SyncBase = { revision: string; updatedAt: number };
let syncBases = new Map<string, SyncBase>();
let projectsSeen: StudioProject[] | undefined;
let syncStarted = false;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let syncEpoch = 0;
let syncOwner: string | undefined;
let pendingCloud: Promise<unknown> = Promise.resolve();
let lastPull = 0;
let workspaceOwner: string | undefined;
let otherWorkspaces = new Map<string, OwnerWorkspace>();

/**
 * Put `owner`'s projects on screen ('' = signed out) and keep everyone else's on this device, unsynced work
 * included. A workspace nobody owns yet (new install, older save, cleared data) goes to the first account, as
 * before, minus projects another account already synced.
 */
function showWorkspace(owner: string) {
  if (owner === workspaceOwner) return;
  const { projects, activeProjectId } = getV13State();
  let next: OwnerWorkspace;
  if (workspaceOwner === undefined) {
    next = { projects: [], activeProjectId };
    for (const project of projects) {
      const bound = syncOwners.get(project.id);
      if (!bound || bound === owner) next.projects.push(project);
      else {
        const other = otherWorkspaces.get(bound);
        otherWorkspaces.set(bound, { projects: [...other?.projects ?? [], project], activeProjectId: other?.activeProjectId ?? project.id });
      }
    }
  } else {
    otherWorkspaces.set(workspaceOwner, { projects, activeProjectId });
    next = otherWorkspaces.get(owner) ?? { projects: [], activeProjectId: null };
    otherWorkspaces.delete(owner);
  }
  workspaceOwner = owner;
  const shown = next.projects.length ? next.projects : [createStarterProject()];
  const active = shown.find(({ id }) => id === next.activeProjectId)?.id ?? shown[0].id;
  projectsSeen = shown;
  setV13Projects(shown, active);
  // Also clears undo, so Undo cannot bring back a project that was just put away.
  if (active !== activeProjectId) selectV13Project(active);
  void saveV13Workspace().catch(() => undefined);
}

function invalidateSync() {
  clearTimeout(syncTimer);
  syncEpoch++;
  syncOwner = undefined;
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
    for (const id of currentIds) syncDeletes.delete(id);
    for (const { id, updatedAt } of prior) {
      if (!currentIds.has(id) && syncOwners.has(id)) {
        syncDeletes.set(id, { id, updatedAt: Math.max(Date.now(), updatedAt + 1), deleted: true });
      }
    }
    scheduleSync();
  });
  subscribeApiSession(() => {
    // Signing out puts this account's projects away at once. A new or restored session swaps them only when
    // prepareSync learns whose it is, so restoring a session at launch never hides them.
    if (workspaceOwner && !hasStorageSession()) showWorkspace('');
    invalidateSync();
    scheduleSync();
  });
  // Back online, or the tab or app in front again: pull the latest projects, at most once a minute.
  const refresh = () => {
    if (Date.now() - lastPull >= 60_000) syncOwner = undefined;
    scheduleSync();
  };
  AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('online', refresh);
  scheduleSync();
}

function applyCloudProjects(rows: V13CloudProject[], owner: string) {
  const { projects, activeProjectId } = getV13State();
  // The server keeps a row even for a deleted project, so one it no longer lists was lost there: send it again as new.
  const listed = new Set(rows.map(({ snapshot }) => snapshot.id));
  for (const { id } of projects) if (syncOwners.get(id) === owner && !listed.has(id)) syncBases.delete(id);
  const merged = new Map(projects.map((project) => [project.id, project]));
  for (const { snapshot, revision } of rows) {
    const local = merged.get(snapshot.id);
    const boundOwner = syncOwners.get(snapshot.id);
    if (boundOwner && boundOwner !== owner) continue;
    const basis = syncBases.get(snapshot.id);
    if (syncDeletes.has(snapshot.id) || (local && local.updatedAt !== basis?.updatedAt)) continue;
    if (local && revision === basis?.revision) continue;
    syncOwners.set(snapshot.id, owner);
    syncBases.set(snapshot.id, { revision, updatedAt: snapshot.updatedAt });
    if (!('layers' in snapshot)) {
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
  if (active && merged.get(active) !== projects.find(({ id }) => id === activeProjectId)) selectV13Project(active);
}

let webNoticeTimer: ReturnType<typeof setTimeout>;

function showConflictNotice() {
  const message = translate(getV13State().prefs.lang, 'cloudConflictNotice',
    'มีการแก้ไขจากอีกเครื่อง เก็บเวอร์ชันบนคลาวด์และงานจากเครื่องนี้ไว้แล้ว');
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.LONG);
  if (Platform.OS === 'web' && typeof document !== 'undefined' && document.body) {
    let notice = document.getElementById('v13-cloud-conflict');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'v13-cloud-conflict';
      notice.setAttribute('role', 'status');
      Object.assign(notice.style, {
        position: 'fixed', zIndex: '1000', left: '16px', bottom: 'calc(88px + env(safe-area-inset-bottom))',
        maxWidth: 'calc(100% - 32px)', padding: '12px 16px', borderRadius: '12px',
        boxSizing: 'border-box', pointerEvents: 'none',
        backgroundColor: V13_DARK.glassModal, color: V13_DARK.text,
        border: `1px solid ${V13_DARK.borderStrong}`,
      });
      document.body.append(notice);
    }
    notice.textContent = message;
    clearTimeout(webNoticeTimer);
    webNoticeTimer = setTimeout(() => notice.remove(), 8000);
  }
}

function queueCloud<T>(operation: (isCurrent: () => boolean) => Promise<T>): Promise<T> {
  const epoch = syncEpoch;
  const session = getSessionGeneration();
  const isCurrent = () => epoch === syncEpoch && session === getSessionGeneration();
  const next = pendingCloud.then(() => operation(isCurrent));
  pendingCloud = next.catch(() => undefined);
  return next;
}

async function prepareSync(isCurrent: () => boolean) {
  if (!isCurrent() || !hasStorageSession()) return;
  if (!syncOwner) {
    const { owner } = await getV13SyncOwner();
    if (!isCurrent()) return;
    const rows = await listV13CloudProjects();
    if (!isCurrent()) return;
    syncOwner = JSON.stringify([getApiBase(), owner]);
    lastPull = Date.now();
    showWorkspace(syncOwner);
    applyCloudProjects(rows, syncOwner);
    await saveV13Workspace();
  }
  return isCurrent() ? syncOwner : undefined;
}

async function syncProject(id: string, owner: string, isCurrent: () => boolean) {
  const boundOwner = syncOwners.get(id);
  if (!isCurrent() || (boundOwner && boundOwner !== owner)) return;
  const project = syncDeletes.get(id) ?? getV13State().projects.find((p) => p.id === id);
  if (!project) return;
  syncOwners.set(id, owner);
  await saveV13Workspace();
  if (!isCurrent() || (!('layers' in project) && syncDeletes.get(id) !== project)) return;
  let result = await pushV13CloudProject(project, syncBases.get(id)?.revision ?? null);
  if (!isCurrent()) return;
  if ('conflict' in result && !result.conflict) {
    // The server lost this project since the last pull, perhaps others too: nobody edited it, so send it as new and list again.
    syncBases.delete(id);
    syncOwner = undefined;
    scheduleSync();
    result = await pushV13CloudProject(project, null);
    if (!isCurrent()) return;
  }
  if ('saved' in result) {
    syncBases.set(id, { revision: result.saved.revision, updatedAt: project.updatedAt });
    if (syncDeletes.get(id) === project) syncDeletes.delete(id);
    await saveV13Workspace();
    return result.saved.id;
  }

  const { projects, activeProjectId } = getV13State();
  const local = projects.find((p) => p.id === id);
  const copy = local && createV13ConflictCopy(local,
    translate(getV13State().prefs.lang, 'cloudConflictCopy', 'สำเนาจากเครื่องนี้'));
  const remote = result.conflict;
  syncDeletes.delete(id);
  if (remote) syncBases.set(id, { revision: remote.revision, updatedAt: remote.snapshot.updatedAt });
  else syncBases.delete(id);
  if (copy) syncOwners.set(copy.id, owner);
  const next = projects.filter((p) => p.id !== id);
  if (remote && 'layers' in remote.snapshot) next.unshift(remote.snapshot);
  if (copy) next.unshift(copy);
  const active = activeProjectId === id ? copy?.id ?? next[0]?.id : activeProjectId;
  projectsSeen = next;
  setV13Projects(next, active);
  if (active && active !== activeProjectId) selectV13Project(active);
  await saveV13Workspace();
  if (isCurrent()) {
    showConflictNotice();
    if (copy) scheduleSync();
  }
}

export function syncV13ProjectForShare(id: string) {
  return queueCloud(async (isCurrent) => {
    const owner = await prepareSync(isCurrent);
    if (owner) return syncProject(id, owner, isCurrent);
  });
}

async function syncProjects() {
  try {
    await queueCloud(async (isCurrent) => {
      const owner = await prepareSync(isCurrent);
      if (!owner) return;
      for (const { id, updatedAt } of [...getV13State().projects, ...syncDeletes.values()]) {
        if (!isCurrent()) return;
        if (syncDeletes.has(id) || syncBases.get(id)?.updatedAt !== updatedAt) {
          await syncProject(id, owner, isCurrent);
        }
      }
    });
  } catch {
    // Keep unsynced edits on-device so a later change, reconnect or sign-in can retry.
  }
}
