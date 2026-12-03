import { backupProject, overwriteCloudProject, restoreProjects, type CloudContext } from '../src/lib/project-cloud-service';
import { snapshotProject, type ProjectWorkspace } from '../src/lib/project-snapshot';
import type { Project, Section } from '../src/state/store';

const reply = (status: number, body: unknown): Response => ({ status, ok: status >= 200 && status < 300,
  json: async () => body } as Response);

function setup() {
  let scope: string | null = 'server:account-a';
  let generation = 0;
  const revisions = new Map<string, number>();
  const request = jest.fn<Promise<Response>, [string, RequestInit?]>();
  const ctx: CloudContext = { currentScope: () => scope, sessionGeneration: () => generation, request,
    revisions: { get: async (s, id) => revisions.get(`${s}:${id}`) ?? null,
      set: async (s, id, revision) => { revisions.set(`${s}:${id}`, revision); } } };
  const project: Project = { id: 'p1', name: 'เพลง', instrument: 'phin', songLen: 0, sectionIds: ['s1'],
    updatedAt: 1, cover: ['#123', '#456'], share: { vis: 'private', token: null, revokedTokens: [] } };
  const section: Section = { id: 's1', projectId: 'p1', name: 'ท่อน', a: 0, b: 0, state: 'none', stored: true,
    bpm: 72, bars: 4, notes: [], origNotes: [], practice: { speed: 1, loop: { on: false, a: 0, b: 4 } },
    audioUri: 'file:///private.wav', audioKey: 'local', audioStart: 0 };
  const workspace: ProjectWorkspace = { projects: { p1: project }, sections: { s1: section } };
  return { ctx, request, revisions, workspace, setScope: (next: string | null) => { scope = next; generation++; } };
}

test('backup uses create revision, then its own recorded revision; never sends local audio', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(200, { revision: 1 })).mockResolvedValueOnce(reply(200, { revision: 2 }));
  expect(await backupProject(ctx, workspace, 'p1')).toEqual({ status: 'saved', revision: 1 });
  expect(await backupProject(ctx, workspace, 'p1')).toEqual({ status: 'saved', revision: 2 });
  expect(JSON.parse(request.mock.calls[0][1]!.body as string).revision).toBe(0);
  expect(JSON.parse(request.mock.calls[1][1]!.body as string).revision).toBe(1);
  expect(request.mock.calls[0][1]!.body).not.toContain('private.wav');
  expect(revisions.get('server:account-a:p1')).toBe(2);
});

test('conflicts, failures and account changes never advance a revision', async () => {
  const { ctx, request, revisions, workspace, setScope } = setup();
  request.mockResolvedValueOnce(reply(409, {})).mockResolvedValueOnce(reply(503, {}));
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('conflict');
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('unavailable');
  request.mockImplementationOnce(async () => { setScope('server:account-b'); return reply(200, { revision: 1 }); });
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('account_changed');
  setScope('server:account-a');
  request.mockImplementationOnce(async () => { setScope(null); setScope('server:account-a'); return reply(200, { revision: 1 }); });
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('account_changed');
  expect(revisions.size).toBe(0);
});

test('restore fetches every page before applying and retains divergent local work', async () => {
  const { ctx, request, revisions, workspace } = setup();
  const snapshot = snapshotProject(workspace.projects.p1, workspace.sections);
  const snapshot2 = { project: { ...snapshot.project, id: 'p2', sectionIds: [] }, sections: [] };
  const local = { ...workspace, projects: { p1: { ...workspace.projects.p1, name: 'local changes' } } };
  request.mockResolvedValueOnce(reply(200, { projects: [{ project_id: 'p1', revision: 2 }], nextCursor: 'p1' }))
    .mockResolvedValueOnce(reply(200, { projects: [{ project_id: 'p2', revision: 1 }], nextCursor: null }))
    .mockResolvedValueOnce(reply(200, { snapshot, revision: 2 }))
    .mockResolvedValueOnce(reply(200, { snapshot: snapshot2, revision: 1 }));
  const apply = jest.fn();
  expect(await restoreProjects(ctx, () => local, apply)).toEqual({ status: 'restored', imported: 1,
    unchanged: 0, conflicts: 1, revisionSaveFailed: false });
  expect(apply.mock.calls[0][0].projects.p1.name).toBe('local changes');
  expect(apply.mock.calls[0][0].projects.p2.name).toBe('เพลง');
  expect(revisions.has('server:account-a:p1')).toBe(false);
  expect(revisions.get('server:account-a:p2')).toBe(1);
});

