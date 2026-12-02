import type { CommunityProject } from '@/lib/api';
import type { Project, Section } from './store';

type Cached = { project: Project; sections: Record<string, Section> };
const cache = new Map<string, Cached>();

/** Convert a public score snapshot into a read-only workspace without saving it as the user's work. */
export function cacheCommunityProject(remote: CommunityProject): Cached {
  const projectId = `community_${remote.id}`;
  const mappedSections = remote.snapshot.sections.map((source) => {
    const id = `${projectId}_${source.id}`;
    const notes = source.notes.map((note) => ({ ...note }));
    const section: Section = {
      id, projectId, name: source.name, a: 0,
      b: source.bars * 4 * 60 / source.bpm,
      state: source.state, stored: false, bpm: source.bpm, bars: source.bars,
      notes, origNotes: notes.map((note) => ({ ...note })),
      practice: { speed: 1, loop: { on: false, a: 0, b: Math.min(4, source.bars * 4) } },
      audioUri: null, audioStart: 0, demo: true,
    };
    return section;
  });
  const project: Project = {
    id: projectId, name: remote.title, instrument: remote.instrument,
    songLen: mappedSections.reduce((sum, section) => sum + section.b, 0),
    sectionIds: mappedSections.map((section) => section.id), updatedAt: remote.updated_at,
    share: { vis: 'public', token: null, revokedTokens: [], publicId: remote.id },
    cover: ['#5b4cf0', '#34c9a5'],
  };
  const sections = Object.fromEntries(mappedSections.map((section) => [section.id, section]));
  const value = { project, sections };
  cache.set(remote.id, value);
  return value;
}

export function getCachedCommunityProject(publicId: string): Cached | undefined {
  return cache.get(publicId);
}
