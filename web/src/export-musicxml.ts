/**
 * Universal MusicXML 4.0 export of the sheet the user sees.
 * One part (P1), one staff: Thai solfege as lyrics, TAB string/fret as technical
 * notations, legato markers as hammer-on/pull-off/wavy-line.
 */
import type { ExportDoc } from "./export";
import type { MappedNote, Sheet } from "./notemapper/mapper";

/** divisions per quarter note: 4 keeps sub-beat cells (16ths) integral. */
const DIVISIONS = 4;
/** notes whose starts differ by at most this are one chord (mirrors mapper SIMULTANEOUS_MS). */
const SIMULTANEOUS_MS = 40;
/** notes per measure for Free-Time sheets (no bars): four quarter cells. */
const FREE_TIME_CELLS = 4;

const STEP_BY_PC = ["C", "C", "D", "D", "E", "F", "F", "G", "G", "A", "A", "B"];
const ALTER_BY_PC = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const PC_BY_STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Escapes XML text so titles/instrument names cannot break the document. */
export function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

interface PitchParts {
  step: string;
  alter: number;
  octave: number;
}

function midiParts(midi: number): PitchParts {
  const pc = ((midi % 12) + 12) % 12;
  return { step: STEP_BY_PC[pc], alter: ALTER_BY_PC[pc], octave: Math.floor(midi / 12) - 1 };
}

/** "E4" -> E, octave 4; "Bb3" -> B flat, octave 3. Null when the name is not a note. */
function tuningParts(name: string): PitchParts | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!m) return null;
  const step = m[1].toUpperCase();
  const alter = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return { step, alter, octave: Number(m[3]) };
}

/** MusicXML has no duration-3 type: pick the closest named type and dot it. */
const NOTE_TYPES: Array<{ duration: number; type: string; dot: boolean }> = [
  { duration: 1, type: "16th", dot: false },
  { duration: 2, type: "eighth", dot: false },
  { duration: 3, type: "eighth", dot: true },
  { duration: 4, type: "quarter", dot: false },
  { duration: 6, type: "quarter", dot: true },
  { duration: 8, type: "half", dot: false },
  { duration: 12, type: "half", dot: true },
  { duration: 16, type: "whole", dot: false },
  { duration: 24, type: "whole", dot: true },
];

function typeOf(duration: number): { type: string; dot: boolean } {
  let best = NOTE_TYPES[0];
  for (const t of NOTE_TYPES) if (Math.abs(t.duration - duration) < Math.abs(best.duration - duration)) best = t;
  return { type: best.type, dot: best.dot };
}

/** Beat cells of a measure; each cell is one beat and may hold a chord or a run of notes. */
interface Cell {
  startMs: number;
  notes: MappedNote[];
}

interface Measure {
  number: number;
  implicit: boolean;
  cells: Cell[];
}

function measuresOf(sheet: Sheet): Measure[] {
  if (sheet.bars && sheet.bars.length) {
    return sheet.bars.map((bar, i) => ({
      number: i + 1,
      implicit: false,
      cells: bar.cells.map((c) => ({
        startMs: c.startMs,
        notes: c.notes.map((index) => sheet.notes[index]).filter((n): n is MappedNote => !!n),
      })),
    }));
  }
  // Free-Time has no bars: four quarter cells per measure, padded with rests.
  const notes = sheet.notes;
  const out: Measure[] = [];
  for (let i = 0; i < notes.length; i += FREE_TIME_CELLS) {
    const cells: Cell[] = notes.slice(i, i + FREE_TIME_CELLS).map((n) => ({ startMs: n.start_ms, notes: [n] }));
    while (cells.length < FREE_TIME_CELLS) cells.push({ startMs: 0, notes: [] });
    out.push({ number: out.length + 1, implicit: true, cells });
  }
  if (!out.length) {
    out.push({ number: 1, implicit: true, cells: Array.from({ length: FREE_TIME_CELLS }, () => ({ startMs: 0, notes: [] })) });
  }
  return out;
}

