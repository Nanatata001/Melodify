import { render, waitFor } from '@testing-library/react-native';
import { Redirect } from 'expo-router';
import { createElement } from 'react';
import { Platform } from 'react-native';

import ProjectRoute from '@/app/project/[id]';
import SectionRoute from '@/app/section/[id]';
import { migrateLegacyProjects } from '@/lib/v13/legacy-migration';
import { loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
import { getState, type AppState, type Section } from '@/state/store';
import { createV13Project, deleteV13Project, getV13State, resetV13Store } from '@/state/v13-store';

import { memoryIndexedDb } from './mocks/memory-indexeddb';

jest.mock('@/state/store', () => ({ getState: jest.fn() }));
jest.mock('@/lib/api', () => ({ hasStorageSession: () => false, subscribeApiSession: jest.fn() }));
jest.mock('expo-router', () => ({
  Redirect: jest.fn(() => null),
  useLocalSearchParams: () => ({ id: mockRouteId }),
}));

let mockRouteId: string;

test('migrates local sections with notes once, including across a restart and after deletion', async () => {
  const originalPlatform = Platform.OS;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  let failMigrationSave = true;
  const memoryDb = memoryIndexedDb(new Map(), (value) => {
    if (failMigrationSave && typeof value === 'string' && JSON.parse(value).migratedLegacySections?.length) {
      failMigrationSave = false;
      throw new Error('disk full');
    }
  });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryDb });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: { getItem: () => null, setItem: jest.fn(), removeItem: jest.fn() },
      addEventListener: jest.fn(),
    },
  });
  Platform.OS = 'web';

  const notes: Section['notes'] = [{ id: 1, s: 1, midi: 64, beat: 1, dur: 1, tag: 'h', tagUnsure: false, unsure: false }];
  const section: Section = {
    id: 'verse', projectId: 'song', name: 'Verse', notes, origNotes: [], bpm: 120, bars: 1,
    state: 'edit', a: 10, b: 12, audioStart: 10, audioUri: null, stored: false,
    tuningKey: 'guitar:drop_d', practice: { speed: 1, loop: { on: false, a: 0, b: 0 } },
  };
  const existing = { ...section, id: 'already-imported' };
  const empty = { ...section, id: 'empty', notes: [] };
  const demo = { ...section, id: 'demo', demo: true };
  const legacy: AppState = {
    projects: {
      song: {
        id: 'song', name: 'Song', instrument: 'guitar', songLen: 12, sectionIds: [section.id, existing.id, empty.id, demo.id],
        updatedAt: 0, share: { vis: 'private', token: null, revokedTokens: [] }, cover: ['', ''],
      },
    },
    sections: { [section.id]: section, [existing.id]: existing, [empty.id]: empty, [demo.id]: demo },
    user: null, lastSectionId: null, jobs: [], serverBase: '', tips: true, hiddenTips: {}, latencyMs: null, showVib: false,
    draft: {
      projectId: null, source: 'file', audio: null, sel: [0, 0], sectionName: '', instrument: 'guitar',
      lai: 'auto', tuning: 'drop_d', separation: 'off', consent: false, storeAudio: false,
    },
  };
  jest.mocked(getState).mockReturnValue(legacy);
  const before = JSON.stringify(legacy);
  const id = 'proj_transcription_verse';

  try {
    resetV13Store();
    const active = createV13Project({ id: 'proj_transcription_already-imported', title: 'Preserved' });
    await saveV13Workspace();
    resetV13Store();
    await loadV13Workspace();

    await expect(migrateLegacyProjects()).rejects.toThrow('disk full');
    await Promise.all([migrateLegacyProjects(), migrateLegacyProjects()]);
    expect(getV13State().activeProjectId).toBe(active.id);
    expect(getV13State().projects).toHaveLength(3);
    expect(getV13State().projects.find((project) => project.id === id)).toMatchObject({
      title: 'Song · Verse', instrument: 'guitar', tuning: 'drop_d', bpm: 120,
      compositionItems: [{ midi: 64, tag: 'h', startMs: 500, endMs: 1000 }],
    });
    expect(getV13State().projects.find((project) => project.id === active.id)?.title).toBe('Preserved');

    mockRouteId = 'song';
    const projectRoute = await render(createElement(ProjectRoute));
    await waitFor(() => expect(jest.mocked(Redirect).mock.lastCall?.[0].href).toBe('/score'));
    expect(getV13State().activeProjectId).toBe(id);
    await projectRoute.unmount();

    deleteV13Project(id);
    await saveV13Workspace();
    resetV13Store();
    await loadV13Workspace();
    await migrateLegacyProjects();
    expect(getV13State().projects).toHaveLength(2);
    expect(getV13State().projects.some((project) => project.id === id)).toBe(false);
    expect(JSON.stringify(legacy)).toBe(before);

    mockRouteId = 'verse';
    const sectionRoute = await render(createElement(SectionRoute));
    await waitFor(() => expect(jest.mocked(Redirect).mock.lastCall?.[0].href).toBe('/'));
    await sectionRoute.unmount();
  } finally {
    Platform.OS = originalPlatform;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalIndexedDb) Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
    resetV13Store();
  }
});
