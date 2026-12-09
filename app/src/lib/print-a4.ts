/**
 * Print / PDF on A4 (ported from web/src/export.ts + print.css). Builds one self-contained HTML
 * document and hands it to expo-print: Android shows the system dialog (Save as PDF), web opens
 * the browser print. Layouts: "tab" | "tab-thai" | "thai-grid". All user text is escaped.
 */
import { fretLabel, type Note } from './music';
import { buildThaiRooms, repeatedRows, thaiNoteText, thaiRows, type ThaiRoom } from './thai-grid';

export type PrintLayout = 'tab' | 'tab-thai' | 'thai-grid';

export const PRINT_LAYOUTS: { key: PrintLayout; label: string }[] = [
  { key: 'tab', label: 'แท็บ' },
  { key: 'tab-thai', label: 'แท็บ + โน้ตไทย' },
  { key: 'thai-grid', label: 'ตารางโน้ตไทย' },
];

export type PrintOptions = {
  title: string;
  subtitle?: string;
  bpm: number;
  /** e.g. "พิณ" / "กีตาร์" */
  instrumentName?: string;
  /** e.g. "ลายใหญ่ ด = C4" or capo text */
  tuning?: string;
  notes: readonly Note[];
  strings: number;
  totalBeats: number;
  layout: PrintLayout;
};

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const BARS_PER_ROW = 4;
const BEATS_PER_BAR = 4;
const ROW_BEATS = BARS_PER_ROW * BEATS_PER_BAR;
const W = 720;
const PAD = 14;
const LINE_GAP = 16;

/** One TAB row (4 bars) as SVG: string lines, fret numbers, optional Thai syllables underneath. */
function tabRowSvg(notes: readonly Note[], rowIdx: number, strings: number, thai: boolean): string {
  const top = 12;
  const h = top + (strings - 1) * LINE_GAP + 12 + (thai ? 18 : 0);
  const x0 = PAD;
  const span = W - PAD * 2;
  const xOf = (beat: number) => x0 + (beat / ROW_BEATS) * span;
  const yOf = (s: number) => top + (Math.min(Math.max(1, s), strings) - 1) * LINE_GAP;
  const bottom = top + (strings - 1) * LINE_GAP;
  let g = '';
  for (let s = 1; s <= strings; s++) g += `<line x1="${x0}" y1="${yOf(s)}" x2="${W - PAD}" y2="${yOf(s)}" class="str"/>`;
  for (let b = 0; b <= BARS_PER_ROW; b++) {
    const x = xOf(b * BEATS_PER_BAR);
    g += `<line x1="${x}" y1="${top}" x2="${x}" y2="${bottom}" class="bar"/>`;
  }
  g += `<text x="${x0 - 2}" y="${top - 3}" class="barno">${rowIdx * BARS_PER_ROW + 1}</text>`;
  for (const n of notes) {
    const local = n.beat - rowIdx * ROW_BEATS;
    if (local < -1e-6 || local >= ROW_BEATS - 1e-6) continue;
    const x = xOf(local) + 3;
    const y = yOf(n.s);
    const label = escapeHtml(fretLabel(n.midi, n.s));
    g += `<rect x="${x - 2}" y="${y - 7}" width="${6 + label.length * 5}" height="13" class="bg"/>`;
    g += `<text x="${x}" y="${y + 4}" class="fret${n.tag ? ' tg' : ''}">${label}</text>`;
    if (thai) g += `<text x="${x}" y="${bottom + 24}" class="syl">${escapeHtml(thaiNoteText(n))}</text>`;
  }
  return `<svg class="tabrow" viewBox="0 0 ${W} ${h}" width="100%" xmlns="http://www.w3.org/2000/svg">${g}</svg>`;
}

function tabHtml(o: PrintOptions, thai: boolean): string {
  const last = o.notes.reduce((m, n) => Math.max(m, n.beat), 0);
  const beats = Math.max(o.totalBeats, Math.floor(last) + 1, ROW_BEATS);
  const rows = Math.ceil(beats / ROW_BEATS - 1e-6);
  let html = '<div class="tabrows">';
  for (let r = 0; r < rows; r++) html += tabRowSvg(o.notes, r, Math.max(1, o.strings), thai);
  return html + '</div>';
}