function attributesXml(doc: ExportDoc, indent: string): string {
  const pad = indent + "  ";
  const tabStaff = doc.pos !== "none" && doc.strings > 0;
  const lines = [
    `${indent}<attributes>`,
    `${pad}<divisions>${DIVISIONS}</divisions>`,
    `${pad}<key><fifths>0</fifths></key>`,
    `${pad}<time><beats>4</beats><beat-type>4</beat-type></time>`,
    // A TAB staff cannot also be a G clef: emit one clef only.
    tabStaff
      ? `${pad}<clef><sign>TAB</sign><line>5</line></clef>`
      : `${pad}<clef><sign>G</sign><line>2</line></clef>`,
  ];
  if (tabStaff) {
    const details: string[] = [`${pad}  <staff-type>tab</staff-type>`, `${pad}  <staff-lines>${doc.strings}</staff-lines>`];
    const tunings: Array<PitchParts & { line: number }> = [];
    (doc.tuningNotes ?? []).forEach((name, i) => {
      const line = doc.strings - i; // string 1 is the top line; MusicXML line 1 is the bottom line
      const p = tuningParts(name);
      if (line >= 1 && p) tunings.push({ ...p, line });
    });
    tunings.sort((a, b) => a.line - b.line);
    for (const t of tunings) {
      details.push(
        `${pad}  <staff-tuning line="${t.line}"><tuning-step>${t.step}</tuning-step>` +
          (t.alter ? `<tuning-alter>${t.alter}</tuning-alter>` : "") +
          `<tuning-octave>${t.octave}</tuning-octave></staff-tuning>`,
      );
    }
    lines.push(`${pad}<staff-details>`, ...details, `${pad}</staff-details>`);
  }
  lines.push(`${indent}</attributes>`);
  return lines.join("\n");
}

function directionXml(bpm: number, indent: string): string {
  return [
    `${indent}<direction placement="above">`,
    `${indent}  <direction-type>`,
    `${indent}    <metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome>`,
    `${indent}  </direction-type>`,
    `${indent}  <sound tempo="${bpm}"/>`,
    `${indent}</direction>`,
  ].join("\n");
}

function notationsXml(note: MappedNote, indent: string, next?: MappedNote): string {
  const pad = indent + "  ";
  const body: string[] = [];
  if (note.tag === "~") {
    // Start and stop on the same note keeps every spanner closed and paired,
    // which MuseScore and Guitar Pro both import cleanly.
    body.push(
      `${pad}<ornaments><wavy-line type="start" number="1"/><wavy-line type="stop" number="1"/></ornaments>`,
    );
  }
  // Slide: stop on the note that carries the tag, start on the note before it.
  if (note.tag === "s") body.push(`${pad}<slide type="stop" number="1"/>`);
  if (next?.tag === "s") body.push(`${pad}<slide type="start" line-type="solid" number="1"/>`);
  if (note.accent) body.push(`${pad}<articulations><accent/></articulations>`);
  const tech: string[] = [];
  if (note.string && note.fret != null) {
    tech.push(`${pad}  <string>${note.string}</string>`);
    tech.push(`${pad}  <fret>${note.fret}</fret>`);
  }
  // Hammer-on/pull-off are start/stop pairs on a single note: both are emitted
  // so MuseScore and Guitar Pro import a closed, valid spanner.
  if (note.tag === "h") {
    tech.push(`${pad}  <hammer-on type="start">H</hammer-on>`);
    tech.push(`${pad}  <hammer-on type="stop"/>`);
  }
  if (note.tag === "p") {
    tech.push(`${pad}  <pull-off type="start">P</pull-off>`);
    tech.push(`${pad}  <pull-off type="stop"/>`);
  }
  if (tech.length) body.push(`${pad}<technical>`, ...tech, `${pad}</technical>`);
  if (!body.length) return "";
  return [`${indent}<notations>`, ...body, `${indent}</notations>`].join("\n");
}

function lyricXml(note: MappedNote): string {
  const marks = note.octave > 0 ? "'".repeat(note.octave) : ",".repeat(-note.octave);
  const text = escapeXml(note.syllable + marks);
  return `<lyric number="1"><syllabic>single</syllabic><text>${text}</text></lyric>`;
}

function noteXml(note: MappedNote, duration: number, chord: boolean, indent: string, next?: MappedNote): string {
  const pad = indent + "  ";
  const pitch = midiParts(note.midi);
  const kind = typeOf(duration);
  const lines = [`${indent}<note>`];
  if (chord) lines.push(`${pad}<chord/>`);
  lines.push(`${pad}<pitch>`, `${pad}  <step>${pitch.step}</step>`);
  if (pitch.alter) lines.push(`${pad}  <alter>${pitch.alter}</alter>`);
  lines.push(`${pad}  <octave>${pitch.octave}</octave>`, `${pad}</pitch>`);
  lines.push(`${pad}<duration>${duration}</duration>`, `${pad}<voice>1</voice>`, `${pad}<type>${kind.type}</type>`);
  if (kind.dot) lines.push(`${pad}<dot/>`);
  const notations = notationsXml(note, pad, next);
  if (notations) lines.push(notations);
  if (note.syllable) lines.push(`${pad}${lyricXml(note)}`);
  lines.push(`${indent}</note>`);
  return lines.join("\n");
}

