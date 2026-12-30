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

import { getApiBase, getSessionGeneration, hasSessionHint, hasStorageSession, isUnreachable, subscribeApiSession } from '@/lib/api';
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
  isUntouchedStarter,
  createV13ConflictCopy,
  getActiveV13Project,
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
/** Web, localStorage: the open song of a page that closed before it was saved. */
const UNSAVED_KEY = `${STORAGE_KEY}.unsaved`;
/** What this tab wrote or found there, until a save here holds it. */
let leftBehind: string | null = null;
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
// Set while a saved workspace exists but could not be read, so autosave cannot replace it with the starter state,
// and once another tab erased this device, so nothing of this tab goes back.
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

/** A saved workspace the way this module keeps it in memory. */
type Workspace = Pick<PersistedWorkspace, 'projects' | 'activeProjectId' | 'owner'> & Partial<Pick<PersistedWorkspace, 'prefs' | 'masterVol'>> & {
  syncOwners: Map<string, string>;
  syncDeletes: Map<string, V13DeletedProject>;
  syncBases: Map<string, SyncBase>;
  jobs: Map<string, PendingTranscription>;
  others: Map<string, OwnerWorkspace>;
};
/** The workspace this tab last read or wrote: `text` is what was stored, and anything different in memory was changed here since. */
let lastSeen: (Workspace & { text?: string }) | undefined;
/** Web: tells the other open tabs that this one saved. */
let tabs: BroadcastChannel | undefined;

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
    else {
      // An address from another device or a closed page holds nothing: it must not stop everything else from being saved.
      const blob = await readMedia(uri).catch(() => null);
      if (!blob) continue;
      await mutateWebMedia((store) => { store.put(blob, id); });
    }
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
  // Studio imports and legacy audio share this database. Only delete v1.3 keys and the audio of an unsent draft.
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

async function readMedia(uri: string): Promise<Blob> {
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`Media read failed (${response.status})`);
  return response.blob();
}

async function writeWebMedia(key: string, uri: string) {
  const blob = await readMedia(uri);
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
        if (typeof cursor.key === 'string' && (/^(med_|v13-|draft-)/.test(cursor.key) || cursor.key.startsWith(STORAGE_KEY))) {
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
    await writeWorkspace(sectionIds);
    for (const id of sectionIds) migratedLegacySections.add(id);
  });
}

function inMemory(): Workspace & Pick<PersistedWorkspace, 'prefs' | 'masterVol'> {
  const { projects, activeProjectId, prefs, transport } = getV13State();
  return {
    projects, activeProjectId, prefs, masterVol: transport.masterVol, owner: workspaceOwner, others: new Map(otherWorkspaces),
    syncOwners: new Map(syncOwners), syncDeletes: new Map(syncDeletes), syncBases: new Map(syncBases),
    jobs: new Map(pendingTranscriptions.map((job) => [job.queueId, job])),
  };
}

async function writeWorkspace(migrating: string[] = []): Promise<void> {
  if (writesBlocked) throw new Error('The saved workspace could not be read, so it is not overwritten');
  const now = inMemory();
  const payload: PersistedWorkspace = {
    projects: now.projects,
    activeProjectId: now.activeProjectId,
    prefs: now.prefs,
    masterVol: now.masterVol,
    syncOwners: Object.fromEntries(now.syncOwners),
    syncDeletes: [...now.syncDeletes.values()],
    syncBases: Object.fromEntries(now.syncBases),
    migratedLegacySections: [...new Set([...migratedLegacySections, ...migrating])],
    pendingTranscriptions: [...now.jobs.values()],
    owner: now.owner,
    otherWorkspaces: Object.fromEntries(now.others),
  };

  if (Platform.OS === 'web') {
    payload.projects = await encodeWebProjects(payload.projects);
    for (const [owner, other] of now.others) {
      payload.otherWorkspaces![owner] = { ...other, projects: await encodeWebProjects(other.projects) };
    }
    const json = JSON.stringify(payload);
    let found: unknown;
    // Every tab saves the whole workspace, so write only over what this tab last read or wrote.
    const mayReplace = (text: unknown) => text === lastSeen?.text;
    // IndexedDB, not localStorage: localStorage holds only ~5 MB and long transcriptions outgrow it.
    // shortcut: no localStorage fallback when IndexedDB is missing (saves show as failed); add one if a supported browser lacks it.
    await mutateWebMedia((store) => {
      const stored = store.get(STORAGE_KEY);
      stored.onsuccess = () => {
        found = stored.result;
        if (found !== json && mayReplace(found)) store.put(json, STORAGE_KEY);
      };
    });
    if (found !== json && !mayReplace(found)) {
      if (typeof found !== 'string') {
        writesBlocked = true;
        throw new Error('Workspace was cleared in another tab');
      }
      await takeOtherTab(found);
      return writeWorkspace(migrating);
    }
    lastSeen = { ...now, text: json };
    if (found !== json) tabs?.postMessage('saved');
    window.localStorage?.removeItem(STORAGE_KEY);
    // The song this tab left there is saved now; one that another tab left is not this tab's to drop.
    if (leftBehind && window.localStorage?.getItem(UNSAVED_KEY) === leftBehind) window.localStorage.removeItem(UNSAVED_KEY);
    leftBehind = null;
    return;
  }

  const path = nativeStorePath();
  if (!path) return;
  // Write beside the old file, then rename over it (atomic on Android): a killed app never leaves half a file.
  await FileSystem.writeAsStringAsync(`${path}.tmp`, JSON.stringify(payload));
  await FileSystem.moveAsync({ from: `${path}.tmp`, to: path });
}

