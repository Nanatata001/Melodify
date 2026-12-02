import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

const KEY = 'melodify-state-v1';

export async function readSavedState(): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage.getItem(KEY);
  const file = new File(Paths.document, `${KEY}.json`);
  return file.exists ? file.text() : null;
}

export async function writeSavedState(value: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage.setItem(KEY, value);
    return;
  }
  const file = new File(Paths.document, `${KEY}.json`);
  await file.write(value);
}
