import { Platform } from 'react-native';

import { setApiBase, setToken, setWebSession } from '@/lib/api';
import { currentDialog, dismissCurrent } from '@/lib/dialog-queue';
import { clearV13Workspace, keepBackupMedia, keepRemoteMedia, loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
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

import { memoryIndexedDb } from './mocks/memory-indexeddb';

const workspaceKey = 'melodify.v13.workspace.v1';

test('moves old data URL clips and video into IndexedDB and clears only Studio media', async () => {
  const originalPlatform = Platform.OS;
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Blob(['media'])));
  const objectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  let urlCount = 0;
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => `blob:restored-${++urlCount}` });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  const files = new Map<IDBValidKey, unknown>([['legacy-section', new Blob(['other'])]]);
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
    expect([...files.keys()]).toEqual(['legacy-section', 'med_audio', 'med_video', workspaceKey]);
    expect(json.has(workspaceKey)).toBe(false);
    expect(files.get(workspaceKey)).toContain('idb:med_video');
    expect(files.get(workspaceKey)).not.toContain('data:');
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
  const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const files = new Map<IDBValidKey, unknown>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryIndexedDb(files) });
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
    expect(stored).toBeNull();
    expect(JSON.parse(String(files.get(workspaceKey))).projects).toEqual(getV13State().projects);

    const both = getV13State().projects;
    deleteV13Project(project.id);
    setV13Projects(both);
    await jest.advanceTimersByTimeAsync(600);
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'PUT' && JSON.parse(String(init.body)).deleted)).toBe(false);

    // The server hears of a delete only once it can no longer be undone.
    deleteV13Project(project.id);
    await jest.advanceTimersByTimeAsync(5000);
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'PUT' && JSON.parse(String(init.body)).deleted)).toBe(false);
    await jest.advanceTimersByTimeAsync(1600);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init?.body))))
      .toContainEqual(expect.objectContaining({ id: project.id, deleted: true, baseRevision: 'd'.repeat(32) }));
  } finally {
    setToken(null);
    setApiBase('');
    Platform.OS = originalPlatform;
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalIndexedDb) Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
    jest.useRealTimers();
  }
});

test('sends projects again when the server lost them, without a conflict copy', async () => {
  jest.useFakeTimers();
  const originalFetch = globalThis.fetch;
  const originalPlatform = Platform.OS;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Platform.OS = 'web';
  setToken(null);
  setApiBase('https://lost.example.com');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryIndexedDb(new Map()) });
  const projects = ['One', 'Two'].map((title) => ({ ...createStarterProject(), id: `lost-${title}`, title }));
  const byId = <T,>(value: (id: string) => T) => Object.fromEntries(projects.map(({ id }) => [id, value(id)]));
  let stored: string | null = JSON.stringify({
    projects, activeProjectId: projects[0].id,
    syncOwners: byId(() => JSON.stringify(['https://lost.example.com', 'alice'])),
    syncBases: byId((id) => ({ revision: 'a'.repeat(32), updatedAt: projects.find((p) => p.id === id)!.updatedAt })),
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
  // Same rules as worker/melodify/projects.py put_v13_project.
  const server = new Map<string, { id: string; snapshot: { id: string; title: string }; revision: string }>();
  let writes = 0;
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/storage-identity')) return Response.json({ owner: 'alice' });
    if (init?.method !== 'PUT') return Response.json([...server.values()]);
    const { baseRevision, ...snapshot } = JSON.parse(String(init.body));
    const current = server.get(snapshot.id) ?? null;
    if (baseRevision !== (current?.revision ?? null)) return Response.json({ current, unchanged: false }, { status: 409 });
    writes += 1;
    const row = { id: `server-${snapshot.id}`, snapshot, revision: String(writes).padStart(32, '0') };
    server.set(snapshot.id, row);
    return Response.json(row);
  });
  const titles = () => [...server.values()].map(({ snapshot }) => snapshot.title).sort();
  try {
    await loadV13Workspace();
    setWebSession('session-lost');
    await jest.advanceTimersByTimeAsync(600);
    expect(titles()).toEqual(['One', 'Two']);

    server.clear(); // lost again while the app stays open
    updateActiveV13Project((p) => ({ ...p, title: 'One edited' }));
    await jest.advanceTimersByTimeAsync(1200);
    expect(titles()).toEqual(['One edited', 'Two']);
    expect(getV13State().projects.map(({ id }) => id).sort()).toEqual(['lost-One', 'lost-Two']);
    expect(writes).toBe(4);
  } finally {
    setToken(null);
    setApiBase('');
    Platform.OS = originalPlatform;
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalIndexedDb) Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
    jest.useRealTimers();
  }
});

