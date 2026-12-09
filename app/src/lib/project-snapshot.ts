import type { Note } from '@/lib/music';
import type { Project, Section } from '@/state/store';

/** Only the portable part of a project. Audio and published links are device/service specific. */
export type CloudSection = Omit<Section, 'stored' | 'audioUri' | 'audioKey' | 'serverJobId' | 'sha' | 'pinned'> & {
  pinned?: Omit<NonNullable<Section['pinned']>, 'fileName'>;
};
export type CloudProject = Omit<Project, 'share'>;
export type ProjectSnapshot = { project: CloudProject; sections: CloudSection[] };
export type ProjectWorkspace = { projects: Record<string, Project>; sections: Record<string, Section> };

function copyNote(n: Note): Note {
  return {
    id: n.id, midi: n.midi, beat: n.beat, dur: n.dur, tag: n.tag, tagUnsure: n.tagUnsure,
    unsure: n.unsure, s: n.s, startMs: n.startMs, endMs: n.endMs, vib: n.vib,
    guitarTechnique: n.guitarTechnique, vibUnsure: n.vibUnsure, tagBy: n.tagBy, scaleOk: n.scaleOk,
    tremolo: n.tremolo, tremoloUnsure: n.tremoloUnsure, tremoloBy: n.tremoloBy,
    tremoloRateHz: n.tremoloRateHz, legatoGroupId: n.legatoGroupId, legatoCluster: n.legatoCluster,
    accent: n.accent,
  };
}

/** Explicit allowlist: never serialize local file paths, audio keys, hashes, job IDs, or share tokens. */
export function snapshotProject(project: Project, allSections: Record<string, Section>): ProjectSnapshot {
  const seen = new Set<string>();
  const sections = project.sectionIds.map((id) => {
    const s = allSections[id];
    if (!s || s.projectId !== project.id || seen.has(id)) throw new Error('Invalid project section references');
    seen.add(id);
    return {
      id: s.id, projectId: s.projectId, name: s.name, a: s.a, b: s.b, state: s.state,
      bpm: s.bpm, beatTimesMs: s.beatTimesMs ? [...s.beatTimesMs] : undefined, bars: s.bars, notes: s.notes.map(copyNote), origNotes: s.origNotes.map(copyNote),
      practice: { speed: s.practice.speed, loop: { on: s.practice.loop.on, a: s.practice.loop.a, b: s.practice.loop.b } },
      audioStart: s.audioStart, demo: s.demo, composed: s.composed, doMidi: s.doMidi,
      tuningKey: s.tuningKey, capo: s.capo, scale: s.scale ? [...s.scale] : s.scale,
      pinned: s.pinned ? { capo: s.pinned.capo, lai: s.pinned.lai, tuning: s.pinned.tuning, separation: s.pinned.separation } : undefined,
    } satisfies CloudSection;
  });
  return { project: { id: project.id, name: project.name, instrument: project.instrument,
    songLen: project.songLen, sectionIds: [...project.sectionIds], updatedAt: project.updatedAt,
    cover: [...project.cover] }, sections };
}

type RemoteResult = { ok: true; snapshot: ProjectSnapshot } | { ok: false };
export type MergeResult = { workspace: ProjectWorkspace; status: 'imported' | 'unchanged' | 'conflict' | 'failed' };

function validNote(note: Note): boolean {
  return !!note && [note.id, note.midi, note.beat, note.dur, note.s].every(Number.isFinite) &&
    [note.startMs, note.endMs, note.tremoloRateHz, note.legatoGroupId].every((n) => n === undefined || Number.isFinite(n)) &&
    [note.tremolo, note.tremoloUnsure, note.legatoCluster, note.accent].every((b) => b === undefined || typeof b === 'boolean') &&
    (note.tremoloBy === undefined || note.tremoloBy === 'ai' || note.tremoloBy === 'user') &&
    (note.tag === null || note.tag === 'h' || note.tag === 'p' || note.tag === 's') &&
    typeof note.unsure === 'boolean' && typeof note.tagUnsure === 'boolean';
}

