/// <reference types="jest" />
import { Platform } from 'react-native';

const mockRead = jest.fn();
const mockWrite = jest.fn();
const mockDraft = jest.fn();
const mockPeek = jest.fn();
const mockClearDraft = jest.fn();
const mockVerify = jest.fn();
const mockRestore = jest.fn();
const mockRevoke = jest.fn();
const mockRestoreAudio = jest.fn();
const mockKeepAudio = jest.fn();
const mockForgetAudio = jest.fn();
let mockBase = 'https://api.example.org';
let mockExpired: (() => void) | undefined;
let mockOtherTab: (() => void) | undefined;
jest.mock('@/state/persistence', () => ({
  readSavedState: () => mockRead(), writeSavedState: (value: string) => mockWrite(value),
  peekSavedState: () => mockPeek(),
  readPendingDraft: () => mockDraft(), clearPendingDraft: () => mockClearDraft(),
}));
jest.mock('@/lib/audio-store', () => ({
  forgetAudio: (...args: unknown[]) => mockForgetAudio(...args), keepAudio: (...args: unknown[]) => mockKeepAudio(...args), restoreAudio: (...args: unknown[]) => mockRestoreAudio(...args),
}));
jest.mock('@/lib/api', () => ({
  getApiBase: () => mockBase,
  setApiBase: (url: string) => { mockBase = url; },
  isDemoMode: () => !mockBase,
  hasSessionHint: () => false,
  hasStorageSession: () => false,
  restoreGoogleSession: () => mockRestore(),
  restoreNativeGoogleSession: jest.fn().mockResolvedValue(null),
  forgetNativeSession: jest.fn().mockResolvedValue(undefined),
  verifyGoogleSession: (...args: unknown[]) => mockVerify(...args),
  revokeGoogleSession: () => mockRevoke(),
  onOtherTabSignedOut: (listener: () => void) => { mockOtherTab = listener; },
  setSessionExpiredHandler: (handler: () => void) => { mockExpired = handler; },
  setWebSession: jest.fn(), setToken: jest.fn(),
  hasToken: () => true, deleteAccount: async () => ({ ok: true, status: 'deleted' }),
}));
jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: {} }));

beforeEach(() => {
  jest.resetModules();
  mockBase = 'https://api.example.org';
  mockExpired = undefined;
  mockRead.mockReset().mockResolvedValue(null);
  mockWrite.mockReset().mockResolvedValue(undefined);
  mockPeek.mockReset().mockReturnValue(null);
  mockDraft.mockReset().mockResolvedValue(null);
  mockClearDraft.mockReset().mockResolvedValue(undefined);
  mockRestore.mockReset().mockResolvedValue(null);
  mockRevoke.mockReset().mockResolvedValue(undefined);
  mockVerify.mockReset();
  mockRestoreAudio.mockReset().mockResolvedValue(null);
  mockKeepAudio.mockReset();
  mockForgetAudio.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
});

test.each(['section', 'project'] as const)('keeps shared audio in another workspace when deleting %s', async (action) => {
  const section = { id: 's', projectId: 'p', notes: [], origNotes: [], audioUri: 'file://shared', audioKey: 'shared' };
  const workspace = { projects: { p: { id: 'p', name: 'Work', sectionIds: ['s'], instrument: 'phin' } },
    sections: { s: section }, lastSectionId: null, draft: { projectId: null } };
  mockRead.mockResolvedValue(JSON.stringify({ serverBase: mockBase, projects: {}, sections: {}, workspaces: {
    'account:https://api.example.org:a@example.org': workspace,
    'account:https://api.example.org:b@example.org': workspace,
  } }));
  mockRestore.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  if (action === 'section') store.removeSection('s');
  if (action === 'project') store.removeProject('p');
  expect(mockForgetAudio).not.toHaveBeenCalled();
  await store.signOut();
  mockVerify.mockResolvedValue({ email: 'b@example.org', session_id: 'b' });
  await store.signInWithGoogle('credential', true, new AbortController().signal);
  expect(store.getState().sections.s.audioKey).toBe('shared');
  store.removeProject('p');
  expect(mockForgetAudio).toHaveBeenCalledTimes(1);
  expect(mockForgetAudio.mock.calls[0][0]).toBe('shared');
});

