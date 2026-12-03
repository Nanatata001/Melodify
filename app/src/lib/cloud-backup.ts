import { cloudStorageRequest, getApiBase, getSessionGeneration, hasToken } from './api';
import { cloudRevisions } from './cloud-revisions';
import { reserveNoteIds } from './music';
import { backupProject, overwriteCloudProject, restoreProjects, type CloudContext } from './project-cloud-service';
import { snapshotProject } from './project-snapshot';
import { getState, setState } from '@/state/store';

/** Set only on an environment with the validated D1 worker and stable sessions. */
export const CLOUD_BACKUP_ENABLED = process.env.EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP === 'true';

async function context(): Promise<CloudContext> {
  if (!CLOUD_BACKUP_ENABLED || !getState().user || !hasToken()) throw new Error('กรุณาเข้าสู่ระบบก่อนใช้การสำรอง');
  const server = getApiBase();
  const generation = getSessionGeneration();
  const response = await cloudStorageRequest('/api/auth/storage-identity');
  if (!response.ok) throw new Error('ตรวจสอบบัญชีไม่สำเร็จ');
  const identity: unknown = await response.json();
  if (generation !== getSessionGeneration() || server !== getApiBase() || !getState().user || !hasToken()) {
    throw new Error('บัญชีเปลี่ยนไป กรุณาลองใหม่');
  }
  if (!identity || typeof identity !== 'object' || !('owner' in identity) || typeof identity.owner !== 'string' ||
    !identity.owner || identity.owner.length > 256 || !('kind' in identity) || !['cookie', 'native'].includes(String(identity.kind))) {
    throw new Error('ตรวจสอบบัญชีไม่สำเร็จ');
  }
  // This identity is used only as a local revision namespace, never submitted as an owner.
  const scope = JSON.stringify([server, identity.owner]);
  return {
    currentScope: () => getState().user && hasToken() && getApiBase() === server && getSessionGeneration() === generation ? scope : null,
    sessionGeneration: getSessionGeneration,
    request: cloudStorageRequest,
    revisions: cloudRevisions,
  };
}

async function saveCurrentProject(id: string, save: typeof backupProject) {
  const ctx = await context();
  const { projects, sections } = getState();
  const project = projects[id];
  if (!project) return { status: 'failed' } as const;
  const sent = JSON.stringify(snapshotProject(project, sections));
  const result = await save(ctx, { projects, sections }, id);
  if (result.status !== 'saved') return result;
  try {
    const current = getState();
    if (!current.projects[id] || JSON.stringify(snapshotProject(current.projects[id], current.sections)) !== sent) {
      return { status: 'saved_older', revision: result.revision } as const;
    }
    return result;
  } catch {
    return { status: 'saved_older', revision: result.revision } as const;
  }
}

export const backupCurrentProject = (id: string) => saveCurrentProject(id, backupProject);

/** Only call after explicit user confirmation: replaces the cloud copy with this device's copy. */
export const overwriteCurrentProject = (id: string) => saveCurrentProject(id, overwriteCloudProject);

export async function restoreCloudProjects() {
  const ctx = await context();
  return restoreProjects(ctx, () => {
    const { projects, sections } = getState();
    return { projects, sections };
  }, (workspace) => {
    reserveNoteIds(Object.values(workspace.sections).flatMap((section) => [...section.notes, ...section.origNotes]));
    setState({ projects: workspace.projects, sections: workspace.sections });
  });
}
