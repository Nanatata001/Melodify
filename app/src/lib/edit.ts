/**
 * Edit history for a section's notes. CONTRACT shared by the score screen and the note editor:
 * keep these exported names and signatures stable.
 */
import { useCallback, useState } from 'react';

import { defString, nextNoteId, type Note } from './music';
import { normalizeLegato } from './note-edit';

export type EditHistory = {
  notes: Note[];
  /** apply a change; `label` is announced to screen readers, e.g. "เปลี่ยนเป็น ซ" */
  apply: (fn: (notes: Note[]) => Note[], label: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** last applied/undone label, for a live region */
  lastLabel: string;
  /** replace everything without history (e.g. when switching sections) */
  reset: (notes: Note[]) => void;
};

type H = { past: Note[][]; now: Note[]; future: Note[][]; label: string };

export function useEditHistory(initial: Note[], onCommit?: (notes: Note[]) => void): EditHistory {
  const [h, setH] = useState<H>({ past: [], now: initial, future: [], label: '' });

  const apply = useCallback((fn: (n: Note[]) => Note[], label: string) => {
    setH((cur) => {
      // every edit (tag, string, move, delete…) goes through normalizeLegato so broken chains are repaired
      const next = normalizeLegato(fn(cur.now.map((n) => ({ ...n }))).sort(
        (x, y) => x.beat - y.beat || (x.startMs ?? 0) - (y.startMs ?? 0),
      ));
      onCommit?.(next);
      return { past: [...cur.past, cur.now], now: next, future: [], label };
    });
  }, [onCommit]);

  const undo = useCallback(() => {
    setH((cur) => {
      if (!cur.past.length) return cur;
      const prev = cur.past[cur.past.length - 1];
      onCommit?.(prev);
      return { past: cur.past.slice(0, -1), now: prev, future: [cur.now, ...cur.future], label: 'เลิกทำแล้ว' };
    });
  }, [onCommit]);

  const redo = useCallback(() => {
    setH((cur) => {
      if (!cur.future.length) return cur;
      const [nxt, ...rest] = cur.future;
      onCommit?.(nxt);
      return { past: [...cur.past, cur.now], now: nxt, future: rest, label: 'ทำซ้ำแล้ว' };
    });
  }, [onCommit]);

  const reset = useCallback((n: Note[]) => setH({ past: [], now: n, future: [], label: '' }), []);

  return { notes: h.now, apply, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0, lastLabel: h.label, reset };
}

/**
 * New note at `beat` (defaults: 1 beat long, string chosen from pitch). With `startMs` (the playhead
 * time, SYNC-HP-PLAN) the note also gets real times; `msPerBeat` sets its real length.
 */
export function makeNote(beat: number, midi: number, dur = 1, timing?: { startMs: number; msPerBeat: number }): Note {
  const n: Note = { id: nextNoteId(), midi, beat, dur, tag: null, tagUnsure: false, unsure: false, s: defString(midi) };
  if (timing) {
    n.startMs = Math.max(0, timing.startMs);
    n.endMs = n.startMs + dur * timing.msPerBeat;
  }
  return n;
}
