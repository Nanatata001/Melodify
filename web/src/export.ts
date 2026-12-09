/**
 * Export the sheet the user sees (after edits, offset, BPM/Free-Time, position mode):
 * plain text, an A4 print layout (browser "Save as PDF"), and Word .docx.
 */
import type { MappedNote, Sheet } from "./notemapper/mapper";
import { sheetToText, SOLFEGE } from "./notemapper/mapper";
import { buildThaiRooms, thaiGridHtml, thaiOctaveText } from "./v13/thai-grid";
import type { CompositionItem } from "./v13/types";
import { midiToName } from "./notemapper/pitch";
import { octaveDots, renderSheet, type PosMode } from "./sheetview";
import { renderTabHeader, renderTabSheet } from "./tabsheet";
import type { Paragraph as DocParagraph, Table as DocTable, TableCell as DocTableCell, TableRow as DocTableRow } from "docx";

export interface ExportDoc {
  title: string;
  instrument: string; // Thai display names
  lai: string;
  tuning: string;
  offset: number;
  pos: PosMode;
  strings: number;
  tuningNotes?: string[]; // open strings, string 1 first, e.g. ["E4", "A3", "E3"]
  sheet: Sheet;
}

export const LEGEND = "จุดบน = สูงขึ้นหนึ่งอ็อกเทฟ · จุดล่าง = ต่ำลงหนึ่งอ็อกเทฟ · - = ลากเสียง · (h) ตีขึ้น · (p) ดึงลง · (s) สไลด์ · (~) สั่นสาย · > เน้นเสียง";

export function doName(sheet: Sheet) {
  return midiToName(sheet.doMidi).replace(/-?\d+$/, "");
}

export function metaLine(d: ExportDoc): string {
  const off = d.offset ? ` (เลื่อนคีย์ ${d.offset > 0 ? "+" : ""}${d.offset})` : "";
  return [
    d.instrument,
    d.lai,
    `ตั้งสาย ${d.tuning}`,
    `ด = ${doName(d.sheet)}${off}`,
    d.sheet.bpm ? `${d.sheet.bpm} BPM` : "Free-Time",
  ].join(" · ");
}

export function safeFilename(title: string) {
  return title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "melodify";
}

// ------------------------------------------------------------ text

export function toText(d: ExportDoc): string {
  const lines = [d.title, metaLine(d), "", sheetToText(d.sheet, d.pos !== "none"), "", "' = สูงขึ้นหนึ่งอ็อกเทฟ (จุดบน) · , = ต่ำลงหนึ่งอ็อกเทฟ (จุดล่าง) · - = ลากเสียง"];
  if (d.pos !== "none") lines.push("[สาย/ช่อง] สาย 1 = สายเสียงสูงสุด ช่อง 0 = สายเปล่า");
  return lines.join("\n").replace(/\r?\n/g, "\r\n") + "\r\n"; // Windows line endings for Notepad
}

// ------------------------------------------------------------ layout shared by print and docx

const MAX_SLOTS = 28; // more columns than this and Thai syllables collide on A4 portrait

/** Columns a bar needs: one per note, one for each empty (held) beat. */
export function barSlots(sheet: Sheet, bar: number): number {
  return sheet.bars![bar].cells.reduce((n, c) => n + Math.max(1, c.notes.length), 0);
}

/** Group bars into printed rows: up to 4 bars per row, fewer when the bars are dense. */
export function barRows(sheet: Sheet): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let slots = 0;
  (sheet.bars ?? []).forEach((_, b) => {
    const n = barSlots(sheet, b);
    if (cur.length && (cur.length >= 4 || slots + n > MAX_SLOTS)) {
      rows.push(cur);
      cur = [];
      slots = 0;
    }
    cur.push(b);
    slots += n;
  });
  if (cur.length) rows.push(cur);
  return rows;
}

// ------------------------------------------------------------ print (PDF)

