/**
 * Melody Studio v1.3 — Universal TAB Text, 8-Room Thai Table & Printable A4 HTML Exporters
 *
 * Pure TypeScript (zero DOM required for generation). Supports 3 print/PDF modes:
 * - 'tab_only'   : แท็บสากลล้วน
 * - 'tab_thai'   : แท็บสากล + โน้ตไทย
 * - 'thai_8room' : ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน พร้อมเลขหน้า 1/N
 */
import { buildThai8RoomGrid, formatThaiOctave, resolveTuning, type BridgeSheet } from '@/lib/v13/score-bridge';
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
const LEGEND: Record<string, string> = {
  h: 'h = ตบสาย (hammer-on)',
  p: 'p = เกี่ยวสาย (pull-off)',
  '~': '~ = สั่นสาย (vibrato)',
  '?': '? = ไม่มีช่องที่ให้เสียงนี้ (อยู่ระหว่างช่องพิณหรือนอกคอ) ต้องแก้โน้ต',
};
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
    `${guitar ? 'กีตาร์' : 'พิณ'} ${open.length} สาย · ${project.bpm ? `${project.bpm} BPM · 4/4` : 'Free-Time'}`,
    `ตั้งสาย (Tuning): ${open.map((midi, i) => `${i + 1}=${noteName(midi)}`).join('  ')}`,
    ...(guitar && project.capo ? [`Capo ${project.capo}`] : []),
    '='.repeat(64),
    '',
  ];

  // Bars of columns; a column holds the notes that start together (an empty beat cell = one rest slot).
  const byOnset = (idx: number[]) => {
    if (!idx.length) return [[]];
    const groups = new Map<number, number[]>();
    for (const i of idx) groups.set(sheet.notes[i]?.start_ms ?? 0, [...(groups.get(sheet.notes[i]?.start_ms ?? 0) ?? []), i]);
    return [...groups.values()];
  };
  const bars: number[][][] = sheet.bars
    ? sheet.bars.map((bar) => bar.cells.flatMap((cell) => byOnset(cell.notes)))
    : (sheet.lines ?? [sheet.notes.map((_, i) => i)]).map((line) => line.map((i) => [i]));
  const used = new Set<string>();
  const renderBar = (columns: number[][]) => {
    const cols = columns.map((noteIdx) => {
      const notes = noteIdx.map((i) => sheet.notes[i]).filter(Boolean);
      const frets = open.map((_, s) => {
        const n = notes.find((x) => x.string === s + 1);
        if (!n) return '';
        const fret = n.fret === null ? '?' : String(n.fret);
        if (n.fret === null) used.add('?');
        if (n.tag) used.add(n.tag);
        return fret + (n.tag ?? '');
      });
      const thai = notes.map((n) => formatThaiOctave(n.syllable, n.octave)).join('');
      const width = Math.max(2, ...frets.map((t) => t.length + 1), includeThai ? visibleWidth(thai) + 1 : 0);
      return { frets, thai, width };
    });
    return {
      thai: cols.map((c) => padTo(c.thai, c.width)).join(''),
      strings: open.map((_, s) => cols.map((c) => padTo(c.frets[s], c.width, '-')).join('')),
    };
  };
  const tabLines: string[] = ['[TAB]'];
  let row: ReturnType<typeof renderBar>[] = [];
  const flush = () => {
    if (!row.length) return;
    if (includeThai) tabLines.push(`${' '.repeat(labelWidth + 2)}${row.map((b) => `${b.thai} `).join('')}`);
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
    'สาย 1 = สายเสียงสูงสุด อยู่บรรทัดบนสุด · ตัวเลข = ช่อง (0 = สายเปล่า)',
    ...Object.keys(LEGEND).filter((k) => used.has(k)).map((k) => LEGEND[k]),
    '',
  );

  // Standard 8-room Thai table
  const thaiSection: string[] = [];
  if (include8Room) {
    const grid = buildThai8RoomGrid(sheet);
    thaiSection.push('[ตารางโน้ตไทย 8 ห้องมาตรฐาน]');
    grid.forEach((row, rIdx) => {
      const rooms = row.map((rm) => rm.tokens.map((t) => t.text).join('')).join(' | ');
      thaiSection.push(`${String(rIdx + 1).padStart(2, '0')} | ${rooms} |`);
    });
  }

  return [...header, ...tabLines, ...thaiSection, ''].join('\n');
}

/** Export printable A4 HTML document with 3 modes and 1/N page footer for Web print / PDF. */
export function exportPrintableA4Html(
  sheet: BridgeSheet,
  project: StudioProject,
  mode: PdfPrintMode,
): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const grid = buildThai8RoomGrid(sheet);

  const thaiTableHtml = `
    <h2>ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน</h2>
    <table class="thai-grid">
      <thead><tr><th>แถว</th>${Array.from({ length: 8 }, (_, i) => `<th>ห้อง ${i + 1}</th>`).join('')}</tr></thead>
      <tbody>
        ${grid
          .map(
            (row, rIdx) =>
              `<tr><td class="rn">${rIdx + 1}</td>${row
                .map((rm) => `<td>${rm.tokens.map((t) => esc(t.text)).join(' ')}</td>`)
                .join('')}</tr>`,
          )
          .join('')}
      </tbody>
    </table>`;

  const tabText =
    mode === 'tab_only'
      ? exportSheetToTabText(sheet, project, { includeThai: false, include8Room: false })
      : exportSheetToTabText(sheet, project, { includeThai: true, include8Room: false });

  const tabPreHtml = `
    <h2>${mode === 'tab_thai' ? 'แท็บสากล + โน้ตไทย' : 'แท็บสากลล้วน'}</h2>
    <pre class="tab-pre">${esc(tabText)}</pre>`;

  const bodyContent =
    mode === 'thai_8room' ? thaiTableHtml : mode === 'tab_thai' ? `${tabPreHtml}${thaiTableHtml}` : tabPreHtml;

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8"/>
<title>${esc(project.title)}</title>
<style>
  @page { size: A4; margin: 16mm; @bottom-right { content: counter(page) " / " counter(pages); font-size: 10pt; } }
  body { font-family: 'Noto Sans Thai Looped', 'Noto Sans Thai', 'TH Sarabun New', sans-serif; color: #111; background: #fff; margin: 0; padding: 16px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { color: #555; font-size: 12px; margin-bottom: 14px; }
  h2 { font-size: 15px; margin: 14px 0 8px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }
  table.thai-grid { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.thai-grid th, table.thai-grid td { border: 1px solid #334155; padding: 5px 4px; text-align: center; }
  table.thai-grid th, table.thai-grid td.rn { background: #f1f5f9; font-weight: 700; }
  pre.tab-pre { font-family: 'JetBrains Mono', monospace; font-size: 12px; line-height: 1.5; white-space: pre-wrap; }
</style>
</head>
<body>
  <h1>${esc(project.title)}</h1>
  <div class="meta">${esc(project.instrument)} · ${project.bpm ? `${project.bpm} BPM` : 'Free-Time'} · Melodify Studio v1.3</div>
  ${bodyContent}
</body>
</html>`;
}
