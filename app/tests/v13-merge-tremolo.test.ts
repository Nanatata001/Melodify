import { mergeTremoloRun } from '@/components/v13/score/editor-items';
import { createV13Project, getActiveV13Project, resetV13Store, undoV13, updateActiveV13Project } from '@/state/v13-store';
import type { CompositionItem } from '@/types/v13';

const note = (id: string, midi: number, startMs: number): CompositionItem =>
  ({ id, type: 'note', midi, dur: 0.25, tag: null, startMs, endMs: startMs + 120 });

test('merges the selected note with the same-pitch notes after it into one tremolo note', () => {
  const items = [note('a', 60, 0), note('b', 64, 125), note('c', 64, 250), note('d', 64, 375), note('e', 67, 500)];
  const out = mergeTremoloRun(items, 120, 1);
  expect(out.map((i) => i.id)).toEqual(['a', 'b', 'e']);
  expect(out[1]).toMatchObject({ midi: 64, tremolo: true, dur: 0.75, startMs: 125, endMs: 495 });
});

test('leaves the score alone when the next note has another pitch', () => {
  const items = [note('a', 60, 0), note('b', 64, 125)];
  expect(mergeTremoloRun(items, 120, 0)).toBe(items);
});

test('Undo restores the notes a tremolo merge replaced', () => {
  resetV13Store();
  const items = [note('a', 64, 0), note('b', 64, 125), note('c', 64, 250)];
  createV13Project({ id: 'p1', title: 'T', compositionItems: items, bpm: 120 });
  updateActiveV13Project((p) => ({ ...p, compositionItems: mergeTremoloRun(p.compositionItems, 120, 0) }));
  expect(getActiveV13Project()?.compositionItems).toHaveLength(1);
  undoV13();
  expect(getActiveV13Project()?.compositionItems.map((i) => i.id)).toEqual(['a', 'b', 'c']);
});
