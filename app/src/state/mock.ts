/** Demo data so every screen has something real-looking before the API client is wired. */
import { getApiBase, isDemoMode } from '@/lib/api';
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
    // With a real server the user signs in first; demo mode starts signed in.
    user: isDemoMode() ? { name: 'กานต์', email: 'kan@msu.ac.th' } : null,
    ...makeSamples(),
    lastSectionId: 's2',
    jobs: [],
    draft: {
      projectId: null, source: 'file', audio: null, sel: [0, 0], sectionName: '',
      instrument: 'phin', lai: 'yai', tuning: 'yai', separation: 'auto', consent: false, storeAudio: false,
    },
    tips: true,
    hiddenTips: {},
    serverBase: getApiBase(),
    latencyMs: null,
    showVib: true,
  };
}
