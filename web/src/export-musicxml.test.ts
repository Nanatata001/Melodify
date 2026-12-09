import { describe, expect, it } from "vitest";
import type { PitchContourEvent } from "./events";
import type { ExportDoc } from "./export";
import { toMusicXml } from "./export-musicxml";
import { mapSheet } from "./notemapper/mapper";
import { noteNameToMidi } from "./notemapper/pitch";
import { PROFILES } from "./notemapper/profile";

const ev = (name: string, start: number, tag: PitchContourEvent["legato_marker"] = null): PitchContourEvent => ({
  start_ms: start,
  end_ms: start + 400,
  midi_pitch: noteNameToMidi(name),
  confidence: 0.9,
  legato_marker: tag,
});

// 120 BPM: one beat = 500 ms.
function doc(events: PitchContourEvent[], overrides: Partial<ExportDoc> = {}): ExportDoc {
  return {
    title: "ลายใหญ่ ทดสอบ",
    instrument: PROFILES.phin.name_th,
    lai: "ลายใหญ่",
    tuning: "ลายใหญ่ (Am)",
    offset: 0,
    pos: "text",
    strings: 3,
    tuningNotes: ["E4", "A3", "E3"],
    sheet: mapSheet(events, { profile: PROFILES.phin, lai: "yai", bpm: 120 }),
    ...overrides,
  };
}