/** Web: the page may be gone before an IndexedDB save ends, so the open song also goes where it is written at once. */
export function keepUnsavedProject(): void {
  const project = getActiveV13Project();
  if (Platform.OS !== 'web' || writesBlocked || !project) return;
  const text = JSON.stringify({ owner: workspaceOwner ?? '', project });
  try {
    window.localStorage.setItem(UNSAVED_KEY, text);
    leftBehind = text;
  } catch {
    // Too big for localStorage: the save that is running now is its only chance.
  }
}

/** Put the song a closing page left behind back into the saved workspace, unless that has a newer version of it. */
function addLeftBehind(workspace: Partial<PersistedWorkspace>): void {
  try {
    leftBehind = window.localStorage?.getItem(UNSAVED_KEY) ?? null;
    const left = leftBehind ? JSON.parse(leftBehind) as { owner: string; project: StudioProject } : null;
    if (!left || left.owner !== (workspace.owner ?? '')) return;
    const projects = workspace.projects ?? [];
    const saved = projects.find(({ id }) => id === left.project.id);
    if (saved && saved.updatedAt >= left.project.updatedAt) return;
    // A song the account had that is gone now was deleted in another tab: only a newer edit brings it back.
    const deletedAt = workspace.syncDeletes?.find(({ id }) => id === left.project.id)?.updatedAt ?? workspace.syncBases?.[left.project.id]?.updatedAt;
    if (!saved && deletedAt !== undefined && deletedAt >= left.project.updatedAt) return;
    workspace.projects = saved ? projects.map((project) => (project === saved ? left.project : project)) : [left.project, ...projects];
    workspace.activeProjectId = left.project.id;
  } catch {
    // Unreadable: the saved workspace stands as it is.
  }
}

export function loadV13Workspace({ strict = false } = {}): Promise<boolean> {
  return serializeStorage(async () => {
    const loaded = await readWorkspace(strict);
    await cleanFxMedia();
    // Songs and audio live in this browser: ask it not to clear them when space runs low. Firefox would open a prompt.
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && !/Firefox/.test(navigator.userAgent ?? '')) {
      void navigator.storage?.persist?.().catch(() => undefined);
    }
    return loaded;
  }).finally(startSync);
}

/** The workspace text in IndexedDB, if there is one. */
async function storedText(): Promise<string | undefined> {
  let stored: unknown;
  await mutateWebMedia((store) => {
    const request = store.get(STORAGE_KEY);
    request.onsuccess = () => { stored = request.result; };
  });
  return typeof stored === 'string' ? stored : undefined;
}

async function decodeWorkspace(parsed: Partial<PersistedWorkspace>): Promise<Workspace> {
  const decode = async (projects: StudioProject[]) => Platform.OS === 'web' ? decodeWebProjects(projects) : projects;
  const others = new Map(Object.entries(parsed.otherWorkspaces ?? {}));
  for (const [owner, other] of others) others.set(owner, { ...other, projects: await decode(other.projects) });
  return {
    projects: Array.isArray(parsed.projects) ? await decode(parsed.projects) : [],
    activeProjectId: parsed.activeProjectId ?? null, prefs: parsed.prefs, masterVol: parsed.masterVol, owner: parsed.owner, others,
    syncOwners: new Map(Object.entries(parsed.syncOwners ?? {})),
    syncDeletes: new Map((parsed.syncDeletes ?? []).map((snapshot) => [snapshot.id, snapshot])),
    syncBases: new Map(Object.entries(parsed.syncBases ?? {})),
    jobs: new Map((Array.isArray(parsed.pendingTranscriptions) ? parsed.pendingTranscriptions : []).map((job) => [job.queueId, job])),
  };
}

