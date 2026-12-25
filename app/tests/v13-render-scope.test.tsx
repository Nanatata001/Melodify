import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import {
  createV13Project, createV13ScreenGate, getActiveV13Project, getV13State, patchV13Transport, redoV13, resetV13Store, undoV13,
  updateActiveV13Project, useV13Store, useV13StoreLive, V13ScreenGate,
} from '@/state/v13-store';
import type { CompositionItem, StudioProject } from '@/types/v13';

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

/** The rendered children of each row: a skipped row keeps the same reference. */
function rowProps(tree: ReactTestRenderer, prefix: string) {
  return tree.root.findAll((n) => typeof n.type === 'string' && String(n.props.nativeID ?? '').startsWith(prefix)).map((n) => n.props.children);
}

beforeEach(() => act(() => resetV13Store()));

describe('playback redraws only the row being played', () => {
  const tab = (sec: number) => (
    <TabEngraving sheet={sheet} items={items} openMidi={openMidi} displayMode="tab_only" currentTimeSec={sec} offsetMs={0} selectedNoteIndex={null} />
  );
  test('TAB: other rows keep their elements, a ringing note keeps its row live', () => {
    let tree!: ReactTestRenderer;
    act(() => { tree = create(tab(10)); });
    const before = rowProps(tree, 'score-tab-bar-');
    expect(before.length).toBeGreaterThan(1);
    act(() => tree.update(tab(10.1)));
    const after = rowProps(tree, 'score-tab-bar-');
    expect(after.map((row, i) => row !== before[i])).toEqual(before.map((_, i) => i === 1));
    // 8.5 s is on row 2, but note 0 on row 1 still sounds
    act(() => tree.update(tab(8.5)));
    const ringing = rowProps(tree, 'score-tab-bar-');
    act(() => tree.update(tab(8.6)));
    expect(rowProps(tree, 'score-tab-bar-').map((row, i) => row !== ringing[i]).slice(0, 2)).toEqual([true, true]);
    act(() => tree.unmount());
  });

  test('Thai table marks the playing cell', () => {
    let tree!: ReactTestRenderer;
    const table = (sec: number) => <Thai8RoomTable sheet={sheet} currentTimeSec={sec} offsetMs={0} selectedNoteIndex={null} />;
    act(() => { tree = create(table(-1)); });
    const idle = JSON.stringify(tree.toJSON());
    act(() => tree.update(table(10)));
    expect(JSON.stringify(tree.toJSON())).not.toBe(idle);
    act(() => tree.update(table(-1)));
    expect(JSON.stringify(tree.toJSON())).toBe(idle);
    act(() => tree.unmount());
  });
});

describe('store', () => {
  test('an edit keeps untouched parts, never writes to the old project, and undo/redo restore it', () => {
    act(() => { createV13Project({ compositionItems: items }); });
    const before = deepFreeze(getActiveV13Project()!) as StudioProject;
    act(() => updateActiveV13Project((p) => ({ ...p, title: 'x' })));
    const after = getActiveV13Project()!;
    expect(after.compositionItems).toBe(before.compositionItems);
    expect(after.layers).toBe(before.layers);
    expect(after.scoreRevision).toBe(before.scoreRevision);
    act(() => { undoV13(); });
    expect(getActiveV13Project()!.title).toBe(before.title);
    act(() => { redoV13(); });
    expect(getActiveV13Project()!.title).toBe('x');
  });

  test('a transport patch that changes nothing wakes nobody', () => {
    const { transport } = getV13State();
    patchV13Transport({ currentTimeSec: transport.currentTimeSec });
    expect(getV13State().transport).toBe(transport);
  });

  test('a hidden screen sleeps, catches up when shown, and live readers keep going', () => {
    const gate = createV13ScreenGate();
    const seen: number[] = [];
    const live: number[] = [];
    const Gated = () => { seen.push(useV13Store((s) => s.transport.currentTimeSec)); return null; };
    const Live = () => { live.push(useV13StoreLive((s) => s.transport.currentTimeSec)); return null; };
    let tree!: ReactTestRenderer;
    act(() => { tree = create(<V13ScreenGate.Provider value={gate}><Gated /><Live /></V13ScreenGate.Provider>); });
    act(() => gate.setActive(false));
    act(() => patchV13Transport({ currentTimeSec: 1 }));
    act(() => patchV13Transport({ currentTimeSec: 2 }));
    expect(seen).toEqual([0]);
    expect(live).toEqual([0, 1, 2]);
    act(() => gate.setActive(true));
    expect(seen).toEqual([0, 2]);
    act(() => tree.unmount());
  });
});
