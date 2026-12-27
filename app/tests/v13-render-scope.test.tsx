import { act, render } from '@testing-library/react-native';
import { Profiler } from 'react';

import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { compositionItemsToSheet, formatThaiOctave, resolveTuning } from '@/lib/v13/score-bridge';
import {
  createV13Project, createV13ScreenGate, getActiveV13Project, getV13State, patchV13Transport, redoV13, resetV13Store, undoV13,
  updateActiveV13Project, useV13Store, useV13StoreLive, V13ScreenGate,
} from '@/state/v13-store';
import type { CompositionItem, StudioProject } from '@/types/v13';

// Called once per note each time a TAB row is drawn, so its count says how much was redrawn.
jest.mock('@/lib/v13/score-bridge', () => {
  const actual = jest.requireActual('@/lib/v13/score-bridge');
  return { ...actual, formatThaiOctave: jest.fn(actual.formatThaiOctave) };
});
const drawn = formatThaiOctave as jest.Mock;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const items: CompositionItem[] = Array.from({ length: 64 }, (_, i) => ({
  id: `n${i}`, type: 'note', midi: 64, dur: 0.5, stringIdx: 0, fret: 0, startMs: i * 250,
  // the first note rings on into the second row
  endMs: i === 0 ? 9000 : i * 250 + 240,
}));
const sheet = compositionItemsToSheet(items, { bpm: 120, instrument: 'phin', tuning: 'yai', strings: 3 });
const openMidi = Object.values(resolveTuning('phin', 'yai').open);

beforeEach(async () => { await act(async () => resetV13Store()); });

describe('playback redraws only what changed', () => {
  test('TAB: a tick moves the playhead alone; a row (24 of the 64 notes) redraws when a note of it starts or ends', async () => {
    patchV13Transport({ playing: true, currentTimeSec: 10 });
    const view = await render(
      <TabEngraving sheet={sheet} items={items} openMidi={openMidi} displayMode="tab_only" selectedNoteIndex={null} />,
    );
    const notesDrawn = async (sec: number) => {
      drawn.mockClear();
      await act(async () => patchV13Transport({ currentTimeSec: sec }));
      return drawn.mock.calls.length;
    };
    const before = JSON.stringify(view.toJSON());
    expect(await notesDrawn(10.1)).toBe(0); // same note
    expect(JSON.stringify(view.toJSON())).not.toBe(before); // yet the playhead moved
    expect(await notesDrawn(10.3)).toBe(24); // next note, row 2 only
    expect(await notesDrawn(8.5)).toBe(48); // note 0, on row 1, sounds until 9 s
    expect(await notesDrawn(8.6)).toBe(0);
    expect(await notesDrawn(9.5)).toBe(48); // clears row 1's highlight
  });

  test('Thai table marks the playing cell, skips ticks inside one note, and clears it again', async () => {
    const redrawn = jest.fn();
    const view = await render(<Profiler id="thai" onRender={redrawn}><Thai8RoomTable sheet={sheet} selectedNoteIndex={null} /></Profiler>);
    const idle = JSON.stringify(view.toJSON());
    await act(async () => patchV13Transport({ playing: true, currentTimeSec: 10 }));
    expect(JSON.stringify(view.toJSON())).not.toBe(idle);
    redrawn.mockClear();
    await act(async () => patchV13Transport({ currentTimeSec: 10.1 }));
    expect(redrawn).not.toHaveBeenCalled();
    await act(async () => patchV13Transport({ playing: false }));
    expect(JSON.stringify(view.toJSON())).toBe(idle);
  });
});

describe('store', () => {
  test('an edit keeps untouched parts, never writes to the old project, and undo/redo restore it', () => {
    createV13Project({ compositionItems: items });
    const before = deepFreeze(getActiveV13Project()!) as StudioProject;
    updateActiveV13Project((p) => ({ ...p, phraseCuts: ['x'] }));
    const after = getActiveV13Project()!;
    expect(after.compositionItems).toBe(before.compositionItems);
    expect(after.layers).toBe(before.layers);
    expect(after.scoreRevision).toBe(before.scoreRevision);
    undoV13();
    expect(getActiveV13Project()!.phraseCuts).toBe(before.phraseCuts);
    redoV13();
    expect(getActiveV13Project()!.phraseCuts).toEqual(['x']);
  });

  test('a transport patch that changes nothing wakes nobody', () => {
    const { transport } = getV13State();
    patchV13Transport({ currentTimeSec: transport.currentTimeSec });
    expect(getV13State().transport).toBe(transport);
  });

  test('a hidden screen sleeps, catches up when shown, and live readers keep going', async () => {
    const gate = createV13ScreenGate();
    const seen: number[] = [];
    const live: number[] = [];
    const Gated = () => { seen.push(useV13Store((s) => s.transport.currentTimeSec)); return null; };
    const Live = () => { live.push(useV13StoreLive((s) => s.transport.currentTimeSec)); return null; };
    await render(<V13ScreenGate.Provider value={gate}><Gated /><Live /></V13ScreenGate.Provider>);
    await act(async () => gate.setActive(false));
    await act(async () => patchV13Transport({ currentTimeSec: 1 }));
    await act(async () => patchV13Transport({ currentTimeSec: 2 }));
    expect(seen).toEqual([0]);
    expect(live).toEqual([0, 1, 2]);
    await act(async () => gate.setActive(true));
    expect(seen).toEqual([0, 2]);
  });
});
