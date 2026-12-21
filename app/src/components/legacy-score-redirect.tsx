import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';

import { hasMigratedLegacySection, loadV13Workspace, saveV13Workspace } from '@/lib/v13/storage';
import { getState } from '@/state/store';
import { getV13State, hasInitialV13Projects, selectV13Project } from '@/state/v13-store';

export function LegacyScoreRedirect({ sectionId, projectId }: { sectionId?: string; projectId?: string }) {
  const [href, setHref] = useState<'/' | '/score'>();
  useEffect(() => {
    let cancelled = false;
    const redirect = async () => {
      const sectionIds = typeof sectionId === 'string' ? [sectionId]
        : typeof projectId === 'string' ? getState().projects[projectId]?.sectionIds ?? [] : [];
      if (sectionIds.length && hasInitialV13Projects()) await loadV13Workspace();
      if (cancelled) return;

      const { activeProjectId, projects } = getV13State();
      const target = sectionIds
        .filter(hasMigratedLegacySection)
        .map((id) => `proj_transcription_${id}`)
        .find((id) => projects.some((project) => project.id === id));
      if (target && target !== activeProjectId) {
        selectV13Project(target);
        // The tabs load the persisted active project when they mount.
        await saveV13Workspace().catch(() => undefined);
      }
      if (!cancelled) setHref(target ? '/score' : '/');
    };
    void redirect();
    return () => { cancelled = true; };
  }, [sectionId, projectId]);

  return href ? <Redirect href={href} /> : null;
}
