import { describe, expect, it } from "vitest";
import type { PitchContourEvent } from "../events";
import { mapSheet } from "../notemapper/mapper";
import { noteNameToMidi } from "../notemapper/pitch";
import { PROFILES } from "../notemapper/profile";
import { buildThaiRooms, repeatedRows, thaiGridHtml, thaiOctaveText, type ThaiRoom } from "./thai-grid";
import type { CompositionItem } from "./types";

const ev = (name: string, start: number): PitchContourEvent => ({
  start_ms: start,
  end_ms: start + 60,
  midi_pitch: noteNameToMidi(name),
  confidence: 0.9,
  legato_marker: null,
});
const texts = (r: ThaiRoom) => r.tokens.map((t) => t.text).join("");
const noThai = () => "?";

describe("thaiOctaveText", () => {
  it("puts the octave mark on the consonant, before the sharp", () => {
    expect(thaiOctaveText("ด", 0)).toBe("ด");
    expect(thaiOctaveText("ด", 1)).toBe("ดํ");
    expect(thaiOctaveText("ฟ#", 1)).toBe("ฟํ#");
    expect(thaiOctaveText("ร#", -1)).toBe("รฺ#");
  });
});

describe("buildThaiRooms", () => {
  it("keeps all six notes of a sextuplet beat instead of cutting to 4", () => {
    // 120 BPM, beat = 500 ms: six notes in beat 1
    const six = ["A3", "C4", "D4", "E4", "G4", "A4"].map((n, i) => ev(n, i * 80));
    const sheet = mapSheet(six, { profile: PROFILES.phin, lai: "yai", bpm: 120 });
    const rooms = buildThaiRooms([], sheet, noThai);
    expect(rooms[0].tokens).toHaveLength(6);
    expect(rooms[0].tokens.map((t) => t.note)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rooms.length % 8).toBe(0);
  });

  it("writes a lone on-beat note at the end of its room and a pair on the off-beats", () => {
    const sheet = mapSheet([ev("A3", 0), ev("C4", 500), ev("D4", 750)], { profile: PROFILES.phin, lai: "yai", bpm: 120 });
    const rooms = buildThaiRooms([], sheet, noThai);
    expect(texts(rooms[0])).toMatch(/^\.\.\.[^.]+$/);
    expect(rooms[1].tokens.map((t) => t.text === ".")).toEqual([true, false, true, false]);
  });

  it("keeps sharps from the sheet syllables", () => {
    const sheet = mapSheet([ev("A#3", 0)], { profile: PROFILES.phin, lai: "yai", bpm: 120 });
    expect(texts(buildThaiRooms([], sheet, noThai)[0])).toContain("#");
  });

  it("packs manual items by duration and names them with thaiOf", () => {
    const items: CompositionItem[] = [
      { id: "a", type: "note", midi: 60, dur: 1 },
      { id: "b", type: "rest", dur: 0.5 },
      { id: "c", type: "note", midi: 62, dur: 0.5 },
    ];
    const rooms = buildThaiRooms(items, null, (m) => `n${m}`);
    expect(rooms[0].tokens.map((t) => t.text)).toEqual([".", "n60", ".", "n62"]);
    expect(rooms[0].tokens[1].idx).toBe(0);
    expect(rooms[0].tokens[3].idx).toBe(2);
  });

  it("falls back to the sheet notes for a Free-Time sheet without items", () => {
    const sheet = mapSheet([ev("A3", 0), ev("C4", 900)], { profile: PROFILES.phin, lai: "yai", bpm: null });
    const rooms = buildThaiRooms([], sheet, noThai);
    expect(rooms[0].tokens.filter((t) => t.note !== null)).toHaveLength(2);
  });
});

describe("repeatedRows and thaiGridHtml", () => {
  const row = (s: string): ThaiRoom[] =>
    Array.from({ length: 8 }, () => ({ tokens: [...s].map((c) => ({ text: c, idx: c === "." ? null : 0, note: null })) }));

  it("flags a row equal to the one before it, never an empty row", () => {
    const rooms = [...row("..ดร"), ...row("..ดร"), ...row("...."), ...row("....")];
    expect(repeatedRows(rooms)).toEqual([false, true, false, false]);
  });

  it("marks repeats with ( ) and makes notes clickable only when interactive", () => {
    const rooms = [...row("..ดร"), ...row("..ดร")];
    const html = thaiGridHtml(rooms);
    expect(html).toContain('class="thai-std-row is-repeat"');
    expect(html).toContain("thai-rep-open");
    expect(html).toContain('role="button"');
    const print = thaiGridHtml(rooms, { interactive: false });
    expect(print).not.toContain('role="button"');
  });

  it("tags a dense room with its note count and the sheet note index", () => {
    const dense: ThaiRoom = { tokens: Array.from({ length: 6 }, (_, i) => ({ text: "ด", idx: i, note: i })) };
    const rooms = [dense, ...Array.from({ length: 7 }, () => ({ tokens: [{ text: ".", idx: null, note: null }] }))];
    const html = thaiGridHtml(rooms);
    expect(html).toContain('data-tuplet="6"');
    expect(html).toContain('data-note="5"');
  });
});
