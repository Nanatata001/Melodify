/**
 * Print a Thai solfege sheet from worker output.
 *   npx tsx scripts/print-sheet.ts events.json [--instrument phin] [--lai yai] [--tuning yai]
 *        [--bpm 90 | --free] [--offset 0] [--positions]
 * events.json = TranscriptionResult JSON (or a bare PitchContourEvent[] array).
 */
import { readFileSync } from "node:fs";
import type { PitchContourEvent, TranscriptionResult } from "../src/events";
import { mapSheet, sheetToText } from "../src/notemapper/mapper";
import { mod12 } from "../src/notemapper/pitch";
import { PROFILES } from "../src/notemapper/profile";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!file) {
  console.error("usage: npx tsx scripts/print-sheet.ts events.json [--instrument phin] [--lai yai] [--bpm 90|--free] [--positions]");
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, "utf-8")) as TranscriptionResult | PitchContourEvent[];
const result: Partial<TranscriptionResult> = Array.isArray(raw) ? { events: raw } : raw;
const instrument = flag("instrument") ?? result.instrument ?? "phin";
const profile = PROFILES[instrument];
if (!profile) throw new Error(`unknown instrument ${instrument}`);
const lai = flag("lai") ?? profile.default_lai;
const bpm = args.includes("--free") ? null : Number(flag("bpm") ?? result.estimated_bpm ?? 0) || null;

const t = performance.now();
const sheet = mapSheet(result.events ?? [], {
  profile,
  lai,
  tuning: flag("tuning"),
  offset: Number(flag("offset") ?? 0),
  doPc: lai === "auto" && result.detected_root_midi != null ? mod12(result.detected_root_midi) : undefined,
  bpm,
});
const ms = performance.now() - t;

console.log(`${profile.name_th} · ${profile.lai[lai]?.name_th ?? lai} · สาย ${sheet.tuning} · ${bpm ? `${bpm} BPM` : "Free-Time"} · ${sheet.notes.length} โน้ต · ${ms.toFixed(1)} ms`);
console.log(sheetToText(sheet, args.includes("--positions")));
