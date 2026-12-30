import { AppState, Platform } from 'react-native';

import { setApiBase, setToken, setWebSession } from '@/lib/api';
import { isCloudBehind, loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
import { createStarterProject, getV13State, setV13Projects } from '@/state/v13-store';
import type { StudioProject } from '@/types/v13';

import { memoryIndexedDb } from './mocks/memory-indexeddb';

const workspaceKey = 'melodify.v13.workspace.v1';
const base = 'https://sync.example.com';
const titles = () => getV13State().projects.map((p) => p.title);
const row = (snapshot: StudioProject) => ({ id: snapshot.id, snapshot, revision: 'a'.repeat(32) });

test('each account sees and syncs only its own projects on a shared device, and nothing is lost', async () => {
  jest.useFakeTimers();
  const originalFetch = globalThis.fetch;
  const originalPlatform = Platform.OS;
  const before = ['window', 'indexedDB'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const files = new Map<IDBValidKey, unknown>();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryIndexedDb(files) });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { addEventListener: jest.fn(), localStorage: { getItem: () => null, setItem: jest.fn(), removeItem: jest.fn() } },
  });
  Platform.OS = 'web';
  const users: Record<string, string> = { a: 'alice', b: 'bob' };
  const cloud: Record<string, ReturnType<typeof row>[]> = { alice: [], bob: [row({ ...createStarterProject('Bob song'), updatedAt: 5 })] };
  const puts: [string, string][] = [];
  let respond: ((snapshot: StudioProject) => Response) | undefined;
  const fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const who = users[new Headers(init?.headers).get('X-Melodify-Session') ?? ''];
    if (String(input).endsWith('/storage-identity')) return Response.json({ owner: who });
    if (init?.method === 'PUT') {
      const { baseRevision: _baseRevision, ...snapshot } = JSON.parse(String(init.body));
      puts.push([who, snapshot.id]);
      if (respond) return respond(snapshot);
      return Response.json(row(snapshot));
    }
    return Response.json(cloud[who]);
  });
  globalThis.fetch = fetch;
  const pulls = () => fetch.mock.calls.filter(([url, init]) => String(url).endsWith('/api/projects/v13') && !init?.method).length;
  const signIn = async (session: 'a' | 'b') => {
    setWebSession(session);
    await jest.advanceTimersByTimeAsync(600);
  };
  // Saved before workspaces had owners: the first account to sign in keeps it, as before.
  const mine = { ...createStarterProject('Before accounts'), updatedAt: 1 };
  files.set(workspaceKey, JSON.stringify({ projects: [mine], activeProjectId: mine.id }));
  try {
    setToken(null);
    setApiBase(base);
    await loadV13Workspace();
    await signIn('a');
    expect(titles()).toEqual(['Before accounts']);
    expect(puts).toContainEqual(['alice', mine.id]);

    setToken(null);
    expect(titles()).not.toContain('Before accounts');
    const signedOut = getV13State().projects.map((p) => p.id);
    await saveV13Workspace();
    expect(JSON.parse(String(files.get(workspaceKey))).otherWorkspaces[JSON.stringify([base, 'alice'])].projects)
      .toContainEqual(expect.objectContaining({ id: mine.id }));

    await signIn('b');
    expect(titles()).toContain('Bob song');
    expect(titles()).not.toContain('Before accounts');
    expect(puts.filter(([who]) => who === 'bob').map(([, id]) => id)).not.toContain(mine.id);

    setToken(null);
    expect(getV13State().projects.map((p) => p.id)).toEqual(signedOut);

    // A song made signed out joins whoever signs in next; the automatic demo song is nobody's work.
    const guest = { ...createStarterProject('Made signed out'), updatedAt: 2 };
    setV13Projects([guest, ...getV13State().projects], guest.id);
    await signIn('a');
    expect(titles()).toEqual(['Made signed out', 'Before accounts']);
    expect(puts).toContainEqual(['alice', guest.id]);
    expect(puts.map(([, id]) => id)).not.toContain(signedOut[0]);
    // Restoring or renewing her session must not put her projects away, even for a moment.
    setWebSession('a');
    expect(titles()).toEqual(['Made signed out', 'Before accounts']);
    await jest.advanceTimersByTimeAsync(600);

    // Back in front within a minute: no pull; after a minute: pull the latest.
    const onAppState = jest.mocked(AppState.addEventListener).mock.calls.find(([type]) => type === 'change')![1];
    // Its audio address, saved by an older version, only worked on the phone: it must not stop this device from saving.
    const dead = [{ id: 'med_phone', name: 'a.wav', uri: 'blob:https://app/dead' }] as never;
    cloud.alice = [row({ ...createStarterProject('From my phone'), media: dead, updatedAt: 9 })];
    const pulled = pulls();
    onAppState('active');
    await jest.advanceTimersByTimeAsync(600);
    expect(pulls()).toBe(pulled);
    jest.setSystemTime(Date.now() + 61_000);
    onAppState('active');
    await jest.advanceTimersByTimeAsync(600);
    expect(pulls()).toBe(pulled + 1);
    expect(titles()).toEqual(expect.arrayContaining(['Before accounts', 'From my phone']));

    expect(JSON.stringify(getV13State().projects)).not.toContain('blob:');

    // A refused song does not hold back the next one, and is tried again without waiting for an edit.
    const song = (title: string, updatedAt = Date.now()) => ({ ...createStarterProject(title), updatedAt });
    const [refused, fine] = [song('Refused'), song('Fine')];
    respond = (snapshot) => (snapshot.id === refused.id ? Response.json({}, { status: 500 }) : Response.json(row(snapshot)));
    setV13Projects([refused, fine, ...getV13State().projects], fine.id);
    puts.length = 0;
    await jest.advanceTimersByTimeAsync(600);
    expect(puts.map(([, id]) => id)).toEqual(expect.arrayContaining([refused.id, fine.id]));
    expect(isCloudBehind()).toBe(true); // and she is told that it is only on this device
    respond = undefined;
    puts.length = 0;
    await jest.advanceTimersByTimeAsync(15_000);
    expect(puts).toEqual([['alice', refused.id]]);
    expect(isCloudBehind()).toBe(false);

    // Saved, but the answer was lost and she went on writing: still one song, with the newest edit.
    let stored = fine;
    respond = (snapshot) => { stored = snapshot; throw new TypeError('Failed to fetch'); };
    const edit = (title: string) => setV13Projects(getV13State().projects.map((p) => (p.id === fine.id ? { ...p, title, updatedAt: p.updatedAt + 10 } : p)));
    edit('Fine 1');
    await jest.advanceTimersByTimeAsync(600);
    expect(isCloudBehind()).toBe(true);
    respond = (snapshot) => {
      if (stored.title === 'Fine 2') return Response.json(row(snapshot));
      const current = { ...row(stored), revision: 'b'.repeat(32) };
      stored = snapshot;
      return Response.json({ current, unchanged: false }, { status: 409 });
    };
    edit('Fine 2');
    await jest.advanceTimersByTimeAsync(600);
    expect(titles().filter((title) => title.startsWith('Fine'))).toEqual(['Fine 2']);
    respond = undefined;

    expect(isCloudBehind()).toBe(false);

    // Signed out, there is no cloud to be behind.
    respond = () => { throw new TypeError('Failed to fetch'); };
    edit('Fine 3');
    await jest.advanceTimersByTimeAsync(600);
    expect(isCloudBehind()).toBe(true);
    setToken(null);
    expect(isCloudBehind()).toBe(false);
    respond = undefined;
    await signIn('a');

    // Bob's demo song from an older version shares its id with one of hers: he gets his own copy in his account.
    setToken(null);
    await signIn('b');
    setV13Projects([{ ...song('Bob demo'), id: mine.id }, ...getV13State().projects], mine.id);
    puts.length = 0;
    await jest.advanceTimersByTimeAsync(600);
    const own = getV13State().projects.find(({ title }) => title === 'Bob demo')!.id;
    expect(own).not.toBe(mine.id);
    expect(getV13State().activeProjectId).toBe(own);
    expect(puts).toEqual([['bob', own]]);
    setToken(null);
    await signIn('a');
    expect(titles()).toEqual(expect.arrayContaining(['Before accounts', 'Fine 3', 'Refused']));

    // Restart after the web session ended while the app was closed: her projects stay put away.
    await saveV13Workspace();
    await jest.isolateModulesAsync(async () => {
      /* eslint-disable @typescript-eslint/no-require-imports -- fresh modules stand for an app restart */
      (require('react-native') as typeof import('react-native')).Platform.OS = 'web';
      const storage = require('@/lib/v13/storage') as typeof import('@/lib/v13/storage');
      const store = require('@/state/v13-store') as typeof import('@/state/v13-store');
      (require('@/lib/api') as typeof import('@/lib/api')).setApiBase(base);
      /* eslint-enable @typescript-eslint/no-require-imports */
      await storage.loadV13Workspace();
      expect(store.getV13State().projects.map((p) => p.id)).toEqual(signedOut);
    });
  } finally {
    setToken(null);
    setApiBase('');
    Platform.OS = originalPlatform;
    globalThis.fetch = originalFetch;
    for (const [key, prop] of before) {
      if (prop) Object.defineProperty(globalThis, key, prop);
      else Reflect.deleteProperty(globalThis, key);
    }
    jest.useRealTimers();
  }
});
