import { describe, expect, it } from "vitest";
import tagCases from "../../../eval/fixtures/stages/tag_legato.json";
import vibratoCases from "../../../eval/fixtures/stages/merge_vibrato.json";
import melodyCases from "../../../eval/fixtures/stages/melody_line.json";
import octaveCases from "../../../eval/fixtures/stages/octave_fix.json";
import droneCases from "../../../eval/fixtures/stages/drone_filter.json";
import { mat } from "./dsp";
import type { Note } from "./notes";
import { DEFAULT_CONFIG, droneFilter, melodyLine, mergeVibrato, octaveFix, resolveProfile, semitoneOffset, tagLegato, type PipelineConfig } from "./pipeline";

interface FixtureNote {
  start_ms: number; end_ms: number; pitch: number; amp: number;
  tag?: Note["tag"]; legato_conf?: number | null; pair?: boolean; paired?: boolean;
}
interface Fixture {
  name: string; cfg: Partial<PipelineConfig>; profile: string; lai: string | null; tuning: string | null;
  input_notes: FixtureNote[]; expected: FixtureNote[];
  inputs?: { flux_pluck_ms?: number[]; reattack_ms?: number[]; onset_activation?: Rect[]; frame_activation?: Rect[] };
}
type Rect = { start_ms: number; end_ms: number; pitch: number; value: number };

const fps = 22050 / 256;
const frame = (ms: number) => Math.round(ms * fps / 1000);
const ms = (n: number) => Math.round(n * 1000 / fps);
const note = (n: FixtureNote): Note => ({ start: frame(n.start_ms), end: frame(n.end_ms), pitch: n.pitch, amp: n.amp,
  bends: null, tag: n.tag ?? null, legatoConf: n.legato_conf ?? null, pair: n.pair ?? false, paired: n.paired ?? false });
const result = (n: Note): FixtureNote => ({ start_ms: ms(n.start), end_ms: ms(n.end), pitch: n.pitch, amp: n.amp,
  tag: n.tag, legato_conf: n.legatoConf ?? null, pair: n.pair ?? false, paired: n.paired ?? false });
const expected = (n: FixtureNote): FixtureNote => ({ tag: null, legato_conf: null, pair: false, paired: false, ...n });

describe("shared Python/TypeScript stage fixtures", () => {
  for (const c of tagCases.cases as unknown as Fixture[]) it(`tag_legato: ${c.name}`, () => {
    const notes = c.input_notes.map(note), input = c.inputs ?? {};
    const rows = Math.max(1, ...notes.map((n) => n.end), ...(input.onset_activation ?? []).map((a) => frame(a.end_ms))) + 2;
    const onset = mat(rows, 88);
    for (const a of input.onset_activation ?? []) for (let t = frame(a.start_ms); t < frame(a.end_ms); t++) onset.data[t * 88 + a.pitch - 21] = a.value;
    const profile = resolveProfile(c.profile, c.lai, c.tuning);
    const reattack = input.reattack_ms == null ? null : input.reattack_ms.map(frame);
    const out = tagLegato(notes, (input.flux_pluck_ms ?? []).map(frame), { ...DEFAULT_CONFIG, ...c.cfg }, onset, profile.strings, profile.maxFret, reattack);
    expect(out.map(result)).toEqual(c.expected.map(expected));
  });
  for (const c of vibratoCases.cases as unknown as Fixture[]) it(`merge_vibrato: ${c.name}`, () => {
    const out = mergeVibrato(c.input_notes.map(note), (c.inputs?.flux_pluck_ms ?? []).map(frame), { ...DEFAULT_CONFIG, ...c.cfg });
    expect(out.map(result)).toEqual(c.expected.map(expected));
  });
  for (const [stage, cases] of [["melody_line", melodyCases.cases], ["octave_fix", octaveCases.cases], ["drone_filter", droneCases.cases]] as const) {
    for (const c of cases as unknown as Fixture[]) it(`${stage}: ${c.name}`, () => {
      const notes = c.input_notes.map(note), input = c.inputs ?? {}, cfg = { ...DEFAULT_CONFIG, ...c.cfg };
      const rows = Math.max(1, ...notes.map((n) => n.end), ...[...(input.onset_activation ?? []), ...(input.frame_activation ?? [])].map((a) => frame(a.end_ms))) + 2;
      const grid = (rects: Rect[]) => {
        const m = mat(rows, 88);
        for (const a of rects) for (let t = frame(a.start_ms); t < frame(a.end_ms); t++) m.data[t * 88 + a.pitch - 21] = a.value;
        return m;
      };
      const onset = grid(input.onset_activation ?? []), frames = grid(input.frame_activation ?? []);
      const profile = resolveProfile(c.profile, c.lai, c.tuning);
      const out = stage === "melody_line" ? melodyLine(notes, profile.scalePcs, cfg, frames, profile, onset) :
        stage === "octave_fix" ? octaveFix(notes, frames, profile.range[0], cfg) : droneFilter(notes, profile.dronePitches, cfg, onset);
      expect(out.map(result)).toEqual(c.expected.map(expected));
    });
  }
  it("finds a detuned phin, but not another key on standard tuning", () => {
    const prof = resolveProfile("phin", "yai"), shifts = [-3, -2, -1, 0, 1, 2, 3];
    const tune = (open: number, fretted: number): Note[] =>
      [64, 67, 69, 64, 72, 67, 64, 57, 60, 62, 64, 69, 76, 74, 64, 57].map((p, i) =>
        ({ start: i * 20, end: i * 20 + 15, pitch: p + (prof.strings.includes(p) ? open : fretted), amp: 0.8, bends: null, tag: null }));
    expect(shifts.map((k) => semitoneOffset(tune(k, k), prof))).toEqual(shifts);
    expect(shifts.map((k) => semitoneOffset(tune(0, k), prof))).toEqual(shifts.map(() => 0));
  });
  it("rejects a high octave without its own onset, but retains legacy opt-out", () => {
    const profile = resolveProfile("phin", "yai"), frames = mat(32, 88), onset = mat(32, 88);
    for (let t = 0; t < 20; t++) { frames.data[t * 88 + 64 - 21] = 0.8; frames.data[t * 88 + 76 - 21] = 0.8; }
    const input = () => [note({ start_ms: 0, end_ms: 116, pitch: 64, amp: 0.9 }), note({ start_ms: 23, end_ms: 139, pitch: 76, amp: 0.7 }), note({ start_ms: 232, end_ms: 348, pitch: 67, amp: 0.8 })];
    const cfg = { ...DEFAULT_CONFIG, octave_pairs: true };
    expect(melodyLine(input(), profile.scalePcs, cfg, frames, profile, onset).some((n) => n.pair)).toBe(false);
    expect(melodyLine(input(), profile.scalePcs, { ...cfg, pair_harmonic_check: false }, frames, profile, onset).some((n) => n.pair)).toBe(true);
  });
});