const GUITAR_STANDARD = ["E4", "B3", "G3", "D3", "A2", "E2"]; // string 1 first

/** Header lines of the document-style page: instrument/lai/key, then tempo and tuning like a tab book. */
export function docHeadLines(d: ExportDoc): string[] {
  const off = d.offset ? ` (เลื่อนคีย์ ${d.offset > 0 ? "+" : ""}${d.offset})` : "";
  const notes = d.tuningNotes ?? [];
  const standard = notes.length === GUITAR_STANDARD.length && notes.every((n, i) => n === GUITAR_STANDARD[i]);
  const tuning = standard ? "Standard tuning" : notes.length ? `ตั้งสาย ${d.tuning}: ${notes.join(" ")}` : `ตั้งสาย ${d.tuning}`;
  return [`${d.instrument} · ${d.lai} · ด = ${doName(d.sheet)}${off}`, `${d.sheet.bpm ? `♩ = ${d.sheet.bpm}` : "Free-Time"} · ${tuning}`];
}

/**
 * Document-style sheet (title block, Thai notes over a TAB staff, rhythm), used by the PDF export
 * and by the "แผ่นโน้ตแบบเอกสาร" view.
 */
export function renderDoc(root: HTMLElement, d: ExportDoc, opts: { print?: boolean; selected?: number | null; barsPerRow?: number; firstRowLabel?: string; tabOnly?: boolean } = {}) {
  root.replaceChildren();
  root.classList.add("tabdoc");
  const tabOpts = {
    strings: d.strings,
    staff: d.pos !== "none",
    tabOnly: opts.tabOnly,
    print: opts.print,
    selected: opts.selected,
    barsPerRow: opts.barsPerRow,
    firstRowLabel: opts.firstRowLabel ?? d.instrument,
  };
  const rows = renderTabSheet(d.sheet, tabOpts as Parameters<typeof renderTabSheet>[1]);
  const body = document.createElement("div");
  body.className = "tabrows";
  body.append(...rows);
  const legend = document.createElement("p");
  legend.className = "plegend";
  legend.textContent =
    "จุดบน/ล่าง = สูง/ต่ำหนึ่งอ็อกเทฟ · - = ลากเสียง · H ตีขึ้น · P ดึงลง · S สไลด์ · ~ สั่นสาย · > เน้นเสียง · เลขใต้คานโน้ต (3, 6 …) = จำนวนโน้ตในจังหวะเดียว" +
    (d.pos !== "none" ? " · ตัวเลขบนเส้น = ช่องที่กด (เส้นบนสุด = สาย 1 เสียงสูงสุด, 0 = สายเปล่า)" : "");
  root.append(renderTabHeader(d.title, docHeadLines(d)), body, legend);
}

/**
 * What goes on the A4 page:
 * - "tab": international TAB only (no Thai syllables)
 * - "tab-thai": Thai syllables over the TAB staff (default)
 * - "thai-grid": the Thai 8-room table (ด ร ม ฟ ซ ล ท), like a printed ลายพิณ / กลอนลำ sheet
 */
export type PrintLayout = "tab" | "tab-thai" | "thai-grid";
export const PRINT_LAYOUTS: readonly PrintLayout[] = ["tab", "tab-thai", "thai-grid"];

export interface PrintOptions {
  theme: "light" | "dark";
  thaiNotes: boolean; // show the Thai solfege row ("tab-thai" only)
  barsPerRow?: number; // default 4
  layout: PrintLayout;
  /** Composition items, for the Thai table of an unbarred (manual) score. */
  items?: readonly CompositionItem[];
}

export const THAI_GRID_LEGEND =
  "1 ห้อง = 1 จังหวะ (4 ช่องย่อย) · . = เว้น/ลากเสียง · ํ บน = สูงขึ้นหนึ่งอ็อกเทฟ · ฺ ล่าง = ต่ำลงหนึ่งอ็อกเทฟ · # = ชาร์ป · ( … ) ซ้ำ = ท่อนซ้ำแถวก่อนหน้า · ตัวเลขมุมห้อง = จำนวนโน้ตในจังหวะเดียว";

