import { mergeCloudProject, snapshotProject, type ProjectSnapshot, type ProjectWorkspace } from './project-snapshot';

/** Request must attach the verified session and CSRF header; this module never receives an owner from the server caller. */
export type CloudRequest = (path: string, init?: RequestInit) => Promise<Response>;
export type RevisionStorage = {
  get(scope: string, projectId: string): Promise<number | null>;
  set(scope: string, projectId: string, revision: number): Promise<void>;
};
export type CloudContext = {
  /** Stable, verified account + server identifier; null means signed out. */
  currentScope(): string | null;
  /** Changes on every sign-in, sign-out or server switch, including a return to the same account. */
  sessionGeneration(): string | number;
  request: CloudRequest;
  revisions: RevisionStorage;
};

type FailureStatus = 'failed' | 'account_changed' | 'unavailable' | 'quota' | 'too_large' | 'rate_limited';
export type BackupResult = { status: 'saved'; revision: number } | { status: 'conflict' | FailureStatus };
type RestoreResult = { status: 'restored'; imported: number; unchanged: number; conflicts: number; revisionSaveFailed: boolean }
  | { status: FailureStatus };

function failure(status: number): FailureStatus {
  if (status === 507) return 'quota';
  if (status === 413) return 'too_large';
  if (status === 429) return 'rate_limited';
  if ([502, 503, 504].includes(status)) return 'unavailable';
  return 'failed';
}

function projectPath(id: string): string {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid project ID');
  return `/api/private-projects/${encodeURIComponent(id)}`;
}
function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

type Guard = () => boolean;

/** Shared PUT + validation. `base` 0 means create (a deleted tombstone may be revived at any revision). */
async function putSnapshot(ctx: CloudContext, scope: string, id: string, base: number, snapshot: ProjectSnapshot,
  changed: Guard): Promise<BackupResult> {
  const response = await ctx.request(projectPath(id), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: base, snapshot }),
  });
  if (changed()) return { status: 'account_changed' };
  if (response.status === 409) return { status: 'conflict' };
  if (!response.ok) return { status: failure(response.status) };
  const data: unknown = await response.json();
  if (changed()) return { status: 'account_changed' };
  const next = (data as { revision?: unknown })?.revision;
  if (!validRevision(next) || (base > 0 && next !== base + 1)) return { status: 'failed' };
  await ctx.revisions.set(scope, id, next);
  if (changed()) return { status: 'account_changed' };
  return { status: 'saved', revision: next };
}

/** Explicit backup only. A missing local revision always means create (0), never overwrite. */
export async function backupProject(ctx: CloudContext, workspace: ProjectWorkspace, id: string): Promise<BackupResult> {
  const scope = ctx.currentScope();
  if (!scope) return { status: 'failed' };
  const generation = ctx.sessionGeneration();
  const changed = () => ctx.currentScope() !== scope || ctx.sessionGeneration() !== generation;
  try {
    const project = workspace.projects[id];
    if (!project) return { status: 'failed' };
    const snapshot = snapshotProject(project, workspace.sections);
    const revision = await ctx.revisions.get(scope, id);
    if (changed()) return { status: 'account_changed' };
    if (revision !== null && !validRevision(revision)) return { status: 'failed' };
    return await putSnapshot(ctx, scope, id, revision ?? 0, snapshot, changed);
  } catch {
    return changed() ? { status: 'account_changed' } : { status: 'failed' };
  }
}

/**
 * Explicit, user-confirmed overwrite of the cloud copy with this device's copy. Adopts the cloud's current
 * revision as the base (0 when the project is absent); a concurrent change still yields a conflict.
 */
