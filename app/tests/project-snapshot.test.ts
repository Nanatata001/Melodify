import { mergeCloudProject, snapshotProject, type ProjectWorkspace } from '../src/lib/project-snapshot';
import type { Project, Section } from '../src/state/store';

function workspace(): ProjectWorkspace {
  const project: Project = { id: 'p1', name: 'เพลง', instrument: 'phin', songLen: 0, sectionIds: ['s1'],
    updatedAt: 12, cover: ['#123', '#456'], share: { vis: 'link', token: 'secret-link', revokedTokens: ['secret-old'] } };
  const section: Section = { id: 's1', projectId: 'p1', name: 'ท่อน', a: 0, b: 0, state: 'none', stored: true,
    bpm: 72, bars: 4, notes: [{ id: 1, midi: 60, beat: 2, dur: 1, s: 1, tag: 'h', tagUnsure: false,
      unsure: false, startMs: 2050, endMs: 2200, vib: true, tagBy: 'user' }], origNotes: [],
    practice: { speed: 0.75, loop: { on: true, a: 2, b: 4 } }, audioUri: 'file:///private/song.wav',
    audioKey: 'private-audio', audioStart: 2.5, serverJobId: 123, sha: 'private-hash',
    pinned: { lai: 'yai', tuning: 'yai', separation: 'auto', fileName: 'private-song.wav' } };
  return { projects: { p1: project }, sections: { s1: section } };
}

test('serializes musical data and beat-based loops without local data or share credentials', () => {
  const local = workspace();
  const snapshot = snapshotProject(local.projects.p1, local.sections);
  const output = JSON.stringify(snapshot);
  for (const secret of ['file://', 'private-audio', 'private-hash', 'private-song.wav', 'secret-link', 'secret-old', 'serverJobId']) {
    expect(output).not.toContain(secret);
  }
  expect(snapshot.sections[0].notes[0]).toMatchObject({ startMs: 2050, endMs: 2200, tagBy: 'user' });
  expect(snapshot.sections[0].practice.loop).toEqual({ on: true, a: 2, b: 4 });
  expect(snapshot.sections[0]).toMatchObject({ a: 0, b: 0 });
});

test('imports a remote-only project without pretending audio or links were backed up', () => {
  const local = workspace();
  const snapshot = snapshotProject(local.projects.p1, local.sections);
  const result = mergeCloudProject({ projects: {}, sections: {} }, { ok: true, snapshot });
  expect(result.status).toBe('imported');
  expect(result.workspace.sections.s1).toMatchObject({ audioUri: null, audioKey: null, stored: false,
    pinned: { fileName: null }, practice: { loop: { a: 2, b: 4 } } });
  expect(result.workspace.projects.p1.share).toMatchObject({ vis: 'private', token: null });
});

test('retains every local value for network failure, divergence, section collision and malformed response', () => {
  const local = workspace();
  const snapshot = snapshotProject(local.projects.p1, local.sections);
  const failed = mergeCloudProject(local, { ok: false });
  expect(failed).toEqual({ workspace: local, status: 'failed' });
  expect(mergeCloudProject(local, { ok: true, snapshot }).status).toBe('unchanged');
  const changed = { ...snapshot, project: { ...snapshot.project, name: 'แก้จากเครื่องอื่น' } };
  expect(mergeCloudProject(local, { ok: true, snapshot: changed })).toEqual({ workspace: local, status: 'conflict' });
  const collision = { ...snapshot, project: { ...snapshot.project, id: 'p2' },
    sections: snapshot.sections.map((s) => ({ ...s, projectId: 'p2' })) };
  expect(mergeCloudProject(local, { ok: true, snapshot: collision })).toEqual({ workspace: local, status: 'conflict' });
  const bad = { ...snapshot, sections: [] };
  expect(mergeCloudProject(local, { ok: true, snapshot: bad })).toEqual({ workspace: local, status: 'failed' });
  const corrupt = { ...snapshot, sections: [{ ...snapshot.sections[0], bpm: NaN }] };
  expect(mergeCloudProject(local, { ok: true, snapshot: corrupt })).toEqual({ workspace: local, status: 'failed' });
  expect(local.sections.s1.audioUri).toBe('file:///private/song.wav');
});

test('ignores unexpected local-only fields in untrusted remote sections', () => {
  const local = workspace();
  const snapshot = snapshotProject(local.projects.p1, local.sections);
  const injected = { ...snapshot, sections: [{ ...snapshot.sections[0], audioUri: 'https://untrusted.invalid/a',
    serverJobId: 19, sha: 'bogus' }] };
  const result = mergeCloudProject({ projects: {}, sections: {} }, { ok: true, snapshot: injected });
  expect(result.status).toBe('imported');
  expect(result.workspace.sections.s1.audioUri).toBeNull();
  expect(result.workspace.sections.s1.serverJobId).toBeUndefined();
  expect(result.workspace.sections.s1.sha).toBeUndefined();
});
