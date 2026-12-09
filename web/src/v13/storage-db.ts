/**
 * Melody Studio v1.3 — LocalStorage + IndexedDB media engine.
 *
 * Strict TypeScript port of `js/storage-db.js` from the v1.3 prototype.
 * - Persists imported audio/video Blobs in IndexedDB across browser refreshes.
 * - Explicitly catches QuotaExceededError / NS_ERROR_DOM_QUOTA_REACHED and reports live status.
 * - Named exports only: no IIFE, no `window.MelodyStorage` globals.
 */
import type { AppPrefs, AppState } from "./types";

export const DB_NAME = "melody_studio_v13_db";
export const DB_VERSION = 1;
export const MEDIA_STORE = "mediaBlobs";
export const LOCAL_KEY = "melody_studio_v13_state";
export const AUTH_KEY = "melody_studio_v13_auth";
export const SNAPSHOT_SCHEMA = "melody-studio-snapshot-v1.3";

/** Default preferences shared by the storage layer and the app bootstrap. */
export const DEFAULT_PREFS: AppPrefs = {
  lang: "th",
  beginnerMode: false,
  mouseHud: false,
  soundEnabled: true,
  autoSave: true,
  showFretboard: true,
  sameLayerPushSnap: true,
};

export type MediaKind = "audio" | "video";

export interface StoredMediaBlob {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  kind: MediaKind | string;
  size: number;
  savedAt: number;
}

export interface MediaMeta {
  name?: string;
  mimeType?: string;
  kind?: MediaKind | string;
}

export type SaveMediaResult =
  | { ok: true; id: string }
  | { ok: false; quotaExceeded: boolean; error: unknown };

export type SaveStateResult =
  | { ok: true; timeStr: string; bytes: number }
  | { ok: false; quotaExceeded: boolean; error: unknown };

interface AuthUser {
  id?: string;
  name?: string;
  email?: string;
  provider?: string;
  avatarUrl?: string;
  [key: string]: unknown;
}

interface SnapshotEnvelope {
  schema: string;
  exportedAt: string;
  data: unknown;
}

const QUOTA_ERROR_NAMES = new Set(["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED"]);

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: unknown; code?: unknown };
  if (typeof e.name === "string" && QUOTA_ERROR_NAMES.has(e.name)) return true;
  return e.code === 22 || e.code === 1014;
}

function formatTimeNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

let dbPromise: Promise<IDBDatabase> | null = null;

/** Open (and lazily create) the IndexedDB database that holds media blobs. */
export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not supported"));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: "id" });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      // A newer tab version or a delete request must not be blocked by this connection forever.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Failed to open IndexedDB"));
    };
  });

  return dbPromise;
}

/** Persist one blob with metadata. Never throws — returns a status object. */
export async function saveMediaBlob(id: string, blob: Blob, meta?: MediaMeta): Promise<SaveMediaResult> {
  try {
    const db = await openDb();
    return await new Promise<SaveMediaResult>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      const record: StoredMediaBlob = {
        id,
        blob,
        name: meta?.name || id,
        mimeType: meta?.mimeType || blob.type || "audio/wav",
        kind: meta?.kind || "audio",
        size: blob.size || 0,
        savedAt: Date.now(),
      };
      tx.objectStore(MEDIA_STORE).put(record);
      tx.oncomplete = () => resolve({ ok: true, id });
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("Media storage transaction aborted"));
    });
  } catch (err) {
    return { ok: false, quotaExceeded: isQuotaError(err), error: err };
  }
}

/** Load one stored blob record, or null when missing / unavailable. */
export async function getMediaBlob(id: string): Promise<StoredMediaBlob | null> {
  try {
    const db = await openDb();
    return await new Promise<StoredMediaBlob | null>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const req = tx.objectStore(MEDIA_STORE).get(id);
      req.onsuccess = () => resolve((req.result as StoredMediaBlob | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/** List every media id currently stored (used to detect missing/relink media). */
export async function listMediaIds(): Promise<string[]> {
  try {
    const db = await openDb();
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const req = tx.objectStore(MEDIA_STORE).getAllKeys();
      req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

/** Delete a single media blob. Returns false when the store is unavailable. */
export async function deleteMediaBlob(id: string): Promise<boolean> {
  try {
    const db = await openDb();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      tx.objectStore(MEDIA_STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

/** Wipe every stored media blob (settings → reset local storage). */
export async function clearAllMediaBlobs(): Promise<boolean> {
  try {
    const db = await openDb();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      tx.objectStore(MEDIA_STORE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

/** Save the whole AppState into LocalStorage, reporting quota failures to the UI. */
export function saveStateLocal(state: AppState): SaveStateResult {
  try {
    const raw = JSON.stringify(state);
    localStorage.setItem(LOCAL_KEY, raw);
    return { ok: true, timeStr: formatTimeNow(), bytes: raw.length };
  } catch (err) {
    return { ok: false, quotaExceeded: isQuotaError(err), error: err };
  }
}

function looksLikeAppState(value: unknown): value is AppState {
  if (!value || typeof value !== "object") return false;
  const s = value as Partial<AppState>;
  return (
    typeof s.activeTab === "string" &&
    Array.isArray(s.projects) &&
    !!s.prefs &&
    typeof s.prefs === "object" &&
    !!s.eq &&
    typeof s.eq === "object"
  );
}

/** Load the persisted AppState, or null when nothing valid is stored. */
export function loadStateLocal(): AppState | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return looksLikeAppState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Remove the persisted AppState only (media blobs stay in IndexedDB). */
export function clearStateLocal(): boolean {
  try {
    localStorage.removeItem(LOCAL_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Persist the signed-in user (or clear it with `null`). */
export function saveAuth(user: AuthUser | null): boolean {
  try {
    if (!user) localStorage.removeItem(AUTH_KEY);
    else localStorage.setItem(AUTH_KEY, JSON.stringify(user));
    return true;
  } catch {
    return false;
  }
}

/** Read the persisted auth user, if any. */
export function loadAuth(): AuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as AuthUser) : null;
  } catch {
    return null;
  }
}

/** Trigger a browser download for any Blob and revoke the object URL afterwards. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 250);
}

/** Download the current AppState as a `melody-studio-snapshot-v1.3` JSON file. */
export function exportSnapshotJson(stateObj: AppState, filename?: string): void {
  const wrapped: SnapshotEnvelope = {
    schema: SNAPSHOT_SCHEMA,
    exportedAt: new Date().toISOString(),
    data: stateObj,
  };
  const blob = new Blob([JSON.stringify(wrapped, null, 2)], { type: "application/json" });
  downloadBlob(blob, filename || `melody-v13-snapshot-${Date.now()}.json`);
}

/**
 * Read a snapshot `.json` file produced by {@link exportSnapshotJson}.
 * Returns the validated AppState, or null when the file is not a Melody snapshot.
 */
export async function importSnapshotFile(file: Blob | File): Promise<AppState | null> {
  try {
    const text = await file.text();
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") return null;

    const envelope = parsed as Partial<SnapshotEnvelope>;
    if (envelope.schema !== SNAPSHOT_SCHEMA) return null;

    return looksLikeAppState(envelope.data) ? envelope.data : null;
  } catch {
    return null;
  }
}