function restXml(indent: string): string {
  const pad = indent + "  ";
  return [`${indent}<note>`, `${pad}<rest/>`, `${pad}<duration>${DIVISIONS}</duration>`, `${pad}<type>quarter</type>`, `${indent}</note>`].join("\n");
}

function cellXml(cell: Cell, beatMs: number, indent: string, nextOf: Map<MappedNote, MappedNote>): string[] {
  if (!cell.notes.length) return [restXml(indent)];
  const sorted = [...cell.notes].sort((a, b) => a.start_ms - b.start_ms || a.midi - b.midi);
  const groups: MappedNote[][] = [];
  for (const note of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(note.start_ms - last[0].start_ms) <= SIMULTANEOUS_MS) last.push(note);
    else groups.push([note]);
  }
  const starts = groups.map((g) => {
    const beat = Math.round(((g[0].start_ms - cell.startMs) / beatMs) * DIVISIONS);
    return Math.max(0, Math.min(DIVISIONS * 4, beat));
  });
  for (let i = 1; i < starts.length; i++) starts[i] = Math.max(starts[i], starts[i - 1]);
  const out: string[] = [];
  groups.forEach((group, i) => {
    const next = i + 1 < groups.length ? starts[i + 1] : DIVISIONS;
    const duration = Math.max(1, Math.min(DIVISIONS * 4, next - starts[i]));
    group.forEach((note, k) => out.push(noteXml(note, duration, k > 0, indent, nextOf.get(note))));
  });
  return out;
}

function measureXml(
  measure: Measure,
  first: boolean,
  doc: ExportDoc,
  beatMs: number,
  nextOf: Map<MappedNote, MappedNote>,
  beatDurations: Map<Cell, number> | null,
): string[] {
  const lines = [`    <measure number="${measure.number}"${measure.implicit ? ' implicit="yes"' : ""}>`];
  if (first) {
    lines.push(attributesXml(doc, "      "));
    if (!beatDurations && (doc.sheet.bpm ?? 0) > 0) lines.push(directionXml(doc.sheet.bpm as number, "      "));
  }
  for (const cell of measure.cells) {
    const duration = beatDurations?.get(cell) ?? beatMs;
    if (beatDurations) lines.push(directionXml(Math.round(600000 / duration) / 10, "      "));
    lines.push(...cellXml(cell, duration, "      ", nextOf));
  }
  lines.push("    </measure>");
  return lines;
}

/** Universal MusicXML 4.0: imports into MuseScore, Guitar Pro, Finale and Sibelius. */
export function toMusicXml(doc: ExportDoc): string {
  const bpm = doc.sheet.bpm ?? 0;
  const beatMs = bpm > 0 ? 60000 / bpm : 500;
  const partName = doc.lai ? `${doc.instrument} · ${doc.lai}` : doc.instrument;
  const measures = measuresOf(doc.sheet);
  const allCells = measures.flatMap((measure) => measure.cells);
  const beatDurations = doc.sheet.beatTimesMs?.length && doc.sheet.bars
    ? new Map(allCells.map((cell, i) => {
      const next = allCells[i + 1], prev = allCells[i - 1];
      const step = next ? next.startMs - cell.startMs : prev ? cell.startMs - prev.startMs : beatMs;
      return [cell, Number.isFinite(step) && step > 0 ? step : beatMs] as const;
    })) : null;
  // Pair every spanner with the note that follows it in performance order.
  const ordered: MappedNote[] = [];
  for (const measure of measures) for (const cell of measure.cells) ordered.push(...cell.notes);
  const nextOf = new Map<MappedNote, MappedNote>();
  ordered.forEach((note, i) => {
    if (i + 1 < ordered.length) nextOf.set(note, ordered[i + 1]);
  });
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">',
    "  <work>",
    `    <work-title>${escapeXml(doc.title)}</work-title>`,
    "  </work>",
    "  <identification>",
    '    <creator type="arranger">Melodify</creator>',
    "    <encoding>",
    "      <software>Melodify Studio</software>",
    "    </encoding>",
    "  </identification>",
    "  <part-list>",
    '    <score-part id="P1">',
    `      <part-name>${escapeXml(partName)}</part-name>`,
    "    </score-part>",
    "  </part-list>",
    '  <part id="P1">',
    ...measures.flatMap((m, i) => measureXml(m, i === 0, doc, beatMs, nextOf, beatDurations)),
    "  </part>",
    "</score-partwise>",
  ];
  return lines.join("\n") + "\n";
}
