/**
 * Sample data for the "try a sample" screens (explore) and for tests. It is NOT put into a fresh
 * install: seedState() starts empty. dropUntouchedSamples() removes what older installs were seeded with.
 */
import { getApiBase } from '@/lib/api';
import { parseBars } from '@/lib/music';
import type { AppState, Project, Section } from './store';

const BARS = [
  'ล, ด/ร(h) ม -',
  'ซ ม/ร ด ล,',
  'ด ร/ม(h) ซ ล',
  'ซ/ม ร? ด -',
  "ม ซ/ล(h?) ด' ล",
  'ซ ม/ซ ล(p) -',
  "ด'/ล ซ ฟ ม",
  'ร/ด ล,? ด -',
];

const rotated = (k: number) => {
  const r = (k * 2) % BARS.length;
  return [...BARS.slice(r), ...BARS.slice(0, r)];
};

function section(id: string, projectId: string, name: string, a: number, b: number, k: number,
  state: Section['state'], stored: boolean): Section {
  const notes = parseBars(rotated(k));
  return {
    id, projectId, name, a, b, state, stored, bpm: 72, bars: 8,
    notes, origNotes: notes.map((n) => ({ ...n })),
    practice: { speed: 1, loop: { on: false, a: 4, b: 12 } },
    audioUri: null, audioStart: 0, demo: true,
  };
}

function makeSamples() {
  const sections: Section[] = [
    section('s1', 'p1', 'อินโทร', 0, 24, 0, 'edit', true),
    section('s2', 'p1', 'ท่อนฮุก', 24, 52, 1, 'ok', true),
    section('s3', 'p1', 'โซโล่', 52, 80, 2, 'exp', false),
    section('s4', 'p1', 'ท่อนจบ', 80, 106, 3, 'none', false),
    section('s5', 'p2', 'ลายเต็ม', 0, 96, 1, 'ok', true),
  ];
  const guitarNotes = [
    { id: 9001, midi: 52, s: 4 }, { id: 9002, midi: 55, s: 4 },
    { id: 9003, midi: 69, s: 2 }, { id: 9004, midi: 71, s: 2 },
  ].map((n, beat) => ({ ...n, beat, dur: 1, tag: beat === 1 ? 'h' as const : beat === 3 ? 'p' as const : null, tagUnsure: false, unsure: false }));
  sections.push({
    id: 'sample-guitar', projectId: 'sample-guitar-project', name: 'ฝึกแท็บกีตาร์',
    a: 0, b: 4, state: 'ok', stored: false, bpm: 90, bars: 1,
    notes: guitarNotes, origNotes: guitarNotes.map((n) => ({ ...n })),
    practice: { speed: 1, loop: { on: false, a: 0, b: 4 } },
    audioUri: null, audioStart: 0, demo: true, tuningKey: 'guitar:standard',
  });
  const projects: Project[] = [
    { id: 'sample-guitar-project', name: 'กีตาร์ (ตัวอย่าง)', instrument: 'guitar', songLen: 4,
      sectionIds: ['sample-guitar'], updatedAt: 0,
      share: { vis: 'private', token: null, revokedTokens: [], publicId: null }, cover: ['#5b4cf0', '#34c9a5'] },
    {
      id: 'p1', name: 'ลำซิ่ง (เพลงตัวอย่าง)', instrument: 'phin', songLen: 134,
      sectionIds: ['s1', 's2', 's3', 's4'], updatedAt: Date.now() - 3600e3,
      share: { vis: 'private', token: null, revokedTokens: [], publicId: null }, cover: ['#5b4cf0', '#34c9a5'],
    },
    {
      id: 'p2', name: 'ลายเต้ยโขง', instrument: 'phin', songLen: 96,
      sectionIds: ['s5'], updatedAt: Date.now() - 2 * 86400e3,
      share: { vis: 'link', token: 'demo-link-1', revokedTokens: [], publicId: null }, cover: ['#3d6ff5', '#ffb4cb'],
    },
  ];
  return {
    projects: Object.fromEntries(projects.map((p) => [p.id, p])),
    sections: Object.fromEntries(sections.map((s) => [s.id, s])),
  };
}

export const samples = makeSamples();

export function seedState(): AppState {
  return {
    user: null,
    projects: {},
    sections: {},
    lastSectionId: null,
    draft: {
      projectId: null, source: 'file', audio: null, sel: [0, 0], sectionName: 'ท่อนที่ 1',
      instrument: 'phin', lai: 'yai', tuning: 'yai', separation: 'auto', consent: false, storeAudio: false,
    },
    tips: true,
    hiddenTips: {},
    serverBase: getApiBase(),
    latencyMs: null,
    showVib: true,
  };
}

type Workspace = { projects: Record<string, Project>; sections: Record<string, Section>; lastSectionId: string | null };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Note ids come from a running counter, so compare notes without them. */
const sameNotes = (a: Section['notes'], b: Section['notes']) => same(a.map(({ id: _id, ...n }) => n), b.map(({ id: _id, ...n }) => n));

/**
 * Older installs were seeded with sample projects. Remove the ones the user never touched (still the
 * seeded id, name, notes, share settings, demo flag and no audio). Anything edited is kept whole.
 */
export function dropUntouchedSamples<W extends Workspace>(ws: W): W {
  const fresh = makeSamples();
  const untouchedSection = (id: string) => {
    const sec = ws.sections[id];
    const seed = fresh.sections[id];
    if (!sec || !seed) return false;
    const { notes, origNotes, ...rest } = sec;
    const { notes: seedNotes, origNotes: seedOrigNotes, ...seedRest } = seed;
    return same(rest, seedRest) && sameNotes(notes, seedNotes) && sameNotes(origNotes, seedOrigNotes);
  };
  const dropProjects = new Set<string>();
  for (const project of Object.values(ws.projects)) {
    const seed = fresh.projects[project.id];
    if (!seed) continue;
    const { updatedAt: _updatedAt, ...rest } = project;
    const { updatedAt: _seedUpdatedAt, ...seedRest } = seed;
    if (!same(rest, seedRest)) continue;
    const ids = Object.values(ws.sections).filter((s) => s.projectId === project.id).map((s) => s.id);
    if (project.sectionIds.every(untouchedSection) && ids.every((id) => project.sectionIds.includes(id))) dropProjects.add(project.id);
  }
  if (dropProjects.size === 0) return ws;
  const projects = Object.fromEntries(Object.entries(ws.projects).filter(([id]) => !dropProjects.has(id)));
  const sections = Object.fromEntries(Object.entries(ws.sections).filter(([, s]) => !dropProjects.has(s.projectId)));
  const lastSectionId = ws.lastSectionId && sections[ws.lastSectionId] ? ws.lastSectionId : null;
  return { ...ws, projects, sections, lastSectionId };
}
