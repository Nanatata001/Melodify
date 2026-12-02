import { addProject, addSection, getState, updateProject } from '@/state/store';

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
