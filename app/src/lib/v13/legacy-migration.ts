import { hasMigratedLegacySection, loadV13Workspace, saveV13LegacyMigration } from '@/lib/v13/storage';
import { transcriptionProjectFields } from '@/lib/v13/transcription-import';
import { getState } from '@/state/store';
import { createV13Project, getV13State, hasInitialV13Projects, selectV13Project } from '@/state/v13-store';

let migration: Promise<void> | undefined;

export function migrateLegacyProjects(): Promise<void> {
  migration ??= migrate().finally(() => { migration = undefined; });
  return migration;
}

async function migrate(): Promise<void> {
  const { projects, sections } = getState();
  const candidates = Object.values(sections).filter((section) =>
    section.notes.length > 0 && !section.demo && projects[section.projectId],
  );
  if (!candidates.length) return;

  if (hasInitialV13Projects()) await loadV13Workspace({ strict: true });
  const { activeProjectId, projects: existing } = getV13State();
  const projectIds = new Set(existing.map(({ id }) => id));
  const migrated: string[] = [];
  for (const section of candidates) {
    if (hasMigratedLegacySection(section.id)) continue;
    const project = projects[section.projectId];
    const fields = transcriptionProjectFields(section, project.instrument, false);
    if (!projectIds.has(fields.id)) {
      createV13Project({ ...fields, title: `${project.name} · ${section.name}` });
      projectIds.add(fields.id);
    }
    migrated.push(section.id);
  }
  if (!migrated.length) return;
  if (activeProjectId && getV13State().activeProjectId !== activeProjectId) selectV13Project(activeProjectId);
  await saveV13LegacyMigration(migrated);
}