/** What another tab saved, with everything added, edited or removed here since `before` put back on top. */
function withOwnChanges<T>(before: Map<string, T>, now: Map<string, T>, theirs: Map<string, T>): Map<string, T> {
  const merged = new Map(theirs);
  for (const [id, value] of now) if (value !== before.get(id)) merged.set(id, value);
  for (const id of before.keys()) if (!now.has(id)) merged.delete(id);
  return merged;
}

/** Every project in a workspace, set-aside ones included, and whose each one is. */
function byId({ owner, projects, others }: Workspace) {
  const all = [...[...others].map(([whose, other]) => [whose, other.projects] as const), [owner, projects] as const];
  return {
    projects: new Map(all.flatMap(([, list]) => list.map((project) => [project.id, project] as const))),
    owners: new Map(all.flatMap(([whose, list]) => list.map(({ id }) => [id, whose] as const))),
  };
}

/**
 * Another tab saved since this one last read or wrote: show its work here and keep what changed here since. When both
 * changed the same project, both versions stay. Which account's projects are on screen never changes.
 */
async function takeOtherTab(text: string): Promise<void> {
  const parsed = JSON.parse(text) as Partial<PersistedWorkspace>;
  const read = await decodeWorkspace(parsed);
  // No await from here on: an edit made while that was read is a change made here like any other.
  const now = inMemory();
  const before = lastSeen ?? now;
  const known = byId(before);
  const mine = byId(now);
  // A project they did not touch keeps its object, so nothing redraws for it.
  const same = (project: StudioProject) => {
    const had = known.projects.get(project.id);
    return had && had.updatedAt === project.updatedAt && JSON.stringify(had) === JSON.stringify(project) ? had : project;
  };
  const theirs: Workspace = {
    ...read, projects: read.projects.map(same),
    others: new Map([...read.others].map(([owner, other]) => [owner, { ...other, projects: other.projects.map(same) }])),
  };
  const their = byId(theirs);
  const projects = withOwnChanges(known.projects, mine.projects, their.projects);
  const owners = withOwnChanges(known.owners, mine.owners, their.owners);
  let copied = false;
  for (const [id, project] of their.projects) {
    const own = mine.projects.get(id);
    const was = known.projects.get(id);
    if (own && own !== was && !now.owner && !known.owners.get(id) && their.owners.get(id)) {
      // A sign-in claimed the original while the guest was still editing.
      const copy = createV13ConflictCopy(own, translate(now.prefs.lang, 'cloudConflictCopy'));
      projects.set(id, project);
      projects.set(copy.id, copy);
      owners.set(copy.id, '');
      copied = true;
      continue;
    }
    if (own === was || project === was) continue;
    // Identical results can arrive independently. Equal timestamps alone do not imply equal edits.
    if (own && JSON.stringify({ ...own, updatedAt: 0 }) === JSON.stringify({ ...project, updatedAt: 0 })) continue;
    const copy = createV13ConflictCopy(project, translate(now.prefs.lang, 'cloudConflictCopy', 'สำเนาจากเครื่องนี้'));
    projects.set(copy.id, copy);
    owners.set(copy.id, their.owners.get(id));
    copied = true;
  }

  // Only a verified sign-in in this tab can select a private workspace.
  if (workspaceOwner === undefined && theirs.owner !== undefined) workspaceOwner = '';
  const lists = new Map<string | undefined, StudioProject[]>([[workspaceOwner, []]]);
  for (const [id, project] of projects) {
    const owner = owners.get(id) ?? workspaceOwner;
    const list = lists.get(owner);
    if (list) list.push(project);
    else lists.set(owner, [project]);
  }
  const shown = lists.get(workspaceOwner)!;
  const activeIn = (workspace: Workspace, owner: string) => (
    workspace.owner === owner ? workspace.activeProjectId : workspace.others.get(owner)?.activeProjectId);
  otherWorkspaces = new Map([...lists].flatMap(([owner, list]) => owner === undefined || owner === workspaceOwner ? []
    : [[owner, { projects: list, activeProjectId: activeIn(now, owner) ?? activeIn(theirs, owner) ?? null }]]));
  syncOwners = withOwnChanges(before.syncOwners, now.syncOwners, theirs.syncOwners);
  syncDeletes = withOwnChanges(before.syncDeletes, now.syncDeletes, theirs.syncDeletes);
  for (const { id } of shown) syncDeletes.delete(id);
  syncBases = withOwnChanges(before.syncBases, now.syncBases, theirs.syncBases);
  pendingTranscriptions = [...withOwnChanges(before.jobs, now.jobs, theirs.jobs).values()];
  for (const id of parsed.migratedLegacySections ?? []) migratedLegacySections.add(id);

  lastSeen = { ...theirs, text };
  if (now.prefs === before.prefs) {
    // Only when they differ: a new object would be saved again, and two tabs would answer each other forever.
    if (Object.entries(theirs.prefs ?? {}).some(([key, value]) => value !== now.prefs[key as keyof V13Prefs])) patchV13Prefs(theirs.prefs!);
    lastSeen.prefs = getV13State().prefs;
  }
  if (now.masterVol === before.masterVol && theirs.masterVol !== undefined) patchV13Transport({ masterVol: clampMasterVolume(theirs.masterVol) });
  showProjects(shown.length ? shown : [createStarterProject()], [now.activeProjectId, theirs.activeProjectId]);
  if (copied) scheduleSync();
}