/**
 * Conservative import: remote errors, malformed data, ID clashes, and divergent
 * copies never change local state. Deletions are intentionally not inferred.
 */
export function mergeCloudProject(local: ProjectWorkspace, result: RemoteResult): MergeResult {
  if (!result.ok) return { workspace: local, status: 'failed' };
  try {
    const { project, sections } = result.snapshot;
    if (!project || !Array.isArray(project.sectionIds) || !Array.isArray(sections) ||
      typeof project.id !== 'string' || !project.id || typeof project.name !== 'string' ||
      !['phin', 'guitar'].includes(project.instrument) || !Array.isArray(project.cover) || project.cover.length !== 2 ||
      !project.cover.every((color) => typeof color === 'string') || !Number.isFinite(project.updatedAt) ||
      !Number.isFinite(project.songLen) || project.songLen < 0 ||
      project.sectionIds.length !== sections.length) throw new Error('Invalid snapshot');
    const unique = new Set<string>();
    const restored: Record<string, Section> = {};
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      if (!s || typeof s.id !== 'string' || !s.id || unique.has(s.id) || s.id !== project.sectionIds[i] ||
        s.projectId !== project.id || !Array.isArray(s.notes) || !Array.isArray(s.origNotes) || !s.practice?.loop ||
        ![s.a, s.b, s.bpm, s.bars, s.audioStart, s.practice.speed, s.practice.loop.a, s.practice.loop.b].every(Number.isFinite) ||
        s.a < 0 || s.b < s.a || !['ok', 'edit', 'exp', 'none'].includes(s.state) ||
        typeof s.practice.loop.on !== 'boolean' || !s.notes.every(validNote) || !s.origNotes.every(validNote) ||
        typeof s.name !== 'string' || (s.beatTimesMs !== undefined && (!Array.isArray(s.beatTimesMs) || s.beatTimesMs.length > 10000 || s.beatTimesMs.length < 2 || !s.beatTimesMs.every((t, i) => Number.isFinite(t) && (i === 0 || t > s.beatTimesMs![i - 1]))))) throw new Error('Invalid snapshot section');
      unique.add(s.id);
      restored[s.id] = { id: s.id, projectId: s.projectId, name: s.name, a: s.a, b: s.b, state: s.state,
        bpm: s.bpm, beatTimesMs: s.beatTimesMs ? [...s.beatTimesMs] : undefined, bars: s.bars, notes: s.notes.map(copyNote), origNotes: s.origNotes.map(copyNote),
        practice: { speed: s.practice.speed, loop: { on: s.practice.loop.on, a: s.practice.loop.a, b: s.practice.loop.b } },
        audioStart: s.audioStart, demo: s.demo, composed: s.composed, doMidi: s.doMidi, tuningKey: s.tuningKey,
        capo: s.capo, scale: s.scale ? [...s.scale] : s.scale, audioUri: null, audioKey: null, stored: false,
        pinned: s.pinned ? { capo: s.pinned.capo, lai: s.pinned.lai, tuning: s.pinned.tuning,
          separation: s.pinned.separation, fileName: null } : undefined };
    }
    const safeProject: Project = { id: project.id, name: project.name, instrument: project.instrument,
      songLen: project.songLen, sectionIds: [...project.sectionIds], updatedAt: project.updatedAt,
      cover: [...project.cover], share: { vis: 'private', token: null, revokedTokens: [], publicId: null } };
    const sanitized = snapshotProject(safeProject, restored);
    if (local.projects[project.id]) {
      const existing = snapshotProject(local.projects[project.id], local.sections);
      return { workspace: local, status: JSON.stringify(existing) === JSON.stringify(sanitized) ? 'unchanged' : 'conflict' };
    }
    if (Object.keys(restored).some((id) => local.sections[id])) return { workspace: local, status: 'conflict' };
    return { workspace: { projects: { ...local.projects, [project.id]: safeProject },
      sections: { ...local.sections, ...restored } }, status: 'imported' };
  } catch {
    return { workspace: local, status: 'failed' };
  }
}
