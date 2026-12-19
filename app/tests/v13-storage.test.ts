import { Platform } from 'react-native';

import { setApiBase, setToken, setWebSession } from '@/lib/api';
import { currentDialog, dismissCurrent } from '@/lib/dialog-queue';
import { clearV13Workspace, loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
import {
  createStarterProject,
  deleteV13Project,
  getActiveV13Project,
  getV13State,
  resetV13Store,
  setV13Projects,
  undoV13,
  updateActiveV13Project,
} from '@/state/v13-store';

const workspaceKey = 'melodify.v13.workspace.v1';

function memoryIndexedDb(files: Map<IDBValidKey, Blob>) {
  const request = <T,>(run: () => T) => {
    const req = {} as IDBRequest<T>;
    void Promise.resolve().then(() => {
      Object.defineProperty(req, 'result', { value: run(), configurable: true });
      req.onsuccess?.(new Event('success'));
    });
    return req;
  };
  const db = {
    close() {},
    transaction() {
      const tx = {
        oncomplete: () => {},
        objectStore: () => ({
          put: (blob: Blob, key: IDBValidKey) => {
            const req = request(() => files.set(key, blob));
            void Promise.resolve().then(() => tx.oncomplete());
            return req;
          },
          get: (key: IDBValidKey) => request(() => files.get(key)),
          openCursor() {
            const keys = [...files.keys()];
            let index = 0;
            const advance = (): void => {
              const key = keys[index++];
              Object.defineProperty(cursor, 'result', {
                value: key === undefined ? null : { key, delete: () => files.delete(key), continue: advance },
                configurable: true,
              });
              void Promise.resolve().then(() => {
                cursor.onsuccess?.(new Event('success'));
                if (key === undefined) tx.oncomplete();
              });
            };
            const cursor = {} as IDBRequest;
            advance();
            return cursor;
          },
        }),
      };
      return tx;
    },
  };
  return { open: () => request(() => db) };
}

test('moves old data URL clips and video into IndexedDB and clears only Studio media', async () => {
  const originalPlatform = Platform.OS;
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Blob(['media'])));
  const objectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  let urlCount = 0;
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => `blob:restored-${++urlCount}` });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  const files = new Map<IDBValidKey, Blob>([['legacy-section', new Blob(['other'])]]);
  const json = new Map<string, string>();
  const globals = {
    indexedDB: memoryIndexedDb(files),
    window: {
      localStorage: {
        getItem: (key: string) => json.get(key) ?? null,
        setItem: (key: string, value: string) => json.set(key, value),
        removeItem: (key: string) => json.delete(key),
      },
      addEventListener: jest.fn(),
    },
  };
  const before = Object.fromEntries(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  Platform.OS = 'web';
  setApiBase('');
  const audio = 'data:audio/wav;base64,AA==';
  const project = createStarterProject('Test');
  const clip = {
    id: 'clip-1', name: 'Audio', mediaId: 'med_audio', uri: audio, startSec: 0, duration: 1, trimStart: 0,
    gain: 1, stretchRate: 1, fadeIn: false, fadeOut: false, peaks: [], synthNotes: null,
  };
  const legacy = {
    ...project, sourceAudioUri: audio,
    layers: [{ ...project.layers[0], clips: [clip] }],
    refVideo: { type: 'local', mediaId: 'med_video', title: 'Video', uri: 'data:video/webm;base64,AA==' },
  };
  json.set(workspaceKey, JSON.stringify({ projects: [legacy] }));
  try {
    expect(await loadV13Workspace()).toBe(true);
    expect([...files.keys()]).toEqual(['legacy-section', 'med_audio', 'med_video']);
    expect(json.get(workspaceKey)).toContain('idb:med_video');
    expect(json.get(workspaceKey)).not.toContain('data:');
    resetV13Store();
    expect(await loadV13Workspace()).toBe(true);
    const restored = getActiveV13Project();
    expect(restored?.sourceAudioUri).toMatch(/^blob:/);
    expect(restored?.sourceAudioUri).toBe(restored?.layers[0].clips[0].uri);
    expect(restored?.layers[0].missingMedia).toBe(false);
    await saveV13Workspace();
    await clearV13Workspace();
    expect(json.has(workspaceKey)).toBe(false);
    expect([...files.keys()]).toEqual(['legacy-section']);
    expect(fetch.mock.calls.every(([uri]) => String(uri).startsWith('data:'))).toBe(true);
  } finally {
    Platform.OS = originalPlatform;
    fetch.mockRestore();
    if (objectUrl) Object.defineProperty(URL, 'createObjectURL', objectUrl);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (revokeUrl) Object.defineProperty(URL, 'revokeObjectURL', revokeUrl);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
    for (const key of Object.keys(globals)) {
      const prop = before[key];
      if (prop) Object.defineProperty(globalThis, key, prop);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test('pulls on sign-in, sends the base revision, and preserves edits made during a conflict', async () => {
  jest.useFakeTimers();
  const originalFetch = globalThis.fetch;
  const originalPlatform = Platform.OS;
  Platform.OS = 'web';
  setToken(null);
  setApiBase('https://sync.example.com');
  const project = getActiveV13Project()!;
  const remote = { ...project, title: 'Server project', updatedAt: project.updatedAt + 1 };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let stored: string | null = JSON.stringify({
    projects: [project], activeProjectId: project.id,
    syncOwners: { [project.id]: JSON.stringify(['https://sync.example.com', 'alice']) },
    syncBases: { [project.id]: { revision: 'a'.repeat(32), updatedAt: project.updatedAt } },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: jest.fn(),
      localStorage: {
        getItem: (key: string) => key === workspaceKey ? stored : null,
        setItem: (key: string, value: string) => { if (key === workspaceKey) stored = value; },
        removeItem: (key: string) => { if (key === workspaceKey) stored = null; },
      },
    },
  });
  let revision = 'b'.repeat(32);
  let completeWrite: ((response: Response) => void) | undefined;
  let conflictNext = false;
  const fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/storage-identity')) return Response.json({ owner: 'alice' });
    if (init?.method === 'PUT') {
      if (conflictNext) {
        conflictNext = false;
        return new Promise<Response>((resolve) => { completeWrite = resolve; });
      }
      const { baseRevision: _baseRevision, ...snapshot } = JSON.parse(String(init.body));
      revision = revision === 'b'.repeat(32) ? 'c'.repeat(32) : 'b'.repeat(32);
      return Response.json({ id: 'server-id', snapshot, revision });
    }
    return Response.json([{ id: 'server-id', snapshot: remote, revision }]);
  });
  globalThis.fetch = fetch;
  try {
    await loadV13Workspace();
    jest.setSystemTime(remote.updatedAt + 5);
    await jest.advanceTimersByTimeAsync(600);
    expect(fetch).not.toHaveBeenCalled();
    setWebSession('session-1');
    await jest.advanceTimersByTimeAsync(600);
    expect(getActiveV13Project()?.title).toBe('Server project');
    updateActiveV13Project((p) => ({ ...p, title: 'First edit' }));
    updateActiveV13Project((p) => ({ ...p, title: 'Final edit', sourceAudioUri: 'file:///private.wav' }));
    await jest.advanceTimersByTimeAsync(600);
    const writes = fetch.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0][1]?.body))).toMatchObject({ title: 'Final edit', baseRevision: 'b'.repeat(32) });
    expect(writes[0][1]?.body).not.toContain('file:///');
    expect(undoV13()).toBe(true);
    await jest.advanceTimersByTimeAsync(600);
    const undo = fetch.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1);
    expect(JSON.parse(String(undo?.[1]?.body))).toMatchObject({ title: 'First edit', baseRevision: 'c'.repeat(32) });

    const current = { ...remote, title: 'Other device', updatedAt: remote.updatedAt - 1 };
    conflictNext = true;
    updateActiveV13Project((p) => ({ ...p, title: 'Sent edit' }));
    await jest.advanceTimersByTimeAsync(600);
    updateActiveV13Project((p) => ({ ...p, title: 'Edited during upload', sourceAudioUri: 'file:///keep.wav' }));
    completeWrite!(Response.json({ current: { id: 'server-id', snapshot: current, revision: 'd'.repeat(32) } }, { status: 409 }));
    await jest.advanceTimersByTimeAsync(0);
    const copy = getActiveV13Project()!;
    expect(copy.id).not.toBe(project.id);
    expect(copy).toMatchObject({ title: 'Edited during upload (สำเนาจากเครื่องนี้)', sourceAudioUri: 'file:///keep.wav' });
    expect(getV13State().projects).toContainEqual(current);
    expect(JSON.parse(stored!).projects).toEqual(getV13State().projects);

    const both = getV13State().projects;
    deleteV13Project(project.id);
    setV13Projects(both);
    await jest.advanceTimersByTimeAsync(600);
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'PUT' && JSON.parse(String(init.body)).deleted)).toBe(false);

    deleteV13Project(project.id);
    await jest.advanceTimersByTimeAsync(600);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init?.body))))
      .toContainEqual(expect.objectContaining({ id: project.id, deleted: true, baseRevision: 'd'.repeat(32) }));
  } finally {
    setToken(null);
    setApiBase('');
    Platform.OS = originalPlatform;
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    jest.useRealTimers();
  }
});

