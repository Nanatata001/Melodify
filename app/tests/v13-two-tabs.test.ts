import { Platform } from 'react-native';

import type { PendingTranscription } from '@/lib/v13/storage';
import type { StudioProject } from '@/types/v13';

import { memoryIndexedDb } from './mocks/memory-indexeddb';

const workspaceKey = 'melodify.v13.workspace.v1';
const files = new Map<IDBValidKey, unknown>();
const local = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => local.get(key) ?? null,
  setItem: (key: string, value: string) => { local.set(key, value); },
  removeItem: (key: string) => { local.delete(key); },
};
const reload = jest.fn();
/** Messages reach the other tabs only, and only while `hearing`. */
let hearing = true;
let channels: FakeChannel[] = [];
class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() { channels.push(this); }
  postMessage(data: unknown) {
    if (hearing) for (const other of channels) if (other !== this) other.onmessage?.({ data });
  }
}

/** Fresh modules over the same database stand for one more open tab. */
async function openTab() {
  let tab!: typeof import('@/lib/v13/storage') & typeof import('@/state/v13-store');
  await jest.isolateModulesAsync(async () => {
    /* eslint-disable @typescript-eslint/no-require-imports */
    (require('react-native') as typeof import('react-native')).Platform.OS = 'web';
    tab = { ...require('@/lib/v13/storage'), ...require('@/state/v13-store') };
    /* eslint-enable @typescript-eslint/no-require-imports */
    await tab.loadV13Workspace();
  });
  return tab;
}
type Tab = Awaited<ReturnType<typeof openTab>>;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const stored = () => JSON.parse(String(files.get(workspaceKey)));
const songs = (list: StudioProject[]) => list.map((p) => `${p.title} ${p.bpm}`).sort();
const edit = (tab: Tab, id: string, patch: Partial<StudioProject>) => {
  tab.selectV13Project(id);
  tab.updateActiveV13Project((p) => ({ ...p, ...patch }));
};