/** Fill the print-only container (classes print-light/print-dark, no-thai, layout-*; see print.css). The caller then runs window.print(). */
export function renderPrint(root: HTMLElement, d: ExportDoc, opts: Partial<PrintOptions> = {}) {
  const o: PrintOptions = { theme: "light", thaiNotes: true, barsPerRow: 4, layout: "tab-thai", ...opts };
  root.classList.remove("print-light", "print-dark", "no-thai", ...PRINT_LAYOUTS.map((l) => `layout-${l}`));
  root.classList.add(o.theme === "dark" ? "print-dark" : "print-light", `layout-${o.layout}`);
  if (o.layout === "tab-thai" && !o.thaiNotes) root.classList.add("no-thai");
  if (o.layout === "thai-grid") {
    renderThaiGridDoc(root, d, o.items ?? []);
    return;
  }
  renderDoc(root, d, { print: true, barsPerRow: o.barsPerRow, tabOnly: o.layout === "tab" });
}

/** Title block + the Thai 8-room table + its legend (print layout "thai-grid"). */
export function renderThaiGridDoc(root: HTMLElement, d: ExportDoc, items: readonly CompositionItem[]) {
  root.replaceChildren();
  root.classList.add("tabdoc");
  const grid = document.createElement("div");
  grid.className = "thai-grid-wrap print-thai-grid";
  grid.innerHTML = thaiGridHtml(buildThaiRooms(items, d.sheet, (midi) => thaiFromSheet(d.sheet, midi)), { interactive: false });
  const legend = document.createElement("p");
  legend.className = "plegend";
  legend.textContent = THAI_GRID_LEGEND;
  root.append(renderTabHeader(d.title, docHeadLines(d)), grid, legend);
}

/** Thai syllable (relative to the sheet's ด) with its octave mark, for notes that come without a sheet note. */
export function thaiFromSheet(sheet: Sheet, midi: number): string {
  const rel = Math.round(midi) - sheet.doMidi;
  const octave = Math.floor(rel / 12);
  return thaiOctaveText(SOLFEGE[((rel % 12) + 12) % 12], octave);
}

/** The previous table-style print layout (kept for reference and tests). */
export function renderPrintTable(root: HTMLElement, d: ExportDoc) {
  root.replaceChildren();
  const h = document.createElement("h1");
  h.textContent = d.title;
  const meta = document.createElement("p");
  meta.className = "pmeta";
  meta.textContent = metaLine(d);
  const sheet = document.createElement("div");
  sheet.className = "sheet";
  renderSheet(sheet, d.sheet, { pos: d.pos, strings: d.strings, print: true });
  if (d.sheet.bars) {
    // regroup bars into rows; a bar's width follows how many notes it holds
    const bars = [...sheet.querySelectorAll<HTMLElement>(":scope > .bar")];
    const rows = barRows(d.sheet).map((idx) => {
      const row = document.createElement("div");
      row.className = "prow";
      for (const b of idx) {
        bars[b].style.flex = `${barSlots(d.sheet, b)} 1 0`;
        row.appendChild(bars[b]);
      }
      // a short last row keeps the same column width as full rows
      const used = idx.reduce((n, b) => n + barSlots(d.sheet, b), 0);
      if (idx.length < 4 && used < 16) {
        const pad = document.createElement("div");
        pad.style.flex = `${16 - used} 1 0`;
        row.appendChild(pad);
      }
      return row;
    });
    sheet.replaceChildren(...rows);
    sheet.classList.add("rows");
  }
  const legend = document.createElement("p");
  legend.className = "plegend";
  legend.textContent = LEGEND + (d.pos !== "none" ? " · ตัวเลขใต้โน้ต = สาย/ช่อง (สาย 1 = สายเสียงสูงสุด)" : "");
  root.append(h, meta, sheet, legend);
}