/** Out of sight this waits until the tab is in front again: redrawing there could slow the tab in use. */
function showOtherTabsWork(): void {
  if (Platform.OS !== 'web' || AppState.currentState === 'background') return;
  void serializeStorage(async () => {
    const text = await storedText();
    if (text !== undefined && text !== lastSeen?.text) await takeOtherTab(text);
  }).catch(() => undefined); // the next save here meets the same text and tries again
}

/** Undo history goes when the open project was replaced, or Undo would bring the older one back over it. */
function showProjects(next: StudioProject[], wanted: (string | null)[]) {
  const { projects, activeProjectId } = getV13State();
  if (next.length === projects.length && next.every((project, index) => project === projects[index])) return;
  const byProjectId = new Map(next.map((project) => [project.id, project]));
  const active = byProjectId.get(wanted.find((id) => id !== null && byProjectId.has(id)) ?? '') ?? next[0];
  projectsSeen = next;
  setV13Projects(next, active?.id);
  if (active && active !== projects.find(({ id }) => id === activeProjectId)) selectV13Project(active.id);
}

async function readWorkspace(strict: boolean): Promise<boolean> {
  try {
    let raw: string | null = null;
    let text: string | undefined;
    if (Platform.OS === 'web') {
      text = await storedText();
      // Older builds kept it in localStorage; the save that follows a good read moves it into IndexedDB.
      raw = text ?? window.localStorage?.getItem(STORAGE_KEY) ?? null;
    } else {
      const path = nativeStorePath();
      if (path) {
        const info = await FileSystem.getInfoAsync(path);
        if (info.exists) raw = await FileSystem.readAsStringAsync(path);
      }
    }
    writesBlocked = false;
    lastSeen = { ...inMemory(), text };
    if (!raw && !(Platform.OS === 'web' && window.localStorage?.getItem(UNSAVED_KEY))) return false;
    let parsed: Partial<PersistedWorkspace>;
    try {
      parsed = JSON.parse(raw ?? '{}') as Partial<PersistedWorkspace>;
    } catch {
      await keepUnreadableWorkspace(raw ?? '');
      lastSeen.text = undefined;
      return false;
    }
    if (Platform.OS === 'web') addLeftBehind(parsed);
    const read = await decodeWorkspace(parsed);
    migratedLegacySections.clear();
    for (const id of parsed.migratedLegacySections ?? []) migratedLegacySections.add(id);
    pendingTranscriptions = [...read.jobs.values()];
    ({ syncOwners, syncDeletes, syncBases, owner: workspaceOwner, others: otherWorkspaces } = read);
    if (read.projects.length) {
      for (const project of read.projects) syncDeletes.delete(project.id);
      projectsSeen = read.projects;
      setV13Projects(read.projects, read.activeProjectId ?? read.projects[0].id);
    }
    if (read.prefs) patchV13Prefs(read.prefs);
    if (read.masterVol !== undefined) patchV13Transport({ masterVol: clampMasterVolume(read.masterVol) });
    lastSeen = { ...inMemory(), text };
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
      if (typeof window !== 'undefined') for (const key of [STORAGE_KEY, UNSAVED_KEY]) window.localStorage?.removeItem(key);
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
  syncSent.clear();
  workspaceOwner = undefined;
  otherWorkspaces.clear();
  migratedLegacySections.clear();
  pendingTranscriptions = [];
  writesBlocked = false;
  invalidateSync();
  projectsSeen = undefined;
  lastSeen = undefined;
  resetV13Store();
  tabs?.postMessage('cleared');
  scheduleSync(); // still signed in: the account's own projects come back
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
const SYNC_RETRY_MS = 15_000;
let syncRetry = SYNC_RETRY_MS;
/** The version of each project sent last, to know it again when its answer was lost. */
const syncSent = new Map<string, number>();
/** How long Home offers to undo a delete. The server hears of it after that, or its share links would be gone for good. */
export const UNDO_DELETE_MS = 6000;
let deletesHeldUntil = 0;
let workspaceOwner: string | undefined;
let otherWorkspaces = new Map<string, OwnerWorkspace>();

/**
 * Put `owner`'s projects on screen ('' = signed out) and keep everyone else's on this device, unsynced work
 * included. A workspace nobody owns yet (new install, older save, cleared data) goes to the first account, as
 * before, minus projects another account already synced. What was made signed out later joins the account that
 * signs in too: nobody else would ever find it again.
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
    next = otherWorkspaces.get(owner) ?? { projects: [], activeProjectId: null };
    otherWorkspaces.delete(owner);
    const joining = workspaceOwner ? [] : projects.filter((project) => !isPlaceholder(project) && (syncOwners.get(project.id) ?? owner) === owner);
    otherWorkspaces.set(workspaceOwner, { projects: projects.filter((project) => !joining.includes(project)), activeProjectId });
    if (joining.length) {
      const theirs = next.projects.filter((project) => !isPlaceholder(project));
      const ids = new Set(theirs.map(({ id }) => id));
      next = {
        projects: [...joining.map((project) => (ids.has(project.id)
          ? createV13ConflictCopy(project, translate(getV13State().prefs.lang, 'cloudConflictCopy')) : project)), ...theirs],
        activeProjectId: joining.some(({ id }) => id === activeProjectId) ? activeProjectId : next.activeProjectId,
      };
    }
  }
  const switched = workspaceOwner !== undefined;
  workspaceOwner = owner;
  const shown = next.projects.length ? next.projects : [createStarterProject()];
  const active = shown.find(({ id }) => id === next.activeProjectId)?.id ?? shown[0].id;
  projectsSeen = shown;
  setV13Projects(shown, active);
  // Also clears undo, so Undo cannot bring back a project that was just put away.
  if (switched || active !== activeProjectId) selectV13Project(active);
  void saveV13Workspace().catch(() => undefined);
}

/** The automatic demo song, unless the server already has it or a transcription is on its way into it. */
function isPlaceholder(project: StudioProject): boolean {
  return !syncBases.has(project.id) && !pendingTranscriptions.some(({ projectId }) => projectId === project.id) && isUntouchedStarter(project);
}

function invalidateSync() {
  clearTimeout(syncTimer);
  syncTimer = undefined;
  syncEpoch++;
  syncOwner = undefined;
}

let cloudBehind = false;
const cloudListeners = new Set<() => void>();
/** Signed in, but the last try to send this account's songs failed or the device is offline, and some are still only here. */
export const isCloudBehind = () => cloudBehind;
export function subscribeCloudBehind(listener: () => void) {
  cloudListeners.add(listener);
  return () => { cloudListeners.delete(listener); };
}

function setCloudBehind(stuck: boolean) {
  const behind = stuck && hasStorageSession() && (syncDeletes.size > 0
    || getV13State().projects.some((project) => !isPlaceholder(project) && syncBases.get(project.id)?.updatedAt !== project.updatedAt));
  if (behind === cloudBehind) return;
  cloudBehind = behind;
  cloudListeners.forEach((listener) => listener());
}

function scheduleSync(delay = 600) {
  clearTimeout(syncTimer);
  syncTimer = undefined;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!hasStorageSession() || offline) {
    setCloudBehind(offline);
    return;
  }
  syncTimer = setTimeout(() => {
    syncTimer = undefined;
    void syncProjects();
  }, delay);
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
        deletesHeldUntil = Date.now() + UNDO_DELETE_MS;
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
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    showOtherTabsWork();
    refresh();
  });
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('online', refresh);
    if (window.BroadcastChannel) {
      tabs = new window.BroadcastChannel(STORAGE_KEY);
      tabs.onmessage = ({ data }) => {
        // Another tab erased this device's data: start over, or this tab would save its copy back.
        if (data === 'cleared') {
          writesBlocked = true;
          window.location.reload();
        } else showOtherTabsWork();
      };
    }
  }
  scheduleSync();
}

