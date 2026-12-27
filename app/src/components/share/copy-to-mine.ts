import type { V13SharedScore } from '@/lib/v13/backend-bridge';
import { loadV13Workspace } from '@/lib/v13/storage';
import { addProject, addSection, getState, updateProject } from '@/state/store';
import { createV13Project, getV13State, hasInitialV13Projects, selectV13Project } from '@/state/v13-store';

/**
 * Make a shared score the active project, so the score page can play, slow down and loop it.
 * The same link opens the same copy again; a score its owner has changed since opens as a new one.
 */
export async function openSharedScore(token: string, score: V13SharedScore): Promise<void> {
  if (hasInitialV13Projects()) await loadV13Workspace();
  const stamp = [...JSON.stringify(score)].reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0, 0);
  const id = `shared_${token.slice(0, 16)}_${stamp.toString(36)}`;
  if (getV13State().projects.some((project) => project.id === id)) selectV13Project(id);
  else createV13Project({ ...score, id });
}

/** Mock: copy a shared project and its sections into the signed-in user's own projects. */
export function copyProjectToMine(projectId: string): string | null {
  const s = getState();
  const src = s.projects[projectId];
  if (!src) return null;
  const copy = addProject(`${src.name} (สำเนา)`, src.instrument);
  updateProject(copy.id, { songLen: src.songLen, cover: src.cover });
  for (const id of src.sectionIds) {
    const sec = s.sections[id];
    if (!sec) continue;
    addSection(copy.id, {
      name: sec.name, a: sec.a, b: sec.b, state: sec.state, stored: sec.stored, bpm: sec.bpm, bars: sec.bars,
      notes: sec.notes.map((n) => ({ ...n })), origNotes: sec.origNotes.map((n) => ({ ...n })),
      practice: { ...sec.practice, loop: { ...sec.practice.loop } }, audioUri: sec.audioUri, audioStart: sec.audioStart,
      composed: sec.composed,
    });
  }
  return copy.id;
}