const originalPlatform = Platform.OS;
const globals = ['window', 'indexedDB'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeEach(async () => {
  Platform.OS = 'web';
  files.clear();
  local.clear();
  channels = [];
  hearing = true;
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryIndexedDb(files) });
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { addEventListener: jest.fn(), location: { reload }, BroadcastChannel: FakeChannel, localStorage },
  });
  const { createStarterProject } = await openTab();
  const projects = ['One', 'Two', 'Three'].map((title) => ({ ...createStarterProject(title), id: title, bpm: 100, updatedAt: 1 }));
  files.set(workspaceKey, JSON.stringify({ projects, activeProjectId: 'One' }));
  channels = [];
});
afterAll(() => {
  Platform.OS = originalPlatform;
  for (const [key, prop] of globals) {
    if (prop) Object.defineProperty(globalThis, key, prop);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('a tab that missed what another one saved adds its own work instead of putting the old work back', async () => {
  hearing = false;
  const a = await openTab();
  const b = await openTab();
  edit(a, 'One', { bpm: 101 });
  a.createV13Project({ title: 'New in A', bpm: 100 });
  a.deleteV13Project('Three');
  await a.saveV13Workspace();
  edit(b, 'Two', { bpm: 102 });
  b.createV13Project({ title: 'New in B', bpm: 100 });
  await b.saveV13Workspace();
  const all = ['New in A 100', 'New in B 100', 'One 101', 'Two 102'];
  expect(songs(stored().projects)).toEqual(all);
  expect(songs(b.getV13State().projects)).toEqual(all);
  await a.saveV13Workspace();
  expect(songs(stored().projects)).toEqual(all);
  expect(songs(a.getV13State().projects)).toEqual(all);
});

test('a save shows in the other tab at once, keeps what that tab has not saved, and is not answered forever', async () => {
  const a = await openTab();
  const b = await openTab();
  edit(b, 'One', { bpm: 90 });
  b.patchV13Prefs({ showFretboard: false });
  edit(a, 'Two', { bpm: 102 });
  a.patchV13Prefs({ lang: 'en' });
  await a.saveV13Workspace();
  await settle();
  expect(songs(b.getV13State().projects)).toEqual(['One 90', 'Three 100', 'Two 102']);
  expect(b.getV13State().undoStack).toHaveLength(1);

  await b.saveV13Workspace();
  await settle();
  const { projects, prefs } = a.getV13State();
  expect(songs(projects)).toEqual(['One 90', 'Three 100', 'Two 102']);
  await b.saveV13Workspace();
  await a.saveV13Workspace();
  await settle();
  expect(a.getV13State().projects).toBe(projects);
  expect(a.getV13State().prefs).toBe(prefs);

  // The open song changed under it: undo there would bring the older one back over it.
  edit(a, 'One', { bpm: 91 });
  await a.saveV13Workspace();
  await settle();
  expect(b.getActiveV13Project()).toMatchObject({ id: 'One', bpm: 91 });
  expect(b.undoV13()).toBe(false);
});

test('one song changed in both tabs at the same moment keeps both versions', async () => {
  const a = await openTab();
  const b = await openTab();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(12345);
  edit(a, 'One', { bpm: 101 });
  edit(b, 'One', { bpm: 102 });
  clock.mockRestore();
  await a.saveV13Workspace();
  await b.saveV13Workspace();
  await settle();
  const both = ['One (สำเนาจากเครื่องนี้) 101', 'One 102', 'Three 100', 'Two 100'];
  expect(songs(a.getV13State().projects)).toEqual(both);
  expect(songs(b.getV13State().projects)).toEqual(both);

  // Both waited for the same transcription and received it: that is one version, not two.
  edit(a, 'Two', { bpm: 103, lastJobId: 7 });
  await settle();
  edit(b, 'Two', { bpm: 103, lastJobId: 7 });
  await a.saveV13Workspace();
  await b.saveV13Workspace();
  expect(songs(stored().projects)).toEqual(both.map((song) => song.replace('Two 100', 'Two 103')));
});

test('a queued transcription outlives a save in another tab, and stays gone once it is done', async () => {
  hearing = false;
  const a = await openTab();
  const b = await openTab();
  const job = { queueId: 'q1', projectId: 'One' } as PendingTranscription;
  await a.setPendingTranscription('q1', job);
  edit(b, 'Two', { bpm: 102 });
  await b.saveV13Workspace();
  expect(stored().pendingTranscriptions).toEqual([job]);
  await a.setPendingTranscription('q1', null);
  edit(b, 'Two', { bpm: 103 });
  await b.saveV13Workspace();
  expect(stored().pendingTranscriptions).toEqual([]);
});

test('signing in or out in one tab never changes whose songs another tab shows, and loses none', async () => {
  hearing = false;
  const b = await openTab();
  // Another tab signed in: these songs became Alice's.
  const claimed = stored();
  const privateSong = { ...claimed.projects[0], id: 'private', title: 'Private' };
  files.set(workspaceKey, JSON.stringify({ ...claimed, owner: 'alice', projects: [...claimed.projects, privateSong] }));
  edit(b, 'One', { bpm: 101 });
  await b.saveV13Workspace();
  const guest = b.getV13State().projects;
  expect(guest).toHaveLength(1);
  expect(guest[0]).toMatchObject({ bpm: 101 });
  expect(guest[0].id).not.toBe('One');
  expect(stored().owner).toBe('');
  expect(songs(stored().otherWorkspaces.alice.projects)).toEqual(['One 100', 'Private 100', 'Three 100', 'Two 100']);

  const c = await openTab();
  expect(songs(c.getV13State().projects)).toEqual(songs(guest));
});

test('erasing this device in one tab restarts the others, so none saves its copy back', async () => {
  const a = await openTab();
  const b = await openTab();
  edit(b, 'One', { bpm: 99 });
  await a.clearV13Workspace();
  expect(reload).toHaveBeenCalledTimes(1);
  b.keepUnsavedProject();
  expect(files.has(workspaceKey)).toBe(false);
  expect(local.size).toBe(0);
});

test('an edit made just before the page closed is there when it opens again, unless a newer one was saved', async () => {
  hearing = false;
  const a = await openTab();
  edit(a, 'Two', { bpm: 102 });
  a.keepUnsavedProject();
  const b = await openTab();
  expect(songs(b.getV13State().projects)).toEqual(['One 100', 'Three 100', 'Two 102']);
  expect(b.getActiveV13Project()?.id).toBe('Two');
  expect(songs(stored().projects)).toEqual(['One 100', 'Three 100', 'Two 102']);
  expect(local.size).toBe(0);

  // A song that was never saved comes back as well.
  b.createV13Project({ title: 'New', bpm: 100 });
  b.keepUnsavedProject();
  const c = await openTab();
  expect(songs(c.getV13State().projects)).toEqual(['New 100', 'One 100', 'Three 100', 'Two 102']);

  edit(c, 'One', { bpm: 101 });
  c.keepUnsavedProject();
  const projects = stored().projects.map((p: StudioProject) => (p.id === 'One' ? { ...p, bpm: 105, updatedAt: Date.now() + 1000 } : p));
  files.set(workspaceKey, JSON.stringify({ ...stored(), projects }));
  const d = await openTab();
  expect(songs(d.getV13State().projects)).toContain('One 105');

  // Deleted in another tab after that edit: it stays deleted.
  edit(d, 'Two', { bpm: 110 });
  d.keepUnsavedProject();
  const kept = stored();
  files.set(workspaceKey, JSON.stringify({ ...kept, projects: kept.projects.filter((p: StudioProject) => p.id !== 'Two'),
    syncDeletes: [{ id: 'Two', updatedAt: Date.now() + 1000, deleted: true }] }));
  const e = await openTab();
  expect(songs(e.getV13State().projects).join()).not.toContain('Two');
});

test('missing a wipe notification cannot restore the erased workspace', async () => {
  hearing = false;
  const a = await openTab();
  const b = await openTab();
  await a.clearV13Workspace();
  edit(b, 'One', { bpm: 99 });
  await expect(b.saveV13Workspace()).rejects.toThrow('cleared');
  expect(files.has(workspaceKey)).toBe(false);
});
