import { describe, expect, it } from "vitest";
import { Editor } from "../editor";
import { mapSheet } from "./mapper";
import { noteNameToMidi } from "./pitch";
import { openStrings, positionMidi, positionsOf, solfegeMidi } from "./positions";
import { PROFILES } from "./profile";

describe("positions", () => {
  it("reads open strings high to low", () => {
    expect(openStrings(PROFILES.phin, "yai")).toEqual(["E4", "A3", "E3"].map(noteNameToMidi));
    expect(openStrings(PROFILES.phin, "noi")).toEqual(["D4", "G3", "D3"].map(noteNameToMidi));
  });

  it("maps string/fret to MIDI for each tuning", () => {
    expect(positionMidi(PROFILES.phin, "yai", 2, 0)).toBe(noteNameToMidi("A3"));
    expect(positionMidi(PROFILES.phin, "yai", 2, 4)).toBe(noteNameToMidi("D4")); // phin frets follow the scale
    expect(positionMidi(PROFILES.phin, "noi", 1, 2)).toBe(noteNameToMidi("E4"));
    expect(positionMidi(PROFILES.guitar, "standard", 2, 1)).toBe(noteNameToMidi("C4"));
    expect(positionMidi(PROFILES.guitar, "phin", 2, 0)).toBe(noteNameToMidi("C4"));
    expect(() => positionMidi(PROFILES.phin, "yai", 4, 0)).toThrow();
    expect(() => positionMidi(PROFILES.phin, "yai", 1, 16)).toThrow();
  });

  it("lists every playable position of a pitch", () => {
    expect(positionsOf(PROFILES.phin, "yai", noteNameToMidi("E4"))).toEqual([
      { string: 1, fret: 0 },
      { string: 2, fret: 5 },
      { string: 3, fret: 8 },
    ]);
    expect(positionsOf(PROFILES.phin, "yai", noteNameToMidi("D3"))).toEqual([]);
  });

  it("builds MIDI from a solfege degree and octave", () => {
    expect(solfegeMidi(60, 0, 0)).toBe(60);
    expect(solfegeMidi(60, 9, -1)).toBe(57); // ล, = A3
    expect(solfegeMidi(60, 2, 1)).toBe(74); // ร' = D5
  });

  it("a fret chosen in the editor comes back out of the mapper on that string and fret", () => {
    const ed = new Editor();
    ed.load([{ start_ms: 0, end_ms: 300, midi_pitch: 64, confidence: 0.4, legato_marker: null }]);
    ed.select(0);
    // E4 would sit on string 1 open; move it to string 2, fret 7 (G4)
    ed.setPosition(2, positionMidi(PROFILES.phin, "yai", 2, 7));
    const s = mapSheet(ed.events, { profile: PROFILES.phin, lai: "yai" });
    expect(s.notes[0]).toMatchObject({ string: 2, fret: 7, midi: noteNameToMidi("G4"), syllable: "ซ" });
  });
});
