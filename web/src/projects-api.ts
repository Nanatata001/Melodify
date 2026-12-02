/** Owner-scoped API for projects and immutable editor snapshots.
 *
 * `fetcher` is deliberately injected so the host app can supply its existing
 * authenticated fetch implementation. It receives an API path (for example
 * `/api/projects`) and RequestInit, just like `authorizedFetch` in api.ts.
 */

export interface ProjectSection {
  id: string;
  name: string;
  position: number;
  start_s: number;
  end_s: number;
  duration_s: number;
  speed: number;
  loop_start_s: number | null;
  loop_end_s: number | null;
  content: Record<string, unknown>;
  job_id: string | null;
  audio_available?: boolean;
  audio_expires?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  sections: ProjectSection[];
}

export interface CopiedProject extends Project {
  copied_audio_sections?: number;
  skipped_audio_sections?: number;
}

export interface SectionSnapshotInput {
  name: string;
  start_s: number;
  end_s: number;
  content: Record<string, unknown>;
  speed?: number;
  loop_start_s?: number | null;
  loop_end_s?: number | null;
  job_id?: string | null;
}

export type ProjectsFetch = (path: string, init?: RequestInit) => Promise<Response>;

export interface ProjectShare {
  id: string;
  token: string;
  expires_at: number;
}

/** Safe owner management metadata; never includes the bearer token. */
export interface ProjectShareMetadata {
  id: string;
  expires_at: number;
  created_at: string;
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `${response.status}`;
    try {
      const body = await response.json() as { detail?: unknown };
      if (typeof body.detail === "string") message = body.detail;
    } catch { /* empty or non-JSON response */ }
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export function createProjectsApi(fetcher: ProjectsFetch): {
  list(): Promise<Project[]>;
  get(projectId: string): Promise<Project>;
  create(name: string): Promise<Project>;
  rename(projectId: string, name: string): Promise<Project>;
  remove(projectId: string): Promise<void>;
  addSection(projectId: string, input: SectionSnapshotInput): Promise<ProjectSection>;
  updateSection(projectId: string, sectionId: string, input: SectionSnapshotInput): Promise<ProjectSection>;
  removeSection(projectId: string, sectionId: string): Promise<void>;
  reorderSections(projectId: string, sectionIds: string[]): Promise<ProjectSection[]>;
  createShare(projectId: string): Promise<ProjectShare>;
  listShares(projectId: string): Promise<ProjectShareMetadata[]>;
  revokeShare(shareId: string): Promise<void>;
} {
  const path = (projectId: string, suffix = "") => `/api/projects/${encodeURIComponent(projectId)}${suffix}`;
  return {
    list: () => fetcher("/api/projects").then(readJson<Project[]>),
    get: (id) => fetcher(path(id)).then(readJson<Project>),
    create: (name) => fetcher("/api/projects", jsonInit("POST", { name })).then(readJson<Project>),
    rename: (id, name) => fetcher(path(id), jsonInit("PUT", { name })).then(readJson<Project>),
    remove: (id) => fetcher(path(id), { method: "DELETE" }).then(readJson<void>),
    addSection: (id, input) => fetcher(path(id, "/sections"), jsonInit("POST", input)).then(readJson<ProjectSection>),
    updateSection: (id, sectionId, input) => fetcher(
      path(id, `/sections/${encodeURIComponent(sectionId)}`), jsonInit("PUT", input),
    ).then(readJson<ProjectSection>),
    removeSection: (id, sectionId) => fetcher(
      path(id, `/sections/${encodeURIComponent(sectionId)}`), { method: "DELETE" },
    ).then(readJson<void>),
    reorderSections: (id, sectionIds) => fetcher(
      path(id, "/sections/order"), jsonInit("PUT", { section_ids: sectionIds }),
    ).then(readJson<ProjectSection[]>),
    createShare: (id) => fetcher(path(id, "/shares"), jsonInit("POST", {})).then(readJson<ProjectShare>),
    listShares: (id) => fetcher(path(id, "/shares")).then(readJson<ProjectShareMetadata[]>),
    revokeShare: (shareId) => fetcher(`/api/shares/${encodeURIComponent(shareId)}`, { method: "DELETE" }).then(readJson<void>),
  };
}
