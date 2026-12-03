import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import type { RevisionStorage } from './project-cloud-service';

function key(scope: string, projectId: string): string {
  if (!scope || scope.length > 1200 || !/^[A-Za-z0-9_-]{1,80}$/.test(projectId)) throw new Error('Invalid revision scope');
  return `melodify-cloud-revision-v1:${encodeURIComponent(scope)}:${projectId}`;
}
const nativeFile = () => new File(Paths.document, 'melodify-cloud-revisions-v1.json');
let nativeChain: Promise<void> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = nativeChain.then(run);
  nativeChain = result.then(() => undefined, () => undefined);
  return result;
}
async function nativeRecords(file: File): Promise<Record<string, string>> {
  if (!file.exists) return {};
  const records: unknown = JSON.parse(await file.text());
  if (!records || typeof records !== 'object' || Array.isArray(records)) throw new Error('Invalid cloud revisions');
  return records as Record<string, string>;
}

function parse(value: string | null, expected: string): number | null {
  if (value === null) return null;
  const record: unknown = JSON.parse(value);
  if (!record || typeof record !== 'object' || !('key' in record) || !('revision' in record) ||
    record.key !== expected || typeof record.revision !== 'number' || !Number.isSafeInteger(record.revision) || record.revision < 1) {
    throw new Error('Invalid cloud revision data');
  }
  return record.revision;
}

export const cloudRevisions: RevisionStorage = {
  async get(scope, projectId) {
    const expected = key(scope, projectId);
    // Each tab retains its own acknowledged revision across reloads. Sharing a
    // mutable revision via localStorage would let a stale tab overwrite a newer
    // tab's backup using a revision it never observed.
    if (Platform.OS === 'web') return parse(globalThis.sessionStorage.getItem(expected), expected);
    return serial(async () => {
      const records = await nativeRecords(nativeFile());
      const stored: unknown = records[expected];
      if (stored !== undefined && typeof stored !== 'string') throw new Error('Invalid cloud revision data');
      return parse(stored ?? null, expected);
    });
  },
  async set(scope, projectId, revision) {
    const expected = key(scope, projectId);
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid revision');
    if (Platform.OS === 'web') {
      // Read first so corruption is never silently overwritten.
      parse(globalThis.sessionStorage.getItem(expected), expected);
      globalThis.sessionStorage.setItem(expected, JSON.stringify({ key: expected, revision }));
      return;
    }
    await serial(async () => {
      const file = nativeFile();
      const records = await nativeRecords(file);
      const stored: unknown = records[expected];
      if (stored !== undefined && typeof stored !== 'string') throw new Error('Invalid cloud revision data');
      parse(stored ?? null, expected);
      records[expected] = JSON.stringify({ key: expected, revision });
      await file.write(JSON.stringify(records));
    });
  },
};
