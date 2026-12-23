import type { PitchContourEvent } from '@/lib/api';
import type { CompositionItem, StudioProject } from '@/types/v13';

export type NoteItem = Extract<CompositionItem, { type: 'note' }>;
type TimedItem = Exclude<CompositionItem, { type: 'chord' }>;
type EditOperation = { op: string; index: number; detail?: string };
export type ProjectWithCorrectionHistory = StudioProject & {
  rawEvents?: PitchContourEvent[];
  editOps?: EditOperation[];
};

export function recordScoreEdit(
  project: ProjectWithCorrectionHistory,
  compositionItems: CompositionItem[],
  operation: EditOperation,
): ProjectWithCorrectionHistory {
  return {
    ...project,
    compositionItems,
    editOps: [...(project.editOps ?? []), operation],
  };
}

export function deleteScoreItem(project: ProjectWithCorrectionHistory, id: string) {
  const index = project.compositionItems.findIndex((item) => item.id === id);
  if (index < 0) return project;
  const items = [...project.compositionItems];
  items.splice(index, 1);
  return recordScoreEdit(project, items, { op: 'delete', index });
}

/** Resolve missing timings using the score bridge's beat cursor. */
export function timeEditorItems(items: readonly CompositionItem[], bpm: number | null) {
  const beatMs = 60000 / (bpm && bpm > 0 ? bpm : 108);
  let cursor = 0;
  return items.flatMap((item, index) => {
    if (item.type === 'chord') return [];
    const duration = Math.max(0.05, Number.isFinite(item.dur) ? item.dur : 1) * beatMs;
    const startMs = item.startMs != null && Number.isFinite(item.startMs)
      ? Math.max(0, item.startMs)
      : cursor;
    const endMs = item.endMs != null && Number.isFinite(item.endMs)
      ? Math.max(startMs + 1, item.endMs)
      : startMs + duration;
    cursor = Math.max(cursor + duration, endMs);
    return [{ item: { ...item, startMs, endMs } as TimedItem & { startMs: number; endMs: number }, index, duration }];
  });
}

export function insertNoteAfter(items: CompositionItem[], bpm: number, selectedIndex: number, id: string) {
  const timeline = timeEditorItems(items, bpm);
  const selected = timeline.find(({ index }) => index === selectedIndex);
  if (!selected || selected.item.type !== 'note') return items;
  const { item, duration } = selected;
  const inserted: NoteItem = {
    id,
    type: 'note',
    midi: item.midi,
    dur: item.dur,
    stringIdx: item.stringIdx,
    fret: item.fret,
    fingerLocked: item.fingerLocked,
    userEdited: true,
    tag: null,
    startMs: item.endMs,
    endMs: item.endMs + duration,
  };
  const followsSelected = (entry: (typeof timeline)[number]) =>
    entry.item.startMs > item.startMs || (entry.item.startMs === item.startMs && entry.index > selectedIndex);
  const earliestFollowing = timeline.reduce((earliest, entry) =>
    followsSelected(entry) ? Math.min(earliest, entry.item.startMs) : earliest, Infinity);
  // Clear an existing overlap at the insertion point without closing gaps between later notes.
  const shift = duration + Math.max(0, item.endMs - earliestFollowing);
  const next = [...items];
  for (const entry of timeline) {
    const offset = followsSelected(entry) ? shift : 0;
    next[entry.index] = {
      ...entry.item,
      ...(entry.item.type === 'note' && offset ? { userEdited: true } : {}),
      startMs: entry.item.startMs + offset,
      endMs: entry.item.endMs + offset,
    };
  }
  next.splice(selectedIndex + 1, 0, inserted);
  return next;
}

/** Merge the selected note and the same-pitch notes right after it into one tremolo (กรอปิ๊ก) note. */
export function mergeTremoloRun(items: CompositionItem[], bpm: number, selectedIndex: number) {
  const timeline = timeEditorItems(items, bpm);
  const at = timeline.findIndex(({ index }) => index === selectedIndex);
  const first = timeline[at];
  if (!first || first.item.type !== 'note') return items;
  const midi = first.item.midi;
  let last = at;
  while (timeline[last + 1]?.item.type === 'note' && (timeline[last + 1].item as NoteItem).midi === midi) last++;
  if (last === at) return items;
  const run = timeline.slice(at, last + 1);
  const merged: NoteItem = {
    ...(items[first.index] as NoteItem),
    tremolo: true,
    userEdited: true,
    dur: run.reduce((sum, { item }) => sum + (Number.isFinite(item.dur) ? item.dur : 1), 0),
    startMs: first.item.startMs,
    endMs: run[run.length - 1].item.endMs,
  };
  const drop = new Set(run.slice(1).map(({ index }) => index));
  return items.flatMap((item, index) => (index === first.index ? [merged] : drop.has(index) ? [] : [item]));
}
