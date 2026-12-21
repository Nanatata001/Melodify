import type { PitchContourEvent } from '@/lib/api';
import { compositionItemsToPitchEvents, pitchEventsToCompositionItems } from '@/lib/v13/backend-bridge';
import { compositionItemsToSheet, sheetToCompositionItems, syncProjectSheet } from '@/lib/v13/score-bridge';
import type { CompositionItem } from '@/types/v13';

type Unsure = Extract<CompositionItem, { type: 'note' }>['unsure'];

const event: PitchContourEvent = {
  start_ms: 0, end_ms: 500, midi_pitch: 64, confidence: 1, legato_marker: null,
};

test.each<[Partial<PitchContourEvent>, Unsure]>([
  [{ confidence: 0.59, legato_marker: 'h', legato_confidence: 0, tremolo: true, tremolo_confidence: 0 }, 'pitch'],
  [{ confidence: 0.6, legato_marker: 'h', legato_confidence: 0.59, tremolo: true, tremolo_confidence: 0 }, 'technique'],
  [{ legato_marker: 'h', legato_confidence: 0.6, tremolo: true, tremolo_confidence: 0.59 }, 'tremolo'],
  [{ confidence: 0.6, legato_marker: 'h', legato_confidence: 0.6, tremolo: true, tremolo_confidence: 0.6 }, undefined],
  [{ legato_marker: 'h', legato_confidence: null, tremolo: true, tremolo_confidence: null }, undefined],
  [{ legato_marker: 'h', tremolo: true }, undefined],
  [{ legato_confidence: 0, tremolo: false, tremolo_confidence: 0 }, undefined],
])('maps event %j to uncertainty %s and exposes it on the sheet', (patch, unsure) => {
  const items = pitchEventsToCompositionItems([{ ...event, ...patch }], 120);
  if (unsure) expect(items[0]).toHaveProperty('unsure', unsure);
  else expect(items[0]).not.toHaveProperty('unsure');

  const sheet = compositionItemsToSheet(items, { bpm: 120 });
  expect(sheet.notes[0].unsure).toBe(unsure != null);
  expect(sheet.notes[0].unsureReason).toBe(unsure);
  expect(sheetToCompositionItems(sheet)[0]).toEqual(expect.objectContaining(unsure ? { unsure } : { type: 'note' }));
  expect(compositionItemsToPitchEvents(items, 120)[0].confidence).toBe(unsure === 'pitch' ? 0.5 : 1);
});

test('refreshes a cached sheet when a note is confirmed', () => {
  const items = pitchEventsToCompositionItems([{ ...event, confidence: 0.5 }], 120);
  const project = { compositionItems: items, bpm: 120, instrument: 'phin' as const, musicalKey: 'phin_pentatonic' as const };
  const sheet = syncProjectSheet(project);
  const confirmed = pitchEventsToCompositionItems([event], 120);

  expect(syncProjectSheet({ ...project, compositionItems: confirmed }, sheet).notes[0].unsure).toBe(false);
});