test('separates projects and drafts between accounts, and restores the first account on return', async () => {
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  mockVerify.mockResolvedValueOnce({ email: 'a@example.org', session_id: 'a' });
  await store.signInWithGoogle('first', true, new AbortController().signal);
  const project = store.addProject('งานของ A', 'phin');
  store.updateDraft({ sectionName: 'ร่างของ A' });
  await store.signOut();
  expect(store.getState().projects[project.id]).toBeUndefined();
  mockVerify.mockResolvedValueOnce({ email: 'b@example.org', session_id: 'b' });
  await store.signInWithGoogle('second', true, new AbortController().signal);
  expect(store.getState().projects[project.id]).toBeUndefined();
  expect(store.getState().draft.sectionName).not.toBe('ร่างของ A');
  store.addProject('งานของ B', 'guitar');
  await store.signOut();
  mockVerify.mockResolvedValueOnce({ email: 'a@example.org', session_id: 'a2' });
  await store.signInWithGoogle('again', true, new AbortController().signal);
  expect(store.getState().projects[project.id]?.name).toBe('งานของ A');
  expect(store.getState().draft.sectionName).toBe('ร่างของ A');
  expect(Object.values(store.getState().projects).some((p) => p.name === 'งานของ B')).toBe(false);
  mockExpired?.();
  expect(store.getState().projects[project.id]).toBeUndefined();
});

