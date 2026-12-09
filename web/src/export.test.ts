import { Packer } from "docx";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { PitchContourEvent } from "./events";
import { barRows, buildDocx, docHeadLines, docLines, metaLine, renderPrint, safeFilename, thaiFromSheet, toText, type ExportDoc } from "./export";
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

// 120 BPM: one beat = 500 ms
const events = [ev("A3", 0), ev("C4", 500), ev("D4", 1000, "h"), ev("E4", 1500), ev("A4", 2000), ev("C5", 2500), ev("G4", 4000)];

function doc(pos: ExportDoc["pos"], bpm: number | null = 120): ExportDoc {
  return {
    title: "ลายใหญ่ ทดสอบ",
    instrument: PROFILES.phin.name_th,
    lai: "ลายใหญ่",
    tuning: "ลายใหญ่ (Am)",
    offset: 0,
    pos,
    strings: 3,
    sheet: mapSheet(events, { profile: PROFILES.phin, lai: "yai", bpm }),
  };
}

async function documentXml(d: ExportDoc) {
  return unzipEntry(await Packer.toBuffer(await buildDocx(d)), "word/document.xml");
}

/** Minimal zip reader (central directory) so the test opens the .docx like Word would. */
function unzipEntry(zip: Buffer, name: string): string {
  let p = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(p + 10);
  p = zip.readUInt32LE(p + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extra = zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    if (zip.toString("utf8", p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
    }
    p += 46 + nameLen + extra;
  }
  throw new Error(`${name} not in zip`);
}

describe("export", () => {
  it("writes a header line with instrument, lai, key and tempo", () => {
    expect(metaLine(doc("none"))).toBe("พิณ 3 สาย · ลายใหญ่ · ตั้งสาย ลายใหญ่ (Am) · ด = C · 120 BPM");
    expect(metaLine({ ...doc("none", null), offset: -2 })).toContain("ด = C (เลื่อนคีย์ -2) · Free-Time");
  });

  it("exports plain text with octave marks and positions", () => {
    const t = toText(doc("text"));
    expect(t.split("\r\n")[0]).toBe("ลายใหญ่ ทดสอบ");
    expect(t).toContain("| ล,[2/0] ด[2/3] ร(h)[2/5] ม[1/0] | ล[1/5] ด'[1/8] - - | ซ[1/3] - - - |");
  });

  it("groups bars into lines of at most 4 bars, rests as '-' slots", () => {
    const lines = docLines(doc("none").sheet);
    expect(lines).toHaveLength(1);
    expect(lines[0].map((s) => s.note?.syllable ?? "-").join(" ")).toBe("ล ด ร ม ล ด - - ซ - - -");
    expect(lines[0].filter((s) => s.barStart)).toHaveLength(3);
  });

  it("puts fewer bars on a row when the bars are dense", () => {
    // 4 notes per beat (125 ms apart at 120 BPM) = 16 columns per bar
    const dense = Array.from({ length: 64 }, (_, i) => ev(["A3", "C4", "D4", "E4"][i % 4], i * 125));
    const sheet = mapSheet(dense, { profile: PROFILES.phin, lai: "yai", bpm: 120 });
    expect(barRows(sheet)).toEqual([[0], [1], [2], [3]]);
    expect(barRows(doc("none").sheet)).toEqual([[0, 1, 2]]);
  });

  it("builds a .docx with Thai text, a Thai font, and one table per line", async () => {
    const xml = await documentXml(doc("tab"));
    expect(xml).toContain("ลายใหญ่ ทดสอบ");
    expect(xml).toContain('w:cs="TH Sarabun New"');
    expect(xml).toContain('w:bidi="th-TH"');
    expect((xml.match(/<w:tbl>/g) ?? []).length).toBe(1);
    // syllables, octave dots, tag and tab fret numbers are all in the table
    for (const s of [">ล<", ">ด<", ">ร<", ">ม<", ">ซ<", ">•<", ">(h)<", ">8<"]) expect(xml).toContain(s);
    // rows: dots-up, syllable, dots-down, tag, 3 strings
    expect((xml.match(/<w:tr>/g) ?? []).length).toBe(7);
  });

  it("builds Free-Time docx lines without bar lines", async () => {
    const xml = await documentXml(doc("none", null));
    expect(xml).toContain(">ล<");
    expect(xml).not.toMatch(/w:val="single" w:color="000000" w:sz="12"/);
  });

  it("makes safe file names", () => {
    expect(safeFilename('ลาย/ใหญ่: "01"?')).toBe("ลาย ใหญ่ 01");
    expect(safeFilename("   ")).toBe("melodify");
  });
});

describe("docHeadLines (tab book style)", () => {
  it("writes tempo and the custom tuning", () => {
    const d = { ...doc("tab"), tuningNotes: ["E4", "A3", "E3"] };
    expect(docHeadLines(d)[1]).toBe("♩ = 120 · ตั้งสาย ลายใหญ่ (Am): E4 A3 E3");
  });
  it("says Standard tuning for guitar EADGBE and Free-Time without bpm", () => {
    const d = { ...doc("tab", null), tuningNotes: ["E4", "B3", "G3", "D3", "A2", "E2"] };
    expect(docHeadLines(d)[1]).toBe("Free-Time · Standard tuning");
  });
});

describe("renderPrint", () => {
  it("sets theme and no-thai classes", () => {
    const root = { classList: new Set<string>() } as unknown as HTMLElement;
    const cls = new Set<string>();
    const fake = {
      classList: { add: (...c: string[]) => c.forEach((x) => cls.add(x)), remove: (...c: string[]) => c.forEach((x) => cls.delete(x)) },
      replaceChildren() {},
    } as unknown as HTMLElement;
    void root;
    try {
      renderPrint(fake, doc("tab"), { theme: "dark", thaiNotes: false });
    } catch {
      /* no DOM in this test environment: classes are set before rendering */
    }
    expect(cls.has("print-dark")).toBe(true);
    expect(cls.has("no-thai")).toBe(true);
    expect(cls.has("print-light")).toBe(false);
  });
});

describe("renderPrint layouts", () => {
  const fakeRoot = () => {
    const cls = new Set<string>();
    const el = {
      classList: { add: (...c: string[]) => c.forEach((x) => cls.add(x)), remove: (...c: string[]) => c.forEach((x) => cls.delete(x)) },
      replaceChildren() {},
    } as unknown as HTMLElement;
    return { el, cls };
  };
  const run = (opts: Parameters<typeof renderPrint>[2]) => {
    const { el, cls } = fakeRoot();
    try {
      renderPrint(el, doc("tab"), opts);
    } catch {
      /* no DOM here: the classes are set before rendering */
    }
    return cls;
  };

  it("tags the page with its layout and drops no-thai outside tab-thai", () => {
    expect(run({ layout: "tab" }).has("layout-tab")).toBe(true);
    expect(run({ layout: "thai-grid", thaiNotes: false }).has("no-thai")).toBe(false);
    const both = run({ layout: "tab-thai", thaiNotes: false });
    expect(both.has("layout-tab-thai")).toBe(true);
    expect(both.has("no-thai")).toBe(true);
    expect(run({}).has("layout-tab-thai")).toBe(true);
  });

  it("names a note relative to the sheet's ด with octave marks", () => {
    const d = doc("tab");
    expect(thaiFromSheet(d.sheet, d.sheet.doMidi)).toBe("ด");
    expect(thaiFromSheet(d.sheet, d.sheet.doMidi + 12)).toBe("ดํ");
    expect(thaiFromSheet(d.sheet, d.sheet.doMidi - 11)).toBe("ดฺ#");
  });
});
