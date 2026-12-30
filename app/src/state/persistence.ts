import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

const KEY = 'melodify-state-v1';
const DRAFT_KEY = 'melodify-new-draft-v1';

async function readKey(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  const file = new File(Paths.document, `${key}.json`);
  return file.exists ? file.text() : null;
}

async function writeKey(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(key, value);
    return;
  }
  const file = new File(Paths.document, `${key}.json`);
  await file.write(value);
}

async function removeKey(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(key);
    return;
  }
  const file = new File(Paths.document, `${key}.json`);
  if (file.exists) file.delete();
}

export async function readSavedState(): Promise<string | null> {
  return readKey(KEY);
}

/** What is saved right now, read at once (web only): another tab may have written since. */
export function peekSavedState(): string | null {
  return Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) ?? null : null;
}

export async function writeSavedState(value: string): Promise<void> {
  return writeKey(KEY, value);
}

export async function readPendingDraft(): Promise<string | null> {
  return readKey(DRAFT_KEY);
}

export async function writePendingDraft(value: string): Promise<void> {
  return writeKey(DRAFT_KEY, value);
}

export async function clearPendingDraft(): Promise<void> {
  return removeKey(DRAFT_KEY);
}