/** Copies saved by older versions name audio by an address that only worked on the device that made it. */
const withoutLocalMedia = (project: StudioProject) =>
  mapProjectMedia(project, (uri) => (uri && localMedia(uri) ? undefined : uri));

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
    const restored = mapProjectMedia(withoutLocalMedia(snapshot), (uri, key) => uri ?? localUris.get(key));
    merged.set(snapshot.id, { ...restored, sourceAudioUri: restored.sourceAudioUri ?? local?.sourceAudioUri });
  }
  // The lone demo song only filled an empty account.
  if (projects.length === 1 && merged.size > 1 && isPlaceholder(projects[0])) merged.delete(projects[0].id);
  showProjects([...merged.values()], [activeProjectId]);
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
    // Meet what other tabs saved first: their copy of a project also knows where its audio is kept on this device.
    await saveV13Workspace();
    if (!isCurrent()) return;
    syncOwner = JSON.stringify([getApiBase(), owner]);
    lastPull = Date.now();
    showWorkspace(syncOwner);
    applyCloudProjects(rows, syncOwner);
    await saveV13Workspace();
  }
  return isCurrent() ? syncOwner : undefined;
}

/** Older versions gave everyone's demo song one id, so on a shared device it may belong to another account: give it its own. */
function ownProjectId(project: StudioProject): string {
  const { projects, activeProjectId } = getV13State();
  const own = { ...createV13ConflictCopy(project, ''), title: project.title };
  projectsSeen = projects.map((p) => (p === project ? own : p));
  setV13Projects(projectsSeen, activeProjectId === project.id ? own.id : activeProjectId);
  return own.id;
}