test('partial retrieval, malformed pagination, network errors and account switches never modify local data', async () => {
  const { ctx, request, revisions, workspace, setScope } = setup();
  const apply = jest.fn();
  request.mockResolvedValueOnce(reply(200, { projects: [{ project_id: 'p1', revision: 1 }], nextCursor: null }))
    .mockResolvedValueOnce(reply(503, {}));
  expect((await restoreProjects(ctx, () => workspace, apply)).status).toBe('unavailable');
  request.mockResolvedValueOnce(reply(200, { projects: [], nextCursor: 'unknown' }));
  expect((await restoreProjects(ctx, () => workspace, apply)).status).toBe('failed');
  request.mockRejectedValueOnce(new Error('offline'));
  expect((await restoreProjects(ctx, () => workspace, apply)).status).toBe('failed');
  request.mockImplementationOnce(async () => { setScope('server:account-b'); return reply(200, { projects: [], nextCursor: null }); });
  expect((await restoreProjects(ctx, () => workspace, apply)).status).toBe('account_changed');
  expect(apply).not.toHaveBeenCalled();
  expect(revisions.size).toBe(0);
  expect(workspace.sections.s1.audioUri).toBe('file:///private.wav');
});

test('backup reports quota, size and rate limits distinctly without modifying revisions', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(507, {})).mockResolvedValueOnce(reply(413, {})).mockResolvedValueOnce(reply(429, {}));
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('quota');
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('too_large');
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('rate_limited');
  expect(revisions.size).toBe(0);
});

test('overwrite adopts the cloud revision from GET and PUTs it as base', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(200, { revision: 7 })).mockResolvedValueOnce(reply(200, { revision: 8 }));
  expect(await overwriteCloudProject(ctx, workspace, 'p1')).toEqual({ status: 'saved', revision: 8 });
  expect(request.mock.calls[0][1]).toBeUndefined();
  expect(request.mock.calls[1][1]!.method).toBe('PUT');
  expect(JSON.parse(request.mock.calls[1][1]!.body as string).revision).toBe(7);
  expect(revisions.get('server:account-a:p1')).toBe(8);
});

test('overwrite of a missing cloud project creates with revision 0 and accepts a revived revision', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(404, {})).mockResolvedValueOnce(reply(200, { revision: 5 }));
  expect(await overwriteCloudProject(ctx, workspace, 'p1')).toEqual({ status: 'saved', revision: 5 });
  expect(JSON.parse(request.mock.calls[1][1]!.body as string).revision).toBe(0);
  expect(revisions.get('server:account-a:p1')).toBe(5);
});

test('overwrite rejects a non-sequential revision when the base is known', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(200, { revision: 3 })).mockResolvedValueOnce(reply(200, { revision: 9 }));
  expect((await overwriteCloudProject(ctx, workspace, 'p1')).status).toBe('failed');
  expect(revisions.size).toBe(0);
});

test('overwrite reports conflict on PUT 409, unavailable on GET 503, and never stores a revision', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(200, { revision: 2 })).mockResolvedValueOnce(reply(409, {}));
  expect((await overwriteCloudProject(ctx, workspace, 'p1')).status).toBe('conflict');
  request.mockResolvedValueOnce(reply(503, {}));
  expect((await overwriteCloudProject(ctx, workspace, 'p1')).status).toBe('unavailable');
  expect(request).toHaveBeenCalledTimes(3);
  expect(revisions.size).toBe(0);
});

test('overwrite account change mid-flight stores nothing', async () => {
  const { ctx, request, revisions, workspace, setScope } = setup();
  request.mockImplementationOnce(async () => { setScope('server:account-b'); return reply(200, { revision: 2 }); });
  expect((await overwriteCloudProject(ctx, workspace, 'p1')).status).toBe('account_changed');
  setScope('server:account-a');
  request.mockResolvedValueOnce(reply(200, { revision: 2 }))
    .mockImplementationOnce(async () => { setScope('server:account-b'); return reply(200, { revision: 3 }); });
  expect((await overwriteCloudProject(ctx, workspace, 'p1')).status).toBe('account_changed');
  expect(revisions.size).toBe(0);
});

test('backup with revision 0 accepts a tombstone-revival revision', async () => {
  const { ctx, request, revisions, workspace } = setup();
  request.mockResolvedValueOnce(reply(200, { revision: 4 }));
  expect(await backupProject(ctx, workspace, 'p1')).toEqual({ status: 'saved', revision: 4 });
  expect(revisions.get('server:account-a:p1')).toBe(4);
  request.mockResolvedValueOnce(reply(200, { revision: 9 }));
  expect((await backupProject(ctx, workspace, 'p1')).status).toBe('failed');
});