test('keeps a damaged workspace aside and never saves over one it could not read', async () => {
  const originalPlatform = Platform.OS;
  const damaged = '{"projects":[{"id":';
  const backupKey = `${workspaceKey}.unreadable`;
  const json = new Map([[workspaceKey, damaged]]);
  const files = new Map<IDBValidKey, unknown>();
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
  try {
    resetV13Store();
    expect(await loadV13Workspace()).toBe(false);
    expect(files.get(backupKey)).toBe(damaged);
    expect(json.has(workspaceKey) || files.has(workspaceKey)).toBe(false);
    expect(currentDialog()).toMatchObject({ title: 'เปิดงานที่บันทึกไว้ไม่ได้', tone: 'danger' });
    dismissCurrent();
    await saveV13Workspace();
    const fresh = files.get(workspaceKey);
    expect(JSON.parse(String(fresh))).toHaveProperty('projects');

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: { open: () => { throw new Error('IndexedDB unavailable'); } },
    });
    expect(await loadV13Workspace()).toBe(false);
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: globals.indexedDB });
    await expect(saveV13Workspace()).rejects.toThrow('not overwritten');
    expect(files.get(workspaceKey)).toBe(fresh);

    expect(await loadV13Workspace()).toBe(true);
    await saveV13Workspace();
    await clearV13Workspace();
    expect([...files.keys()]).toEqual([]);
  } finally {
    Platform.OS = originalPlatform;
    for (const key of Object.keys(globals)) {
      const prop = before[key];
      if (prop) Object.defineProperty(globalThis, key, prop);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});


test('keeps server audio in IndexedDB, or keeps the server URL when the download fails', async () => {
  const originalPlatform = Platform.OS;
  const files = new Map<IDBValidKey, unknown>();
  const objectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:stem' });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryIndexedDb(files) });
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
    String(input).includes('gone') ? new Response(null, { status: 404 }) : new Response(new Blob(['wav'])));
  Platform.OS = 'web';
  try {
    expect(await keepRemoteMedia('https://api.example.com/api/jobs/7/separated-audio', 'stem_a')).toBe('blob:stem');
    expect(files.has('v13-stem_a')).toBe(true);
    expect(await keepRemoteMedia('https://api.example.com/gone', 'stem_b')).toBe('https://api.example.com/gone');
    expect(files.has('v13-stem_b')).toBe(false);
  } finally {
    Platform.OS = originalPlatform;
    fetch.mockRestore();
    if (objectUrl) Object.defineProperty(URL, 'createObjectURL', objectUrl);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (before) Object.defineProperty(globalThis, 'indexedDB', before);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});

test('a wipe that cannot reach IndexedDB reports what stayed, and still resets the app', async () => {
  const originalPlatform = Platform.OS;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => { throw new Error('IndexedDB unavailable'); } } });
  Platform.OS = 'web';
  updateActiveV13Project((p) => ({ ...p, title: 'Private' }));
  try {
    await expect(clearV13Workspace()).rejects.toMatchObject({ parts: ['projects', 'audio'] });
    expect(getActiveV13Project()?.title).not.toBe('Private');
  } finally {
    Platform.OS = originalPlatform;
    if (before) Object.defineProperty(globalThis, 'indexedDB', before);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});

test('opening the app deletes only effect audio nothing mentions, and only when no other tab is open', async () => {
  const originalPlatform = Platform.OS;
  const workspace = JSON.stringify({
    projects: [{ ...createStarterProject('Test'), media: [{ id: 'med_fx_used' }] }],
    otherWorkspaces: { someone: { projects: [{ ...createStarterProject('Theirs'), media: [{ id: 'med_fx_theirs' }] }], activeProjectId: null } },
  });
  const all = ['legacy-section', 'med_imported', 'med_fx_used', 'med_fx_theirs', 'med_fx_aside', 'med_fx_backup', 'med_fx_orphan'];
  const files = new Map<IDBValidKey, unknown>(all.map((key) => [key, new Blob(['audio'])]));
  files.set(workspaceKey, workspace);
  files.set(`${workspaceKey}.unreadable`, '{"broken": "med_fx_aside');
  let otherTab = true;
  const request = jest.fn(async (_name: string, options: LockOptions, run: (lock: unknown) => unknown) => (
    options.ifAvailable ? run(otherTab ? null : {}) : undefined));
  const globals = {
    indexedDB: memoryIndexedDb(files),
    navigator: { locks: { request } },
    window: { localStorage: undefined, addEventListener: jest.fn() },
  };
  const before = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  Platform.OS = 'web';
  const media = () => [...files.keys()].filter((key) => all.includes(String(key)));
  try {
    await keepBackupMedia('{"mediaId": "med_fx_backup"}');
    await loadV13Workspace();
    expect(media()).toEqual(all);
    otherTab = false;
    await loadV13Workspace();
    expect(media()).toEqual(all.filter((key) => key !== 'med_fx_orphan'));
    expect(request).toHaveBeenLastCalledWith('melodify-studio', { mode: 'shared' }, expect.any(Function));
  } finally {
    await clearV13Workspace();
    Platform.OS = originalPlatform;
    for (const [key, prop] of before) {
      if (prop) Object.defineProperty(globalThis, key, prop);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