function thaiGridHtml(rooms: readonly ThaiRoom[]): string {
  const repeats = repeatedRows(rooms);
  let html = '<div class="thai-std-table">';
  thaiRows(rooms).forEach((row, r) => {
    html += `<div class="thai-std-row${repeats[r] ? ' is-repeat' : ''}">`;
    row.forEach((room, c) => {
      const open = repeats[r] && c === 0 ? '<span class="thai-rep">(</span>' : '';
      const close = repeats[r] && c === row.length - 1 ? '<span class="thai-rep">)</span><span class="thai-rep-badge">ซ้ำ</span>' : '';
      const inner = room.tokens
        .map((t) => `<span class="thai-sub${t.noteId === null ? ' is-dot' : ''}">${escapeHtml(t.text)}</span>`)
        .join('');
      html += `<div class="thai-std-cell${room.tokens.length > 4 ? ' is-dense' : ''}">${open}${inner}${close}</div>`;
    });
    html += '</div>';
  });
  return html + '</div>';
}

const CSS = `
@page { size: A4 portrait; margin: 14mm 12mm;
  @bottom-right { content: counter(page) "/" counter(pages); font: 9pt "Noto Sans Thai", sans-serif; color: #555; } }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: "Noto Sans Thai", "Leelawadee UI", Tahoma, sans-serif; font-size: 11pt; }
.tabdoc { width: 100%; }
.tabhead h1 { font-size: 18pt; margin: 0 0 2mm; }
.tabhead p { margin: 0 0 1mm; color: #333; font-size: 10pt; }
.tabhead { margin-bottom: 4mm; border-bottom: 0.4mm solid #000; padding-bottom: 2mm; }
.pagenote { display: none; }
.tabrows > svg.tabrow { display: block; margin: 0 0 4mm; break-inside: avoid; page-break-inside: avoid; }
.tabrow .str { stroke: #777; stroke-width: 0.8; }
.tabrow .bar { stroke: #000; stroke-width: 1; }
.tabrow .bg { fill: #fff; }
.tabrow .fret { font: 600 11px "Noto Sans Thai", sans-serif; fill: #000; }
.tabrow .fret.tg { text-decoration: underline; }
.tabrow .syl { font: 11px "Noto Sans Thai", sans-serif; fill: #222; }
.tabrow .barno { font: 8px sans-serif; fill: #666; }
.thai-std-table { width: 100%; border: 0.4mm solid #000; margin: 3mm 0; }
.thai-std-row { display: flex; border-bottom: 0.3mm solid #777; break-inside: avoid; page-break-inside: avoid; }
.thai-std-row:last-child { border-bottom: 0; }
.thai-std-cell { flex: 1 1 0; display: flex; justify-content: space-around; align-items: center; padding: 2.2mm 1.6mm; border-right: 0.3mm solid #777; font-size: 12.5pt; }
.thai-std-cell:last-child { border-right: 0; }
.thai-std-cell.is-dense { font-size: 10.5pt; }
.thai-sub { min-width: 3.2mm; text-align: center; }
.thai-sub.is-dot { color: #777; }
.thai-rep, .thai-rep-badge { font-size: 9pt; }
.thai-rep-badge { margin-left: 1mm; border: 0.2mm solid #777; padding: 0 1mm; }
`;

/** Complete A4 HTML document for the chosen layout. */
export function buildPrintHtml(o: PrintOptions): string {
  const meta = [o.instrumentName, `♩ ${Math.round(o.bpm)} BPM`, o.tuning, o.subtitle].filter(Boolean).map((s) => escapeHtml(String(s)));
  let body = '';
  if (o.layout === 'thai-grid') body = thaiGridHtml(buildThaiRooms(o.notes, o.totalBeats));
  else body = tabHtml(o, o.layout === 'tab-thai');
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${escapeHtml(o.title)}</title>`
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${CSS}</style></head>`
    + `<body><div class="tabdoc print-light layout-${o.layout}">`
    + `<div class="tabhead"><h1>${escapeHtml(o.title)}</h1><p>${meta.join(' · ')}</p></div>${body}</div></body></html>`;
}

/** Opens the system print dialog (Save as PDF on Android, browser print on web). expo-print is loaded lazily. */
export async function printScore(o: PrintOptions): Promise<void> {
  const Print = await import('expo-print');
  await Print.printAsync({ html: buildPrintHtml(o) });
}