export async function overwriteCloudProject(ctx: CloudContext, workspace: ProjectWorkspace, id: string): Promise<BackupResult> {
  const scope = ctx.currentScope();
  if (!scope) return { status: 'failed' };
  const generation = ctx.sessionGeneration();
  const changed = () => ctx.currentScope() !== scope || ctx.sessionGeneration() !== generation;
  try {
    const project = workspace.projects[id];
    if (!project) return { status: 'failed' };
    const snapshot = snapshotProject(project, workspace.sections);
    const current = await ctx.request(projectPath(id));
    if (changed()) return { status: 'account_changed' };
    let base = 0;
    if (current.status === 200) {
      const data: unknown = await current.json();
      if (changed()) return { status: 'account_changed' };
      const revision = (data as { revision?: unknown })?.revision;
      if (!validRevision(revision)) return { status: 'failed' };
      base = revision;
    } else if (current.status !== 404) {
      return { status: failure(current.status) };
    }
    return await putSnapshot(ctx, scope, id, base, snapshot, changed);
  } catch {
    return changed() ? { status: 'account_changed' } : { status: 'failed' };
  }
}

/** Fetch every page and snapshot before changing local state; errors never imply deletion. */
export async function restoreProjects(ctx: CloudContext, getWorkspace: () => ProjectWorkspace,
  applyWorkspace: (next: ProjectWorkspace) => void): Promise<RestoreResult> {
  const scope = ctx.currentScope();
  if (!scope) return { status: 'failed' };
  const generation = ctx.sessionGeneration();
  const changed = () => ctx.currentScope() !== scope || ctx.sessionGeneration() !== generation;
  try {
    const summaries: { project_id: string; revision: number }[] = [];
    const cursors = new Set<string>();
    const ids = new Set<string>();
    let cursor = '';
    do {
      const response = await ctx.request(`/api/private-projects${cursor ? `?after=${encodeURIComponent(cursor)}` : ''}`);
      if (changed()) return { status: 'account_changed' };
      if (!response.ok) return { status: failure(response.status) };
      const data = await response.json() as { projects?: unknown; nextCursor?: unknown };
      if (changed()) return { status: 'account_changed' };
      if (!Array.isArray(data.projects) || !(data.nextCursor === null || typeof data.nextCursor === 'string')) return { status: 'failed' };
      for (const item of data.projects) {
        if (!item || typeof item.project_id !== 'string' || !validRevision(item.revision) || ids.has(item.project_id)) return { status: 'failed' };
        projectPath(item.project_id);
        ids.add(item.project_id);
        summaries.push(item);
        if (summaries.length > 5000) return { status: 'failed' };
      }
      cursor = data.nextCursor ?? '';
      if (cursor && (cursors.has(cursor) || !ids.has(cursor))) return { status: 'failed' };
      if (cursor) cursors.add(cursor);
    } while (cursor);

    const snapshots: { snapshot: ProjectSnapshot; revision: number; id: string }[] = [];
    for (const item of summaries) {
      const response = await ctx.request(projectPath(item.project_id));
      if (changed()) return { status: 'account_changed' };
      if (!response.ok) return { status: failure(response.status) };
      const data = await response.json() as { snapshot?: ProjectSnapshot; revision?: unknown };
      if (changed()) return { status: 'account_changed' };
      if (!data.snapshot || data.snapshot.project?.id !== item.project_id || !validRevision(data.revision)) return { status: 'failed' };
      snapshots.push({ snapshot: data.snapshot, revision: data.revision, id: item.project_id });
    }
    let workspace = getWorkspace();
    let imported = 0, unchanged = 0, conflicts = 0;
    const accepted: { id: string; revision: number }[] = [];
    for (const entry of snapshots) {
      const merged = mergeCloudProject(workspace, { ok: true, snapshot: entry.snapshot });
      if (merged.status === 'failed') return { status: 'failed' };
      if (merged.status === 'conflict') { conflicts++; continue; }
      if (merged.status === 'imported') imported++; else unchanged++;
      workspace = merged.workspace;
      accepted.push({ id: entry.id, revision: entry.revision });
    }
    if (changed()) return { status: 'account_changed' };
    if (imported) applyWorkspace(workspace);
    let revisionSaveFailed = false;
    for (const entry of accepted) {
      if (changed()) return { status: 'account_changed' };
      try { await ctx.revisions.set(scope, entry.id, entry.revision); } catch { revisionSaveFailed = true; }
    }
    if (changed()) return { status: 'account_changed' };
    return { status: 'restored', imported, unchanged, conflicts, revisionSaveFailed };
  } catch {
    return changed() ? { status: 'account_changed' } : { status: 'failed' };
  }
}
