import { Platform } from 'react-native';

import { setApiBase, setToken, setWebSession } from '@/lib/api';
import { clearV13Workspace, loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
import {
  createStarterProject,
  deleteV13Project,
  getActiveV13Project,
  resetV13Store,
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

test('pulls a newer snapshot on sign-in, then debounces pushes and skips demo mode', async () => {
  jest.useFakeTimers();
  const originalFetch = globalThis.fetch;
  const originalPlatform = Platform.OS;
  Platform.OS = 'web';
  setToken(null);
  setApiBase('https://sync.example.com');
  const project = getActiveV13Project()!;
  const remote = { ...project, title: 'Server project', updatedAt: project.updatedAt + 1 };
  const fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/storage-identity')) return Response.json({ owner: 'alice' });
    if (init?.method === 'PUT') return Response.json({ id: 'server-id', snapshot: JSON.parse(String(init.body)) });
    return Response.json([{ id: 'server-id', snapshot: remote }]);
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
    expect(JSON.parse(String(writes[0][1]?.body))).toMatchObject({ title: 'Final edit' });
    expect(writes[0][1]?.body).not.toContain('file:///');
    expect(undoV13()).toBe(true);
    await jest.advanceTimersByTimeAsync(600);
    const undo = fetch.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1);
    expect(JSON.parse(String(undo?.[1]?.body))).toMatchObject({ title: 'First edit' });
    deleteV13Project(project.id);
    await jest.advanceTimersByTimeAsync(600);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init?.body))))
      .toContainEqual(expect.objectContaining({ id: project.id, deleted: true }));
  } finally {
    setToken(null);
    setApiBase('');
    Platform.OS = originalPlatform;
    globalThis.fetch = originalFetch;
    jest.useRealTimers();
  }
});