describe("toMusicXml", () => {
  it("writes tempo changes from variable beat anchors", () => {
    const events = [ev("A3", 0), ev("C4", 600), ev("D4", 1200), ev("E4", 1600)];
    const sheet = mapSheet(events, { profile: PROFILES.phin, lai: "yai", bpm: 120, beatTimesMs: [0, 600, 1200, 1600, 2000] });
    const xml = toMusicXml(doc(events, { sheet }));
    expect(xml).toContain('<sound tempo="100"/>');
    expect(xml).toContain('<sound tempo="150"/>');
  });
  it("writes a MusicXML 4.0 header and escapes title characters", () => {
    const xml = toMusicXml(doc([ev("A3", 0)], { title: `A & B <C> "D" 'E'` }));
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml).toContain(`<work-title>A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;</work-title>`);
    expect(xml).not.toContain(`A & B <C>`);
    expect(xml).toContain('<creator type="arranger">Melodify</creator>');
    expect(xml).toContain("<software>Melodify Studio</software>");
    expect(xml).toContain('<score-part id="P1">');
    expect(xml).toContain(`<part-name>${PROFILES.phin.name_th} · ลายใหญ่</part-name>`);
    expect(xml).toContain('<part id="P1">');
    expect(xml.trimEnd().endsWith("</score-partwise>")).toBe(true);
  });

  it("writes divisions, key, time, clef, TAB staff details and tempo in measure 1", () => {
    const xml = toMusicXml(doc([ev("A3", 0)]));
    expect(xml).toContain("<divisions>4</divisions>");
    expect(xml).toContain("<key><fifths>0</fifths></key>");
    expect(xml).toContain("<time><beats>4</beats><beat-type>4</beat-type></time>");
    // TAB staff details and a G clef would conflict on one staff, so a TAB clef
    // is emitted instead.
    expect(xml).toContain("<clef><sign>TAB</sign><line>5</line></clef>");
    expect(xml).not.toContain("<clef><sign>G</sign><line>2</line></clef>");
    expect(xml).toContain("<staff-lines>3</staff-lines>");
    // line 1 is the lowest line: string 3 first ("E4" -> top line 3).
    expect(xml).toContain('<staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>');
    expect(xml).toContain('<staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>');
    expect(xml).toContain('<staff-tuning line="3"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>');
    expect(xml).toContain('<sound tempo="120"/>');
    expect(xml).toContain('<measure number="1">');
  });

  it("omits TAB staff details in pitch-only mode", () => {
    const xml = toMusicXml(doc([ev("A3", 0)], { pos: "none" }));
    expect(xml).not.toContain("<staff-details>");
  });

  it("emits string and fret technical notations for mapped notes", () => {
    const xml = toMusicXml(doc([ev("A3", 0), ev("C4", 500)]));
    expect(xml).toContain("<technical>");
    expect(xml).toMatch(/<string>\d+<\/string>/);
    expect(xml).toMatch(/<fret>\d+<\/fret>/);
    // A3 is the open second string on the phin (E4 A3 E3, string 1 first).
    expect(xml).toContain("<string>2</string>");
    expect(xml).toContain("<fret>0</fret>");
  });

  it("emits hammer-on, pull-off and wavy-line notations", () => {
    const xml = toMusicXml(doc([ev("A3", 0, "h"), ev("C4", 500, "p"), ev("D4", 1000, "~")]));
    expect(xml).toContain('<hammer-on type="start">H</hammer-on>');
    expect(xml).toContain('<pull-off type="start">P</pull-off>');
    expect(xml).toContain('<wavy-line type="start" number="1"/>');
  });

  it("closes every spanner with a matching stop", () => {
    const xml = toMusicXml(doc([ev("A3", 0, "h"), ev("C4", 500, "p"), ev("D4", 1000, "~")]));
    const count = (re: RegExp) => (xml.match(re) ?? []).length;
    expect(count(/<hammer-on type="start">/g)).toBe(count(/<hammer-on type="stop"\/>/g));
    expect(count(/<pull-off type="start">/g)).toBe(count(/<pull-off type="stop"\/>/g));
    expect(count(/<wavy-line type="start"/g)).toBe(count(/<wavy-line type="stop"/g));
  });

  it("emits the Thai solfège as lyric 1", () => {
    const xml = toMusicXml(doc([ev("A3", 0), ev("C4", 500)]));
    expect(xml).toContain('<lyric number="1"><syllabic>single</syllabic><text>');
    expect(xml).toMatch(/<text>[\u0E00-\u0E7F]+[' ,]*<\/text>/);
    expect((xml.match(/<lyric number="1">/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("emits rests for empty beats and <chord/> for simultaneous notes", () => {
    // Beat 1: two notes starting together; beats 2-4 stay empty; the last note opens bar 2.
    const xml = toMusicXml(doc([ev("A3", 0), ev("C4", 0), ev("D4", 2000)]));
    expect(xml).toContain("<chord/>");
    expect((xml.match(/<note>\s*<rest\/>/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(xml).toMatch(/<rest\/>\s*<duration>4<\/duration>\s*<type>quarter<\/type>/);
    expect(xml).toContain('<measure number="1">');
    expect(xml).toContain('<measure number="2">');
  });

  it("lays out Free-Time sheets as implicit measures", () => {
    const events = [ev("A3", 0), ev("C4", 700), ev("D4", 1500)];
    const sheet = mapSheet(events, { profile: PROFILES.phin, lai: "yai", bpm: null });
    const xml = toMusicXml(doc(events, { sheet }));
    expect(xml).toContain('implicit="yes"');
    expect(xml).toContain('<measure number="1" implicit="yes">');
    expect(xml).not.toContain('<sound tempo=');
    expect((xml.match(/<note>/g) ?? []).length).toBeGreaterThanOrEqual(events.length);
  });
});

describe("toMusicXml slide and accent", () => {
  it("opens the slide on the note before and closes it on the tagged note", () => {
    const xml = toMusicXml(doc([ev("A3", 0), ev("C4", 500, "s")]));
    const start = xml.indexOf('<slide type="start"');
    const stop = xml.indexOf('<slide type="stop"');
    expect(start).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(start);
  });

  it("writes an accent articulation", () => {
    const d = doc([ev("A3", 0), ev("C4", 500)]);
    d.sheet.notes[1].accent = true;
    const xml = toMusicXml(d);
    expect(xml.match(/<accent\/>/g)).toHaveLength(1);
  });
});
