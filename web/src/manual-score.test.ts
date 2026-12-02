import { describe, expect, it } from "vitest";
import { Editor } from "./editor";
import { beatToMs, createManualScore, manualNoteAtBeat, normalizeManualOptions } from "./manual-score";

describe("manual score composition", () => {
  it("starts with an empty score and usable grid defaults", () => {
    expect(createManualScore()).toEqual({ bpm: 120, beatsPerBar: 4, subdivision: 4, bars: 4, events: [] });
    expect(normalizeManualOptions({ bpm: 400, bars: 0 })).toMatchObject({ bpm: 300, bars: 1 });
  });

  it("maps beat and duration to a note without any audio-derived input", () => {
    expect(beatToMs(2, 120)).toBe(1000);
    expect(manualNoteAtBeat(1, 64, 0.5, { bpm: 120 })).toEqual({
      start_ms: 500,
      end_ms: 750,
      midi_pitch: 64,
      confidence: 1,
      legato_marker: null,
    });
  });

  it("lets Editor compose from zero and preserves undo/redo", () => {
    const editor = new Editor();
    editor.load([{ start_ms: 80, end_ms: 200, midi_pitch: 60, confidence: 0.3, legato_marker: null }]);
    editor.startManual();
    expect(editor.events).toEqual([]);
    expect(editor.raw).toEqual([]);
    editor.insertAtBeat(0, 60, 1, { bpm: 120 });
    editor.insertAtBeat(1, 64, 0.5, { bpm: 120 });
    expect(editor.events.map(({ start_ms, end_ms, midi_pitch }) => [start_ms, end_ms, midi_pitch])).toEqual([
      [0, 500, 60], [500, 750, 64],
    ]);
    expect(editor.dirty).toBe(true);
    editor.undo();
    expect(editor.events).toHaveLength(1);
    editor.redo();
    expect(editor.events).toHaveLength(2);
  });
});