// ------------------------------------------------------------ docx

/** One column of the Word table: a note, or a rest ("-") for an empty beat. */
export interface Slot {
  note: MappedNote | null;
  barStart: boolean;
  beatStart: boolean;
}

/** The sheet as printed lines of slots (same rows as the print layout). */
export function docLines(sheet: Sheet): Slot[][] {
  if (!sheet.bars) {
    return (sheet.lines ?? []).map((l) => l.map((i) => ({ note: sheet.notes[i], barStart: false, beatStart: false })));
  }
  const bars = sheet.bars.map((bar) =>
    bar.cells.flatMap<Slot>((cell, c) =>
      cell.notes.length
        ? cell.notes.map((i, k) => ({ note: sheet.notes[i], barStart: c === 0 && k === 0, beatStart: k === 0 }))
        : [{ note: null, barStart: c === 0, beatStart: true }],
    ),
  );
  return barRows(sheet).map((row) => row.flatMap((b) => bars[b]));
}

export const DOCX_FONT = "TH Sarabun New";

export async function toDocx(d: ExportDoc, font = DOCX_FONT): Promise<Blob> {
  const { Packer } = await import("docx");
  return Packer.toBlob(await buildDocx(d, font));
}

export async function buildDocx(d: ExportDoc, font = DOCX_FONT) {
  const docx = await import("docx");
  const { AlignmentType, BorderStyle, Document, LineRuleType, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType, VerticalAlign } = docx;

  const PAGE_W = 11906; // A4 portrait, twips
  const MARGIN = 720; // 0.5 inch
  const W = PAGE_W - 2 * MARGIN;
  const LABEL_W = d.pos === "tab" ? 420 : 0;
  const pt = (p: number) => p * 2; // docx sizes are half-points
  const fonts = { ascii: font, hAnsi: font, cs: font, eastAsia: font };
  const thai = { value: "th-TH", bidirectional: "th-TH" };
  const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const BAR = { style: BorderStyle.SINGLE, size: 12, color: "000000" };
  const BEAT = { style: BorderStyle.DOTTED, size: 4, color: "A0A0A0" };
  const STRING = { style: BorderStyle.SINGLE, size: 4, color: "808080" };

  const para = (text: string, size: number, opts: { bold?: boolean; exact?: number; color?: string; align?: "left" | "center" } = {}) =>
    new Paragraph({
      alignment: opts.align === "left" ? AlignmentType.LEFT : AlignmentType.CENTER,
      spacing: { before: 0, after: 0, ...(opts.exact ? { line: opts.exact, lineRule: LineRuleType.EXACT } : {}) },
      children: [new TextRun({ text, size: pt(size), bold: opts.bold, color: opts.color, font: fonts, language: thai })],
    });

  const hasTags = d.sheet.notes.some((n) => n.tag || n.accent);
  const lines = docLines(d.sheet);

  const table = (slots: Slot[]) => {
    const slotW = Math.floor((W - LABEL_W) / Math.max(slots.length, d.sheet.bars ? 16 : 12));
    const lastOfBar = (k: number) => k === slots.length - 1 || slots[k + 1].barStart;
    const cell = (k: number, content: DocParagraph, extra: { top?: typeof STRING; bottom?: typeof STRING } = {}) => {
      const s = slots[k];
      return new TableCell({
        width: { size: slotW, type: WidthType.DXA },
        margins: { top: 0, bottom: 0, left: 15, right: 15 },
        verticalAlign: VerticalAlign.CENTER,
        borders: {
          left: s.barStart ? BAR : s.beatStart && d.sheet.bars && k > 0 ? BEAT : NONE,
          right: d.sheet.bars && lastOfBar(k) ? BAR : NONE,
          top: extra.top ?? NONE,
          bottom: extra.bottom ?? NONE,
        },
        children: [content],
      });
    };
    const label = (text: string, extra: { top?: typeof STRING; bottom?: typeof STRING } = {}) =>
      new TableCell({
        width: { size: LABEL_W, type: WidthType.DXA },
        margins: { top: 0, bottom: 0, left: 0, right: 40 },
        verticalAlign: VerticalAlign.CENTER,
        borders: { left: NONE, right: NONE, top: extra.top ?? NONE, bottom: extra.bottom ?? NONE },
        children: [para(text, 9, { color: "606060" })],
      });
    const mkRow = (cells: DocTableCell[]) => new TableRow({ cantSplit: true, children: cells });
    const withLabel = (cells: DocTableCell[], text = "", extra = {}) => (LABEL_W ? [label(text, extra), ...cells] : cells);

    const rows: DocTableRow[] = [];
    // octave dots above, syllable, dots below: three tight rows so the dots sit on the note
    rows.push(mkRow(withLabel(slots.map((s, k) => cell(k, para(s.note ? octaveDots(s.note.octave)[0] : "", 9, { bold: true, exact: 150 }))))));
    rows.push(
      mkRow(
        withLabel(
          // exact line height keeps the dots tight against the syllable (syllables have no vowels to clip)
          slots.map((s, k) => cell(k, para(s.note ? s.note.syllable : "-", 16, { bold: !!s.note, exact: 400, color: s.note ? undefined : "808080" }))),
        ),
      ),
    );
    rows.push(mkRow(withLabel(slots.map((s, k) => cell(k, para(s.note ? octaveDots(s.note.octave)[1] : "", 9, { bold: true, exact: 150 }))))));
    if (hasTags) rows.push(mkRow(withLabel(slots.map((s, k) => cell(k, para(s.note ? `${s.note.accent ? ">" : ""}${s.note.tag ? `(${s.note.tag})` : ""}` : "", 10))))));
    if (d.pos === "text") {
      rows.push(mkRow(slots.map((s, k) => cell(k, para(s.note ? (s.note.string ? `${s.note.string}/${s.note.fret}` : "×") : "", 10, { color: "404040" })))));
    }
    if (d.pos === "tab") {
      for (let st = 1; st <= d.strings; st++) {
        const edge = { top: STRING, bottom: st === d.strings ? STRING : undefined };
        rows.push(
          mkRow(
            withLabel(
              slots.map((s, k) => cell(k, para(s.note?.string === st ? String(s.note.fret) : "", 10, { bold: true }), edge)),
              String(st),
              edge,
            ),
          ),
        );
      }
    }
    return new Table({
      layout: TableLayoutType.FIXED,
      width: { size: LABEL_W + slotW * slots.length, type: WidthType.DXA },
      columnWidths: [...(LABEL_W ? [LABEL_W] : []), ...slots.map(() => slotW)],
      borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
      rows,
    });
  };

  const children: (DocParagraph | DocTable)[] = [
    para(d.title, 22, { bold: true, align: "left" }),
    para(metaLine(d), 14, { align: "left", color: "404040" }),
    para("", 8),
  ];
  for (const slots of lines) {
    children.push(table(slots), para("", 8));
  }
  children.push(para(LEGEND, 12, { align: "left", color: "606060" }));
  if (d.pos !== "none") children.push(para("ตัวเลขใต้โน้ต = สาย/ช่อง · สาย 1 = สายเสียงสูงสุด · ช่อง 0 = สายเปล่า", 12, { align: "left", color: "606060" }));

  return new Document({
    creator: "Melodify",
    title: d.title,
    styles: { default: { document: { run: { font: fonts, size: pt(16), language: thai } } } },
    sections: [
      {
        properties: { page: { size: { width: PAGE_W, height: 16838 }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
        children,
      },
    ],
  });
}

// ------------------------------------------------------------ download

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
