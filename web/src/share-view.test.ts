import { describe, expect, it } from "vitest";
import { computeGuestLoopBounds, formatCopyStatus, readableNotes, shareEvents, type SharedSection } from "./share-view";

describe("share event projection", () => {
  it("uses the saved instrument, lai, and tonic offset for Thai note names", () => {
    const content = {
      instrument: "phin", lai: "yai", offset: 0,
      edited_events: [
        { midi_pitch: 60, start_ms: 0, end_ms: 100, confidence: 1, legato_marker: null },
        { midi_pitch: 64, start_ms: 100, end_ms: 200, confidence: 1, legato_marker: null },
      ],
      result: { events: [{ midi_pitch: 70 }] },
    };
    expect(shareEvents(content)).toHaveLength(2);
    expect(readableNotes(content)).toEqual(["ด", "ม"]);
  });

  it("falls back to explicit MIDI labels when mapping metadata is missing", () => {
    expect(readableNotes({ result: { events: [{ midi_pitch: 57 }, {}, { midi_pitch: "x" }] } })).toEqual(["MIDI 57"]);
  });

  it("returns an empty list for missing event data", () => {
    expect(readableNotes({})).toEqual([]);
  });
});

describe("computeGuestLoopBounds", () => {
  it("computes relative loop bounds from 0..duration even when section.start_s > 0", () => {
    const section: SharedSection = {
      name: "ท่อน 1",
      position: 0,
      start_s: 12,
      end_s: 22,
      loop_start_s: 2,
      loop_end_s: 6,
    };
    const duration = section.end_s - section.start_s;
    const startPct = (section.loop_start_s! / duration) * 100;
    const endPct = (section.loop_end_s! / duration) * 100;
    expect(computeGuestLoopBounds(section, startPct, endPct)).toEqual({
      startSec: 2,
      endSec: 6,
      durationSec: 10,
    });
  });

  it("prefers duration_s when provided and clamps percentages safely", () => {
    const section: SharedSection = {
      name: "ท่อน 2",
      position: 1,
      start_s: 30,
      end_s: 40,
      duration_s: 8,
    };
    expect(computeGuestLoopBounds(section, -10, 150)).toEqual({
      startSec: 0,
      endSec: 8,
      durationSec: 8,
    });
    expect(computeGuestLoopBounds(section, 75, 25)).toEqual({
      startSec: 6,
      endSec: 6,
      durationSec: 8,
    });
  });
});

describe("formatCopyStatus", () => {
  it("reports when all audio sections are copied", () => {
    expect(formatCopyStatus({ copied_audio_sections: 2, skipped_audio_sections: 0 })).toBe(
      "คัดลอกโปรเจกต์พร้อมเสียง 2 ท่อนไปยังบัญชีของคุณแล้ว",
    );
  });

  it("reports partial audio copy when some sections are skipped or expired", () => {
    expect(formatCopyStatus({ copied_audio_sections: 1, skipped_audio_sections: 2 })).toBe(
      "คัดลอกโปรเจกต์แล้ว (ได้เสียง 1 ท่อน · ไม่มีเสียง/หมดอายุ 2 ท่อน)",
    );
  });

  it("falls back to snapshot-only message when no unexpired audio is copied", () => {
    expect(formatCopyStatus({ copied_audio_sections: 0, skipped_audio_sections: 2 })).toBe(
      "คัดลอก snapshot ไปยังบัญชีของคุณแล้ว · ไม่มีเสียงที่ยังไม่หมดอายุแนบมาด้วย",
    );
    expect(formatCopyStatus({})).toBe(
      "คัดลอก snapshot ไปยังบัญชีของคุณแล้ว · ไม่มีเสียงที่ยังไม่หมดอายุแนบมาด้วย",
    );
  });
});