test('keeps a damaged workspace aside and never saves over one it could not read', async () => {
  const originalPlatform = Platform.OS;
  const damaged = '{"projects":[{"id":';
  const backupKey = `${workspaceKey}.unreadable`;
  const json = new Map([[workspaceKey, damaged]]);
  let readFails = false;
  const globals = {
    indexedDB: memoryIndexedDb(new Map()),
    window: {
      localStorage: {
        getItem: (key: string) => {
          if (readFails) throw new Error('storage unavailable');
          return json.get(key) ?? null;
        },
        setItem: (key: string, value: string) => json.set(key, value),
        removeItem: (key: string) => json.delete(key),
      },
      addEventListener: jest.fn(),
    },
  };
  const before = Object.fromEntries(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  Platform.OS = 'web';
  setApiBase('');
  try {
    resetV13Store();
    expect(await loadV13Workspace()).toBe(false);
    expect(json.get(backupKey)).toBe(damaged);
    expect(json.has(workspaceKey)).toBe(false);
    expect(currentDialog()).toMatchObject({ title: 'เปิดงานที่บันทึกไว้ไม่ได้', tone: 'danger' });
    dismissCurrent();
    await saveV13Workspace();
    const fresh = json.get(workspaceKey);
    expect(JSON.parse(fresh ?? '')).toHaveProperty('projects');

    readFails = true;
    expect(await loadV13Workspace()).toBe(false);
    readFails = false;
    await expect(saveV13Workspace()).rejects.toThrow('not overwritten');
    expect(json.get(workspaceKey)).toBe(fresh);

    expect(await loadV13Workspace()).toBe(true);
    await saveV13Workspace();
    await clearV13Workspace();
    expect(json.has(workspaceKey) || json.has(backupKey)).toBe(false);
  } finally {
    Platform.OS = originalPlatform;
    for (const key of Object.keys(globals)) {
      const prop = before[key];
      if (prop) Object.defineProperty(globalThis, key, prop);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
