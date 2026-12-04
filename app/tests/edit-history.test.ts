/// <reference types="jest" />
import { act, renderHook } from '@testing-library/react-native';

import { makeNote, useEditHistory } from '@/lib/edit';

describe('useEditHistory (undo / redo)', () => {
  test('applies changes, undoes back to previous state, and redoes forward', async () => {
    const initial = [makeNote(0, 69, 1)];
    const committed: number[] = [];
    const { result } = await renderHook(() =>
      useEditHistory(initial, (ns) => committed.push(ns.length)),
    );

    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.notes).toHaveLength(1);

    await act(() => {
      result.current.apply((ns) => [...ns, makeNote(1, 71, 1)], 'เพิ่มโน้ต');
    });
    expect(result.current.notes).toHaveLength(2);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    await act(() => {
      result.current.undo();
    });
    expect(result.current.notes).toHaveLength(1);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
    expect(result.current.lastLabel).toBe('เลิกทำแล้ว');

    await act(() => {
      result.current.redo();
    });
    expect(result.current.notes).toHaveLength(2);
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.lastLabel).toBe('ทำซ้ำแล้ว');
    expect(committed).toEqual([2, 1, 2]);
  });
});
