import { dropUntouchedSamples, samples, seedState } from '../src/state/mock';

const seeded = () => ({
  projects: JSON.parse(JSON.stringify(samples.projects)),
  sections: JSON.parse(JSON.stringify(samples.sections)),
  lastSectionId: 's2' as string | null,
});

test('a fresh install has no projects, sections or fake user', () => {
  const s = seedState();
  expect(s.projects).toEqual({});
  expect(s.sections).toEqual({});
  expect(s.user).toBeNull();
  expect(s.lastSectionId).toBeNull();
});

test('untouched seeded samples are removed', () => {
  const out = dropUntouchedSamples(seeded());
  expect(out.projects).toEqual({});
  expect(out.sections).toEqual({});
  expect(out.lastSectionId).toBeNull();
});

test('edited or user-owned work is kept, untouched samples still go', () => {
  const ws = seeded();
  ws.projects.p1.name = 'เพลงของฉัน';
  ws.projects.mine = { ...ws.projects.p2, id: 'mine', name: 'ของฉัน', sectionIds: [] };
  const out = dropUntouchedSamples(ws);
  expect(Object.keys(out.projects).sort()).toEqual(['mine', 'p1']);
  expect(Object.keys(out.sections).sort()).toEqual(['s1', 's2', 's3', 's4']);
  expect(out.lastSectionId).toBe('s2');
});

test('a sample with user audio or edited notes is kept', () => {
  const ws = seeded();
  ws.sections.s5.audioUri = 'file:///mine.m4a';
  ws.sections.sample_notes = undefined;
  delete ws.sections.sample_notes;
  ws.sections['sample-guitar'].notes[0].midi += 1;
  const out = dropUntouchedSamples(ws);
  expect(Object.keys(out.projects).sort()).toEqual(['p2', 'sample-guitar-project']);
});

test('a sample with changed practice settings or instrument is kept', () => {
  const ws = seeded();
  ws.sections.s5.practice.speed = 0.75;
  ws.projects.p1.instrument = 'guitar';
  const out = dropUntouchedSamples(ws);
  expect(Object.keys(out.projects).sort()).toEqual(['p1', 'p2']);
});