async function syncProject(id: string, owner: string, isCurrent: () => boolean): Promise<string | null | undefined> {
  const boundOwner = syncOwners.get(id);
  if (!isCurrent() || (boundOwner && boundOwner !== owner)) return;
  const latest = () => syncDeletes.get(id) ?? getV13State().projects.find((p) => p.id === id);
  if (!latest()) return;
  syncOwners.set(id, owner);
  await saveV13Workspace();
  const project = latest(); // the save may have brought a newer version from another tab
  if (!isCurrent() || !project || syncOwners.get(id) !== owner) return;
  const sentBefore = syncSent.get(id);
  syncSent.set(id, project.updatedAt);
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

  if (result.conflict && result.conflict.snapshot.updatedAt === sentBefore) {
    // Not another device: the server saved the last try and only its answer was lost. Go on from there.
    syncBases.set(id, { revision: result.conflict.revision, updatedAt: sentBefore });
    return syncProject(id, owner, isCurrent);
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
  if (remote && 'layers' in remote.snapshot) next.unshift(withoutLocalMedia(remote.snapshot));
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
      let failure: unknown;
      for (const { id, updatedAt } of [...getV13State().projects, ...syncDeletes.values()]) {
        if (!isCurrent()) return;
        const held = deletesHeldUntil - Date.now();
        if (syncDeletes.has(id) && held > 0) {
          scheduleSync(held);
          continue;
        }
        const project = getV13State().projects.find((p) => p.id === id);
        if (project && isPlaceholder(project)) continue;
        if (syncDeletes.has(id) || syncBases.get(id)?.updatedAt !== updatedAt) {
          const bound = syncOwners.get(id);
          try {
            await syncProject(project && bound && bound !== owner ? ownProjectId(project) : id, owner, isCurrent);
          } catch (e) {
            // A song the server refuses must not hold back the ones after it.
            if (isUnreachable(e)) throw e;
            failure = e;
          }
        }
      }
      if (failure) throw failure;
      setCloudBehind(false);
    });
    syncRetry = SYNC_RETRY_MS;
  } catch {
    // Unsynced edits stay on this device: try again by itself, less and less often.
    setCloudBehind(true);
    if (!syncTimer) scheduleSync(syncRetry);
    syncRetry = Math.min(syncRetry * 2, 300_000);
  }
}
