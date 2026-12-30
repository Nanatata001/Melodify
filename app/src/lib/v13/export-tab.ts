/**
 * Melody Studio v1.3 — Universal TAB Text, 8-Room Thai Table & Printable A4 HTML Exporters
 *
 * Pure TypeScript (zero DOM required for generation). Supports 3 print/PDF modes:
 * - 'tab_only'   : แท็บสากลล้วน
 * - 'tab_thai'   : แท็บสากล + โน้ตไทย
 * - 'thai_8room' : ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน พร้อมเลขหน้า 1/N
 */
import { currentText as t } from '@/lib/v13/i18n';
import { buildThai8RoomGrid, formatThaiOctave, resolveTuning, writtenStrings, type BridgeSheet } from '@/lib/v13/score-bridge';
import { renderScoreSheet } from '@/lib/v13/score-sheet-svg';
import { getV13State } from '@/state/v13-store';
import type { PdfPrintMode, StudioProject } from '@/types/v13';

export interface TabTextExportOptions {
  includeThai?: boolean;
  include8Room?: boolean;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
// Thai vowel/tone marks take no column in a monospace line.
const visibleWidth = (text: string) => text.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
const padTo = (text: string, width: number, fill = ' ') => text + fill.repeat(Math.max(0, width - visibleWidth(text)));
const LEGEND = { h: 'sheetHammer', p: 'sheetPull', '~': 'vibrato', '/': 'sheetSlide', '>': 'accent', '=': 'sheetTremolo', '?': 'sheetNoFret' };
const LINE_WIDTH = 78;

/** Export ASCII TAB (string 1 on top, bars split by |) plus the Thai 8-room table as plain text (.txt). */
export function exportSheetToTabText(
  sheet: BridgeSheet,
  project: Pick<StudioProject, 'title' | 'bpm' | 'instrument' | 'strings' | 'tuning' | 'capo'>,
  opts?: TabTextExportOptions,
): string {
  const includeThai = opts?.includeThai ?? true;
  const include8Room = opts?.include8Room ?? true;
  const guitar = project.instrument === 'guitar';
  const open = Object.values(resolveTuning(project.instrument, project.tuning).open);
  const letters = open.map((midi) => noteName(midi).replace(/-?\d+$/, ''));
  // Tab readers expect e B G D A E: string 1 is lower-case when it shares the lowest string's letter.
  const names = letters.map((name, i) => (i === 0 && name === letters[letters.length - 1] ? name.toLowerCase() : name));
  const labelWidth = Math.max(...names.map((n) => n.length));
  const header = [
    project.title || 'Melodify Score',
    `${t(guitar ? 'guitar6' : 'phin3')} · ${project.bpm ? `${project.bpm} BPM · 4/4` : t('freeTime')}`,
    `${t('scoreTuningLbl')} ${open.map((midi, i) => `${i + 1}=${noteName(midi)}`).join('  ')}`,
    ...(guitar && project.capo ? [`Capo ${project.capo}`] : []),
    '='.repeat(64),
    '',
  ];

  // Bars of columns; a column holds the notes that start together (an empty beat cell = one rest slot).
  type Column = { at: number; notes: BridgeSheet['notes']; chords: string[] };
  const byOnset = (idx: number[], at: number): Column[] => {
    if (!idx.length) return [{ at, notes: [], chords: [] }];
    const groups = new Map<number, Column>();
    for (const note of idx.map((i) => sheet.notes[i])) {
      if (!groups.has(note.start_ms)) groups.set(note.start_ms, { at: note.start_ms, notes: [], chords: [] });
      groups.get(note.start_ms)!.notes.push(note);
    }
    return [...groups.values()];
  };
  const bars = sheet.bars
    ? sheet.bars.map((bar) => bar.cells.flatMap((cell) => byOnset(cell.notes, cell.startMs)))
    : (sheet.lines?.length ? sheet.lines : [[]]).map((line) => (line.length ? line.flatMap((i) => byOnset([i], 0)) : byOnset([], 0)));
  // A chord name goes over the last column that has started by then.
  const columns = bars.flat();
  for (const { chord, startMs } of sheet.chords) (columns.filter(({ at }) => at <= startMs + 1).pop() ?? columns[0]).chords.push(chord);
  const used = new Set<string>();
  const renderBar = (bar: Column[]) => {
    const cols = bar.map(({ notes, chords }) => {
      const strings = writtenStrings(notes, open.length);
      const frets = open.map((_, s) => {
        const n = notes[strings.indexOf(s + 1)];
        if (!n) return '';
        const fret = n.fret === null ? '?' : String(n.fret);
        if (n.fret === null) used.add('?');
        const marks = [n.tag, n.tremolo && '=', n.accent && '>', n.slide && '/'].filter((mark) => typeof mark === 'string');
        for (const mark of marks) used.add(mark);
        return fret + marks.join('');
      });
      const thai = notes.map((n) => formatThaiOctave(n.syllable, n.octave)).join('');
      const chord = chords.join(' ');
      const width = Math.max(2, ...frets.map((text) => text.length + 1), includeThai ? visibleWidth(thai) + 1 : 0, chord ? chord.length + 1 : 0);
      return { frets, thai, chord, width };
    });
    return {
      chords: cols.map((c) => padTo(c.chord, c.width)).join(''),
      thai: cols.map((c) => padTo(c.thai, c.width)).join(''),
      strings: open.map((_, s) => cols.map((c) => padTo(c.frets[s], c.width, '-')).join('')),
    };
  };
  const tabLines: string[] = ['[TAB]'];
  let row: ReturnType<typeof renderBar>[] = [];
  const flush = () => {
    if (!row.length) return;
    const chords = row.map((b) => `${b.chords}  `).join('').trimEnd();
    if (chords) tabLines.push(`${' '.repeat(labelWidth + 2)}${chords}`);
    if (includeThai) tabLines.push(`${' '.repeat(labelWidth + 2)}${row.map((b) => `${b.thai}  `).join('')}`);
    names.forEach((name, s) => tabLines.push(`${name.padEnd(labelWidth)}|${row.map((b) => `-${b.strings[s]}|`).join('')}`));
    tabLines.push('');
    row = [];
  };
  for (const bar of bars) {
    const rendered = renderBar(bar);
    const rowWidth = row.reduce((w, b) => w + visibleWidth(b.strings[0]) + 2, labelWidth + 1);
    if (row.length && (row.length >= 4 || rowWidth + visibleWidth(rendered.strings[0]) + 2 > LINE_WIDTH)) flush();
    row.push(rendered);
  }
  flush();
  tabLines.push(
    [t('sheetTopLine'), t('sheetFretNumber'), t('sheetOpenString')].join(' · '),
    ...Object.entries(LEGEND).filter(([mark]) => used.has(mark)).map(([mark, key]) => `${mark} = ${t(key)}`),
    '',
  );

  // Standard 8-room Thai table
  const thaiSection: string[] = [];
  if (include8Room) {
    const grid = buildThai8RoomGrid(sheet);
    thaiSection.push(`[${t('pubDescThai8')}]`);
    // Two notes that share a cell stand in brackets, so a room still counts four.
    const cell = (text: string) => (visibleWidth(text.replace(/#/g, '')) > 1 ? `(${text})` : text);
    grid.forEach((row, rIdx) => {
      const rooms = row.map((rm) => rm.tokens.map(({ text }) => cell(text)).join('')).join(' | ');
      thaiSection.push(`${String(rIdx + 1).padStart(2, '0')} | ${rooms} |`);
    });
  }

  return [...header, ...tabLines, ...thaiSection, ''].join('\n');
}

const PRINT_FONTS = {
  text: "IBMPlexSansThai_400Regular, 'IBM Plex Sans Thai', 'Noto Sans Thai', Tahoma, sans-serif",
  bold: "IBMPlexSansThai_700Bold, 'IBM Plex Sans Thai', 'Noto Sans Thai', Tahoma, sans-serif",
};

// An A4 page in the sheet's own units: 720 across 186 mm, with 12 mm side and 14 mm top and bottom margins.
const PAGE = { content: 720, width: (720 * 210) / 186, height: (720 * 297) / 186, side: (720 * 12) / 186, top: (720 * 14) / 186 };

/** The printed score as one complete SVG per A4 page, shared by the PDF file and printing. */
export function scorePages(sheet: BridgeSheet, project: StudioProject, mode: PdfPrintMode): string[] {
  const blocks = renderScoreSheet(sheet, project, mode, { width: PAGE.content, fonts: PRINT_FONTS });
  const room = PAGE.height - PAGE.top * 2;
  const pages: string[][] = [[]];
  let y = 0;
  blocks.forEach((block, i) => {
    const needed = block.height + (block.keepWithNext ? blocks[i + 1]?.height ?? 0 : 0);
    if (y > 0 && y + needed > room) {
      pages.push([]);
      y = 0;
    }
    pages[pages.length - 1].push(block.svg.replace('<svg ', `<svg x="${PAGE.side.toFixed(2)}" y="${(PAGE.top + y).toFixed(2)}" overflow="visible" `));
    y += block.height;
  });
  const foot = (x: number, anchor: string, value: string) =>
    `<text x="${x.toFixed(2)}" y="${(PAGE.height - PAGE.top * 0.55).toFixed(2)}" text-anchor="${anchor}" font-size="11" font-family="${PRINT_FONTS.text}" fill="#5f646d">${value}</text>`;
  return pages.map((page, i) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE.width.toFixed(2)} ${PAGE.height.toFixed(2)}" width="210mm" height="297mm">${page.join('')}${
    foot(PAGE.side, 'start', 'Melodify')}${foot(PAGE.width - PAGE.side, 'end', `${i + 1} / ${pages.length}`)}</svg>`);
}

/** The same pages as one HTML document, for the print dialog and for devices that cannot make the PDF. */
export function exportPrintableA4Html(
  sheet: BridgeSheet,
  project: StudioProject,
  mode: PdfPrintMode,
  title = project.title,
): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="${getV13State().prefs.lang}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title>
<style>
  /* No page margin: the pages carry their own, and browsers then leave out their date and address lines. */
  @page { size: A4; margin: 0; }
  body { background: #fff; margin: 0; }
  body > svg { display: block; margin: 0 auto; max-width: 100%; break-after: page; }
  body > svg:last-child { break-after: auto; }
</style>
</head>
<body>
${scorePages(sheet, project, mode).join('\n')}
</body>
</html>`;
}
