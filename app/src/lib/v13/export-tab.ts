/**
 * Melody Studio v1.3 — Universal TAB Text, 8-Room Thai Table & Printable A4 HTML Exporters
 *
 * Pure TypeScript (zero DOM required for generation). Supports 3 print/PDF modes:
 * - 'tab_only'   : แท็บสากลล้วน (Guitar Pro)
 * - 'tab_thai'   : แท็บสากล + โน้ตไทย
 * - 'thai_8room' : ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน พร้อมเลขหน้า 1/N
 */
import { buildThai8RoomGrid, formatThaiOctave, type BridgeSheet } from '@/lib/v13/score-bridge';
import type { PdfPrintMode, StudioProject } from '@/types/v13';

export interface TabTextExportOptions {
  includeThai?: boolean;
  include8Room?: boolean;
}

/** Export standard ASCII TAB + Thai 8-room notation as plain text (.txt). */
export function exportSheetToTabText(
  sheet: BridgeSheet,
  project: Pick<StudioProject, 'title' | 'bpm' | 'instrument' | 'strings'>,
  opts?: TabTextExportOptions,
): string {
  const includeThai = opts?.includeThai ?? true;
  const include8Room = opts?.include8Room ?? true;
  const nStrings = Math.max(3, Math.min(6, project.strings ?? (project.instrument === 'guitar' ? 6 : 3)));
  const header = [
    `${project.title || 'Melodify Score'}`,
    `Instrument: ${project.instrument} (${nStrings} strings) | BPM: ${project.bpm || 'Free-Time'}`,
    '='.repeat(64),
    '',
  ];

  // ASCII TAB chunked 12 notes per line
  const tabLines: string[] = ['[GUITAR PRO TAB]'];
  for (let start = 0; start < sheet.notes.length; start += 12) {
    const slice = sheet.notes.slice(start, start + 12);
    if (includeThai) {
      const thaiRow = slice.map((n) => formatThaiOctave(n.syllable, n.octave).padEnd(4, ' ')).join('');
      tabLines.push(`    ${thaiRow}`);
    }
    for (let s = 1; s <= nStrings; s++) {
      const cells = slice
        .map((n) => {
          const val = (n.string ?? 1) === s ? String(n.fret ?? 0) : '-';
          return val.padEnd(4, '-');
        })
        .join('');
      tabLines.push(`S${s}|-${cells}|`);
    }
    tabLines.push('');
  }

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
    <h2>${mode === 'tab_thai' ? 'แท็บสากล + โน้ตไทย' : 'แท็บสากลล้วน (Guitar Pro)'}</h2>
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
