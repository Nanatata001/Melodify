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

import {
  clampMasterVolume,
  getV13State,
  patchV13Eq,
  patchV13Prefs,
  patchV13Transport,
  setV13Projects,
} from '@/state/v13-store';
import type { EqSettings, StudioProject, V13Prefs } from '@/types/v13';

const STORAGE_KEY = 'melodify.v13.workspace.v1';

interface PersistedWorkspace {
  projects: StudioProject[];
  activeProjectId: string | null;
  prefs: V13Prefs;
  eq: EqSettings;
  masterVol: number;
}

function nativeStorePath(): string | null {
  const dir = (FileSystem as unknown as { documentDirectory?: string | null }).documentDirectory;
  return dir ? `${dir}melodify-v13-workspace.json` : null;
}

function nativeMediaDir(): string | null {
  const dir = (FileSystem as unknown as { documentDirectory?: string | null }).documentDirectory;
  return dir ? `${dir}melodify-v13-media/` : null;
}

export async function saveV13Workspace(): Promise<void> {
  const s = getV13State();
  const payload: PersistedWorkspace = {
    projects: s.projects,
    activeProjectId: s.activeProjectId,
    prefs: s.prefs,
    eq: s.eq,
    masterVol: s.transport.masterVol,
  };
  const serialized = JSON.stringify(payload);

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    }
    return;
  }

  const path = nativeStorePath();
  if (!path) return;
  await FileSystem.writeAsStringAsync(path, serialized);
}

export async function loadV13Workspace(): Promise<boolean> {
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
    if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
      setV13Projects(parsed.projects, parsed.activeProjectId ?? parsed.projects[0].id);
    }
    if (parsed.prefs) patchV13Prefs(parsed.prefs);
    if (parsed.eq) patchV13Eq(parsed.eq);
    if (parsed.masterVol !== undefined) {
      patchV13Transport({ masterVol: clampMasterVolume(parsed.masterVol) });
    }
    return true;
  } catch {
    return false;
  }
}

/** Keep a picked/recorded audio or reference video file in persistent app storage on native. */
export async function persistV13Media(
  mediaId: string,
  sourceUri: string,
  fileName = 'media.bin',
): Promise<string> {
  if (Platform.OS === 'web' || /^https?:\/\//i.test(sourceUri)) {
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
