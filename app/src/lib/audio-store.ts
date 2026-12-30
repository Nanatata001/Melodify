/**
 * Keep the audio a user picked or recorded, so "ต้นฉบับ" still plays after the app reloads.
 * Web: blob: URLs die on reload, so the bytes go into IndexedDB and come back as a fresh blob URL.
 * Native: the picker's cache copy can be cleared by the OS, so the file is copied into documents.
 * Keys are per audio file (one recording can back several sections).
 */
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

const DB = 'melodify-audio';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

const ext = (name: string) => (name.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] ?? '.m4a').toLowerCase();

/** Store the audio at `uri`; returns the key to save on the section and a URI that stays valid. */
export async function keepAudio(key: string, uri: string, name = 'audio.m4a'): Promise<{ key: string; uri: string }> {
  if (Platform.OS === 'web') {
    if (await idb('readonly', (s) => s.count(key))) return { key, uri };
    const blob = await fetch(uri).then((r) => r.blob());
    await idb('readwrite', (s) => s.put(blob, key));
    return { key, uri };
  }
  const dest = new File(Paths.document, `audio-${key}${ext(name)}`);
  if (!dest.exists) new File(uri).copy(dest);
  return { key, uri: dest.uri };
}

/** A playable URI for a kept audio key, or null if it is gone. */
export async function restoreAudio(key: string, nativeUri: string | null): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      const blob = await idb<Blob | undefined>('readonly', (s) => s.get(key));
      return blob ? URL.createObjectURL(blob) : null;
    } catch {
      return null;
    }
  }
  return nativeUri && new File(nativeUri).exists ? nativeUri : null;
}

export async function forgetAudio(key: string, nativeUri: string | null) {
  try {
    if (Platform.OS === 'web') await idb('readwrite', (s) => s.delete(key));
    else if (nativeUri) {
      const f = new File(nativeUri);
      if (f.exists) f.delete();
    }
  } catch {
    /* already gone */
  }
}
