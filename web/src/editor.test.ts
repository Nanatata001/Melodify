import { describe, expect, it } from "vitest";
import { Editor } from "./editor";
import type { PitchContourEvent } from "./events";
import { mapSheet } from "./notemapper/mapper";
import { noteNameToMidi } from "./notemapper/pitch";
import { positionMidi } from "./notemapper/positions";
import { PROFILES } from "./notemapper/profile";
import { isLegatoUnsure } from "./sheetview";

const ev = (start: number, midi: number): PitchContourEvent => ({ start_ms: start, end_ms: start + 200, midi_pitch: midi, confidence: 0.5, legato_marker: null });

function fresh() {
  const e = new Editor();
  e.load([ev(0, 60), ev(300, 62), ev(600, 64)]);
  return e;
}

describe("Editor", () => {
  it("changes pitch, deletes, inserts in time order, and logs ops", () => {
    const e = fresh();
    e.select(1);
    e.shiftPitch(1);
    expect(e.events[1].midi_pitch).toBe(63);
    e.remove();
    expect(e.events.map((x) => x.midi_pitch)).toEqual([60, 64]);
    e.insert(450, 67);
    expect(e.events.map((x) => x.midi_pitch)).toEqual([60, 67, 64]);
    expect(e.selected).toBe(1);
    expect(e.ops.map((o) => o.op)).toEqual(["pitch", "delete", "insert"]);
    expect(e.raw.map((x) => x.midi_pitch)).toEqual([60, 62, 64]); // raw never changes
  });

  it("undoes and redoes, keeping the op log in step", () => {
    const e = fresh();
    e.select(0);
    e.toggleTag("h");
    e.shiftPitch(-12);
    e.undo();
    expect(e.events[0].midi_pitch).toBe(60);
    expect(e.events[0].legato_marker).toBe("h");
    expect(e.ops).toHaveLength(1);
    e.redo();
    expect(e.events[0].midi_pitch).toBe(48);
    expect(e.ops).toHaveLength(2);
    e.undo();
    e.undo();
    expect(e.events[0].legato_marker).toBeNull();
    // The reverted notes differ from what was saved, so the editor must report unsaved work.
    expect(e.dirty).toBe(true);
    e.markSaved();
    expect(e.dirty).toBe(false);
  });

  it("nudges time, forces strings, and resets after save", () => {
    const e = fresh();
    e.select(0);
    e.nudge(400); // moves past the 300 ms note
    expect(e.events.map((x) => x.start_ms)).toEqual([300, 400, 600]);
    expect(e.selected).toBe(1);
    e.setString(2);
    expect(e.events[1].string_hint).toBe(2);
    expect(e.secondsSpent()).not.toBeNull();
    e.markSaved();
    expect(e.dirty).toBe(false);
    expect(e.secondsSpent()).toBeNull();
  });

  it("does nothing without a selection", () => {
    const e = fresh();
    e.shiftPitch(1);
    e.remove();
    e.setPitch(70);
    e.setPosition(1, 67);
    e.setTag("h");
    expect(e.ops).toHaveLength(0);
  });

  it("sets a fret: pitch from the tuning and the string in one undo step", () => {
    const e = fresh();
    e.select(0);
    // phin lai yai: string 1 = E4; fret 3 plays G4
    const midi = positionMidi(PROFILES.phin, "yai", 1, 3);
    expect(midi).toBe(noteNameToMidi("G4"));
    e.setPosition(1, midi);
    expect(e.events[0]).toMatchObject({ midi_pitch: 67, string_hint: 1, confidence: 1 });
    expect(e.ops.map((o) => o.op)).toEqual(["position"]);
    e.undo();
    expect(e.events[0]).toMatchObject({ midi_pitch: 60 });
    expect(e.events[0].string_hint ?? null).toBeNull();
    expect(e.ops).toHaveLength(0);
  });

  it("sets an absolute pitch keeping a forced string, and sets/clears tags", () => {
    const e = fresh();
    e.select(2);
    e.setString(2);
    e.setPitch(66);
    expect(e.events[2]).toMatchObject({ midi_pitch: 66, string_hint: 2, confidence: 1 });
    e.setPitch(66); // no-op, not logged
    e.setTag("~");
    e.setTag("~"); // no-op
    expect(e.events[2].legato_marker).toBe("~");
    e.setTag(null);
    expect(e.events[2].legato_marker).toBeNull();
    expect(e.ops.map((o) => o.op)).toEqual(["string", "pitch", "tag", "tag"]);
  });

  it("confirms uncertain AI legato tags via setTag, confirmTag, and toggleTag", () => {
    const aiHammer: PitchContourEvent = {
      start_ms: 0,
      end_ms: 200,
      midi_pitch: 62,
      confidence: 0.9,
      legato_marker: "h",
      legato_confidence: 0.3,
      legato_source: "ai",
    };
    const aiPull: PitchContourEvent = {
      start_ms: 300,
      end_ms: 500,
      midi_pitch: 60,
      confidence: 0.9,
      legato_marker: "p",
      legato_confidence: 0.25,
      legato_source: "ai",
    };
    const e = new Editor();
    e.load([aiHammer, aiPull]);

    const mappedBefore = mapSheet(e.events, { profile: PROFILES.phin, lai: "yai" });
    expect(isLegatoUnsure(mappedBefore.notes[0])).toBe(true);

    e.select(0);
    e.setTag("h");
    expect(e.events[0]).toMatchObject({ legato_marker: "h", legato_source: "user", legato_confidence: 1 });
    expect(e.ops).toHaveLength(1);
    e.setTag("h"); // already user-verified -> no-op
    expect(e.ops).toHaveLength(1);

    const mappedAfter = mapSheet(e.events, { profile: PROFILES.phin, lai: "yai" });
    expect(isLegatoUnsure(mappedAfter.notes[0])).toBe(false);

    e.undo();
    expect(e.events[0]).toMatchObject({ legato_marker: "h", legato_source: "ai", legato_confidence: 0.3 });
    e.confirmTag();
    expect(e.events[0]).toMatchObject({ legato_marker: "h", legato_source: "user", legato_confidence: 1 });
    expect(isLegatoUnsure(mapSheet(e.events, { profile: PROFILES.phin, lai: "yai" }).notes[0])).toBe(false);

    // toggleTag confirms uncertain AI tag on first press, then clears on second press
    e.select(1);
    e.toggleTag("p");
    expect(e.events[1]).toMatchObject({ legato_marker: "p", legato_source: "user", legato_confidence: 1 });
    e.toggleTag("p");
    expect(e.events[1]).toMatchObject({ legato_marker: null, legato_source: null, legato_confidence: null });
  });
});
