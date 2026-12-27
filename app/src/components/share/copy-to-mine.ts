import { isStudioProject } from '@/components/v13/publish/project-files';
import type { V13SharedScore } from '@/lib/v13/backend-bridge';
import { resolveTuning } from '@/lib/v13/score-bridge';
import { loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
import { addProject, addSection, getState, updateProject } from '@/state/store';
import { createStarterProject, createV13Project, getV13State, hasInitialV13Projects, patchV13Ui, selectV13Project } from '@/state/v13-store';

/**
 * Make a shared score the active song and set the score page to practise it.
 * The same link opens the same copy again; a score its owner has changed since opens as a new one.
 * False when the score is damaged; rejects when this device could not save it.
 */
export async function openSharedScore(token: string, score: V13SharedScore): Promise<boolean> {
  if (hasInitialV13Projects()) await loadV13Workspace();
  const stamp = [...JSON.stringify(score)].reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0, 0);
  const id = `shared_${token.slice(0, 16)}_${stamp.toString(36)}`;
  if (getV13State().projects.some((project) => project.id === id)) selectV13Project(id);
  else {
    const copy = { ...score, id, lai: resolveTuning(score.instrument, score.tuning).id === 'Gm' ? 'noi' : 'yai' };
    // Someone else wrote it: one bad value saved here would break the app at every launch.
    if (!isStudioProject({ ...createStarterProject(), ...copy })) return false;
    createV13Project(copy);
  }
  patchV13Ui({ scoreMode: 'practice' });
  await saveV13Workspace(); // the tabs load the saved songs again when they open
  return true;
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
