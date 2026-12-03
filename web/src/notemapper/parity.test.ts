/**
 * Mapper parity fixture shared with the app (app/tests/mapper-parity.test.ts).
 * Expected string/fret come from THIS (web) implementation. Regenerate after an intended change:
 *   UPDATE_MAPPER_FIXTURE=1 npx vitest run src/notemapper/parity.test.ts
 * and commit eval/fixtures/mapper/cases.json; the app test then must still pass (or be ported).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assignStrings } from "./mapper";
import { PROFILES } from "./profile";

const FILE = new URL("../../../eval/fixtures/mapper/cases.json", import.meta.url);

interface Case {
  name: string;
  instrument: "phin" | "guitar";
  tuning: string;
  capo?: number;
  notes: { midi: number; tag: "h" | "p" | "~" | null; startMs: number; part?: number }[];
  expected: ({ string: number; fret: number } | null)[];
}

const run = (c: Case) =>
  assignStrings(c.notes, PROFILES[c.instrument], c.tuning, c.capo ?? 0).map((p) => (p ? { string: p.string, fret: p.fret } : null));

describe("mapper parity fixture", () => {
  let cases = JSON.parse(readFileSync(FILE, "utf8")).cases as Case[];
  if (process.env.UPDATE_MAPPER_FIXTURE) {
    cases = cases.map((c) => ({ ...c, expected: run(c) }));
    writeFileSync(FILE, JSON.stringify({ cases }, null, 1) + "\n");
  }
  for (const c of cases) it(c.name, () => expect(run(c)).toEqual(c.expected));
});