test('keeps pre-migration work without assigning it to an unknown account', async () => {
  const old = { id: 'old', name: 'งานเก่า', instrument: 'phin', sectionIds: [], share: { vis: 'private', token: null, revokedTokens: [] } };
  mockRead.mockResolvedValue(JSON.stringify({ serverBase: mockBase, projects: { old }, sections: {}, lastSectionId: null }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  mockVerify.mockResolvedValue({ email: 'new@example.org', session_id: 'new' });
  await store.signInWithGoogle('credential', true, new AbortController().signal);
  expect(store.getState().projects.old).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const saved = JSON.parse(mockWrite.mock.calls.at(-1)![0]);
  expect(saved.workspaces.legacy.projects.old.name).toBe('งานเก่า');
});

test('reload restores only the workspace matching the verified session', async () => {
  const first = require('../src/state/store') as typeof import('../src/state/store');
  await first.hydrateState();
  await first.restoreSession();
  mockVerify.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  await first.signInWithGoogle('credential', true, new AbortController().signal);
  const project = first.addProject('งานส่วนตัว A', 'phin');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const saved = mockWrite.mock.calls.at(-1)![0];

  jest.resetModules();
  mockRead.mockResolvedValue(saved);
  mockRestore.mockResolvedValue({ email: 'b@example.org', session_id: 'b' });
  const second = require('../src/state/store') as typeof import('../src/state/store');
  await second.hydrateState();
  await second.restoreSession();
  expect(second.getState().projects[project.id]).toBeUndefined();

  jest.resetModules();
  mockRestore.mockResolvedValue({ email: 'a@example.org', session_id: 'a2' });
  const third = require('../src/state/store') as typeof import('../src/state/store');
  await third.hydrateState();
  await third.restoreSession();
  expect(third.getState().projects[project.id]?.name).toBe('งานส่วนตัว A');
});

test('failed sign-out keeps the current account and its work', async () => {
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  mockVerify.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  await store.signInWithGoogle('credential', true, new AbortController().signal);
  const project = store.addProject('A private', 'phin');
  mockRevoke.mockRejectedValueOnce(new Error('network'));
  await expect(store.signOut()).rejects.toThrow('network');
  expect(store.getState().user?.email).toBe('a@example.org');
  expect(store.getState().projects[project.id]?.name).toBe('A private');
});

test('legacy work is only restored after an explicit choice and preserves colliding projects', async () => {
  const old = { id: 'p1', name: 'old work', instrument: 'phin', sectionIds: [], share: { vis: 'private', token: null, revokedTokens: [] } };
  mockRead.mockResolvedValue(JSON.stringify({ serverBase: mockBase, projects: { p1: old }, sections: {}, lastSectionId: null }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  expect(store.recoverLegacyWorkspace()).toBe(false);
  mockVerify.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  await store.signInWithGoogle('credential', true, new AbortController().signal);
  const existing = store.getState().projects.p1;
  expect(store.recoverLegacyWorkspace()).toBe(true);
  expect(store.getState().projects.p1).toEqual(existing);
  expect(Object.values(store.getState().projects).some((project) => project.name === 'old work')).toBe(true);
  expect(store.recoverLegacyWorkspace()).toBe(false);
});

test('delayed audio restoration cannot overwrite another account after switching', async () => {
  let complete!: (value: string | null) => void;
  const pending = new Promise<string | null>((resolve) => { complete = resolve; });
  mockRestoreAudio.mockReturnValue(pending);
  mockRead.mockResolvedValue(JSON.stringify({
    serverBase: mockBase, projects: {}, sections: {},
    workspaces: {
      'account:https://api.example.org:a@example.org': {
        projects: { p: { id: 'p', name: 'A', sectionIds: ['s'], instrument: 'phin' } },
        sections: { s: { id: 's', projectId: 'p', notes: [], origNotes: [], audioUri: null, audioKey: 'a' } },
        lastSectionId: null, draft: { projectId: null },
      },
      'account:https://api.example.org:b@example.org': {
        projects: { p: { id: 'p', name: 'B', sectionIds: ['s'], instrument: 'phin' } },
        sections: { s: { id: 's', projectId: 'p', notes: [], origNotes: [], audioUri: null } },
        lastSectionId: null, draft: { projectId: null },
      },
    },
  }));
  mockRestore.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  await store.signOut();
  mockVerify.mockResolvedValue({ email: 'b@example.org', session_id: 'b' });
  await store.signInWithGoogle('credential', true, new AbortController().signal);
  complete('blob:from-a');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.getState().sections.s.audioUri).toBeNull();
});

test('demo workspace remains available when signing out and back in', async () => {
  mockBase = '';
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  const project = store.addProject('local demo', 'phin');
  await store.signOut();
  expect(store.getState().projects[project.id]?.name).toBe('local demo');
  await store.signIn();
  expect(store.getState().projects[project.id]?.name).toBe('local demo');
});

test('a late sign-out cannot sign out an account which has since changed', async () => {
  let complete!: () => void;
  mockRevoke.mockReturnValueOnce(new Promise<void>((resolve) => { complete = resolve; }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  mockVerify.mockResolvedValueOnce({ email: 'a@example.org', session_id: 'a' });
  await store.signInWithGoogle('first', true, new AbortController().signal);
  const logout = store.signOut();
  mockVerify.mockResolvedValueOnce({ email: 'b@example.org', session_id: 'b' });
  await store.signInWithGoogle('second', true, new AbortController().signal);
  complete();
  await logout;
  expect(store.getState().user?.email).toBe('b@example.org');
});

test('delayed audio attachment cannot write into a different account with the same section id', async () => {
  let complete!: (value: { key: string; uri: string }) => void;
  mockKeepAudio.mockReturnValue(new Promise((resolve) => { complete = resolve; }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  mockVerify.mockResolvedValueOnce({ email: 'a@example.org', session_id: 'a' });
  await store.signInWithGoogle('first', true, new AbortController().signal);
  const id = Object.keys(store.getState().sections)[0];
  const pending = store.attachAudio(id, 'blob:private', 'private.wav');
  await store.signOut();
  mockVerify.mockResolvedValueOnce({ email: 'b@example.org', session_id: 'b' });
  await store.signInWithGoogle('second', true, new AbortController().signal);
  expect(store.getState().sections[id]).toBeDefined();
  complete({ key: 'private-key', uri: 'blob:private' });
  await pending;
  expect(store.getState().sections[id].audioKey).not.toBe('private-key');
});

test.each(['wipeLocalData', 'deleteAccountAndData', 'wipeEverything'] as const)('%s leaves nobody\'s work, address or unsent file behind', async (wipe) => {
  const section = (audioKey: string) => ({ id: 's', projectId: 'p', notes: [], origNotes: [], audioUri: null, audioKey });
  const workspace = (audioKey: string) => ({ projects: { p: { id: 'p', name: 'Private work', sectionIds: ['s'], instrument: 'phin' } },
    sections: { s: section(audioKey) }, lastSectionId: null, draft: { projectId: null } });
  mockRead.mockResolvedValue(JSON.stringify({ serverBase: mockBase, projects: {}, sections: {}, workspaces: {
    [`account:${mockBase}:a@example.org`]: workspace('a-audio'), [`account:${mockBase}:b@example.org`]: workspace('b-audio'),
  } }));
  mockDraft.mockResolvedValue(JSON.stringify({ owner: 'b@example.org', draft: {}, audioKey: 'draft-audio' }));
  mockRestore.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  await store[wipe]();
  store.setState({ tips: false });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const saved = String(mockWrite.mock.calls.at(-1)![0]);
  expect(saved).not.toContain('Private work');
  expect(saved).not.toContain('b@example.org');
  if (wipe === 'deleteAccountAndData') expect(saved).not.toContain('a@example.org');
  expect(mockForgetAudio.mock.calls.map(([key]) => key).sort()).toEqual(['a-audio', 'b-audio', 'draft-audio']);
  expect(mockClearDraft).toHaveBeenCalled();
});

test('two running transcriptions are both kept, also from a save that knew only one', async () => {
  const job = (sectionId: string) => ({ sectionId, jobId: `q-${sectionId}`, title: sectionId }) as import('../src/state/store').ActiveJob;
  mockRead.mockResolvedValue(JSON.stringify({ serverBase: mockBase, projects: {}, sections: {}, workspaces: {
    [`guest:${mockBase}`]: { projects: {}, sections: {}, lastSectionId: null, draft: { projectId: null }, activeJob: job('one') },
  } }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  store.setActiveJob(job('two'));
  store.setActiveJob({ ...job('two'), jobId: 'sent' });
  expect(store.getState().jobs.map(({ jobId }) => jobId)).toEqual(['q-one', 'sent']);
  store.clearActiveJob('one');
  expect(store.getState().jobs.map(({ jobId }) => jobId)).toEqual(['sent']);
});

test('two tabs keep each other\'s jobs, and a sign-out in one puts the account away in both', async () => {
  const job = (sectionId: string) => ({ sectionId, jobId: `q-${sectionId}`, title: sectionId }) as import('../src/state/store').ActiveJob;
  mockRestore.mockResolvedValue({ email: 'a@example.org', session_id: 'a' });
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const other = JSON.parse(String(mockWrite.mock.calls.at(-1)![0]));
  const shown = other.workspaces[`account:${mockBase}:a@example.org`];
  shown.jobs = [job('theirs')];
  shown.sections.theirs = { id: 'theirs', projectId: 'p', notes: [], origNotes: [], audioUri: 'blob:other-tab', audioKey: 'k' };
  mockPeek.mockReturnValue(JSON.stringify(other));
  store.setActiveJob(job('mine'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.getState().jobs.map(({ sectionId }) => sectionId)).toEqual(['theirs', 'mine']);
  expect(store.getState().sections.theirs.audioUri).toBeNull();
  mockPeek.mockReturnValue(String(mockWrite.mock.calls.at(-1)![0]));
  store.clearActiveJob('theirs');
  expect(store.getState().jobs.map(({ sectionId }) => sectionId)).toEqual(['mine']);
  mockOtherTab!();
  expect(store.getState()).toMatchObject({ user: null, jobs: [] });
});

test('a save from another tab never takes the audio of a song from the tab that made it', async () => {
  let saved: string | null = null;
  mockPeek.mockImplementation(() => saved);
  mockWrite.mockImplementation(async (value: string) => { saved = value; });
  mockKeepAudio.mockImplementation(async (key: string, uri: string) => ({ key, uri }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  const { id } = store.addSection(store.addProject('Mine', 'phin').id, { name: 'Mine', audioUri: 'blob:mine', audioKey: 'draft-1' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  // kept again under the same key, in case another tab dropped the draft's copy
  expect(mockKeepAudio).toHaveBeenCalledWith('draft-1', 'blob:mine', undefined);
  const other = JSON.parse(saved!);
  for (const workspace of Object.values<{ sections: Record<string, { audioUri: string | null }> }>(other.workspaces)) {
    if (workspace.sections[id]) workspace.sections[id].audioUri = null;
  }
  saved = JSON.stringify({ ...other, savedBy: 'other tab' });
  expect([store.isAudioUsed('draft-1'), store.isAudioUsed('draft-2')]).toEqual([true, false]);
  store.updateSection(id, { bpm: 90 });
  expect(store.getState().sections[id]).toMatchObject({ audioUri: 'blob:mine', audioKey: 'draft-1', bpm: 90 });
});

test('two tabs that save at the same moment lose nothing, and what one deletes stays deleted', async () => {
  let saved: string | null = null;
  mockRead.mockImplementation(async () => saved);
  mockPeek.mockImplementation(() => saved);
  mockWrite.mockImplementation(async (value: string) => { saved = value; });
  mockKeepAudio.mockImplementation(async (key: string, uri: string) => ({ key, uri }));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const open = async () => {
    jest.resetModules();
    const tab = require('../src/state/store') as typeof import('../src/state/store');
    await tab.hydrateState();
    await tab.restoreSession();
    await settle();
    return tab;
  };
  const add = (tab: Awaited<ReturnType<typeof open>>, name: string) => {
    const { id } = tab.addSection(tab.addProject(name, 'phin').id, { name, audioUri: `blob:${name}` });
    tab.setActiveJob({ sectionId: id, jobId: '', title: name } as import('../src/state/store').ActiveJob);
    return id;
  };
  const a = await open();
  const b = await open();
  // nothing is written until both are done, so the second writes over the first
  const [one, two] = [add(a, 'one'), add(b, 'two')];
  await settle();
  a.updateSection(one, { bpm: 90 });
  await settle();
  b.updateSection(two, { bpm: 80 });
  await settle();
  for (const tab of [a, b]) {
    tab.setState({});
    await settle();
    expect(tab.getState().jobs.map(({ title }) => title).sort()).toEqual(['one', 'two']);
    expect(tab.getState().sections).toMatchObject({ [one]: { bpm: 90, notes: [] }, [two]: { bpm: 80, notes: [] } });
  }
  b.removeSection(one);
  await settle();
  a.updateSection(one, { bpm: 70 });
  expect(a.getState().sections[one]).toBeUndefined();
  expect(a.getState().sections[two].bpm).toBe(80);
});

test('a wipe that leaves data on the device says what stayed, after clearing the rest', async () => {
  const section = { id: 's', projectId: 'p', notes: [], origNotes: [], audioUri: 'file://kept', audioKey: 'kept' };
  mockRead.mockResolvedValue(JSON.stringify({ serverBase: mockBase, projects: {}, sections: {}, workspaces: {
    [`guest:${mockBase}`]: { projects: { p: { id: 'p', name: 'Work', sectionIds: ['s'], instrument: 'phin' } },
      sections: { s: section }, lastSectionId: null, draft: { projectId: null } },
  } }));
  mockForgetAudio.mockRejectedValueOnce(new Error('disk busy'));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState();
  await store.restoreSession();
  await expect(store.wipeLocalData()).rejects.toMatchObject({ parts: ['audio'] });
  expect(store.getState().sections).toEqual({});
});

test('local work is ready before a slow session check, and a sign-in made meanwhile wins', async () => {
  let answer!: (value: unknown) => void;
  mockRestore.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const store = require('../src/state/store') as typeof import('../src/state/store');
  await store.hydrateState(); // does not wait for the server
  const restoring = store.restoreSession();
  expect(store.getState().sessionReady).toBeFalsy();
  mockVerify.mockResolvedValue({ email: 'b@example.org', session_id: 'b' });
  await store.signInWithGoogle('credential', true, new AbortController().signal);
  answer({ email: 'a@example.org', session_id: 'a' });
  await restoring;
  expect(store.getState().user?.email).toBe('b@example.org');
  expect(store.getState().sessionReady).toBe(true);
});
