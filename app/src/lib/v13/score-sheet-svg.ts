/**
 * The printed score sheet as SVG blocks, shared by the A4 export and its in-app preview.
 *
 * Guitar conventions: string 1 on top, TAB clef, frets on the lines, stems and beams below, H/P slurs,
 * chord names above, final double bar, and a legend of only the symbols used.
 * Phin conventions (teachers' sheets): tuning written low to high in Thai letters (มฺ ลฺ ม), 8 rooms of
 * 4 per row, "-" for an empty beat, row number outside the frame, dot above = high, dot below = low.
 */
import { timeEditorItems } from '@/components/v13/score/editor-items';
import { currentText as t } from '@/lib/v13/i18n';
import { MELODY_LOGO_ART } from '@/lib/v13/melody-logo-art';
import { PHIN_BODY_ART, PHIN_HEAD_ART } from '@/lib/v13/phin-art';
import { buildThai8RoomGrid, formatThaiOctave, noteToThai, resolveTuning, writtenStrings, type BridgeMappedNote, type BridgeSheet } from '@/lib/v13/score-bridge';
import type { CompositionItem, PdfPrintMode, StudioProject } from '@/types/v13';

export interface SheetBlock { svg: string; width: number; height: number; keepWithNext?: boolean }
export interface SheetFonts { text: string; bold: string }

type NoteItem = Extract<CompositionItem, { type: 'note' }>;
/** `tied`: the same notes held on, across a barline or past the longest single note value. */
type Column = { slot: number; value: number; notes: BridgeMappedNote[]; items: (NoteItem | undefined)[]; tied: boolean };
type Rest = { slot: number; value: number };
type Bar = { index: number; columns: Column[]; rests: Rest[]; chords: { slot: number; name: string }[]; width: number; xs: Map<number, number> };

const INK = '#111111';
const LINE = '#8b8f98';
const MUTED = '#555555';
const GREY = '#9a9fa8';
const GREY_INK = '#5f646d';

const SLOTS = 16; // 16th notes in a 4/4 bar
const NOTE_VALUES = [16, 12, 8, 6, 4, 3, 2, 1];
const REST_VALUES = [16, 8, 4, 2, 1];
const LEAD = 12;
// Room after a note by its written length, as engravers space music: longer notes get more, but not in proportion.
const ADVANCE: Record<number, number> = { 1: 17, 2: 19, 3: 23, 4: 30, 6: 36, 8: 44, 12: 52, 16: 60 };
const LEFT = 48; // string names and TAB clef
const LETTERS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const letter = (midi: number) => LETTERS[((midi % 12) + 12) % 12];

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Title width in ems. SVG text cannot be measured here, so this goes by letter class; Thai marks above and below take no room. */
const emWidth = (s: string) => [...s].reduce((sum, ch) => sum + (/\p{Mn}/u.test(ch) ? 0
  : /[\siljtfrI.,:;'!|/()\-เแโใไา]/.test(ch) ? 0.36 : /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1 : /[A-Z]/.test(ch) ? 0.68 : 0.62), 0);

const PHIN = 1.25; // scale of the phin that underlines the title
const PHIN_BODY = 62;
const PHIN_HEAD = 41;
/** The phin's neck is the line under the title: it runs from x1 to x2, however long the title is. */
function phinUnderline(x1: number, x2: number, y: number, strings: number): string {
  const half = (x: number) => 3.7 - 0.9 * ((x - x1) / (x2 - x1));
  const across = (x: number) => `M${r1(x)} ${(y - half(x)).toFixed(2)}V${(y + half(x)).toFixed(2)}`;
  // Frets open up towards the headstock, as on the instrument.
  const frets: string[] = [];
  for (let x = x1 + 4; x < x2 - 3; x += 4 + 3 * ((x - x1) / (x2 - x1))) frets.push(across(x));
  const along = Array.from({ length: strings }, (_, i) => (strings > 1 ? (i / (strings - 1) - 0.5) * 1.3 : 0))
    .map((k) => `M${r1(x1)} ${(y + k * half(x1)).toFixed(2)}L${r1(x2)} ${(y + k * half(x2)).toFixed(2)}`);
  const edges = [-1, 1].map((k) => `M${r1(x1)} ${(y + k * half(x1)).toFixed(2)}L${r1(x2)} ${(y + k * half(x2)).toFixed(2)}`);
  return `<path d="${edges.join('')}" stroke="#2b2e34" stroke-width="0.7"/><path d="${frets.join('')}${along.join('')}" stroke="#2b2e34" stroke-width="0.4"/>`
    + `<g transform="translate(${r1(x1)} ${y}) scale(${PHIN})">${PHIN_BODY_ART}</g><g transform="translate(${r1(x2)} ${y}) scale(${PHIN})">${PHIN_HEAD_ART}</g>`;
}

export function renderScoreSheet(
  sheet: BridgeSheet,
  project: StudioProject,
  mode: PdfPrintMode,
  { width, fonts }: { width: number; fonts: SheetFonts },
): SheetBlock[] {
  const text = (x: number, y: number, value: string, size: number, opts: { bold?: boolean; anchor?: 'middle' | 'end'; fill?: string } = {}) =>
    `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" font-family="${esc(opts.bold ? fonts.bold : fonts.text)}"${opts.bold ? ' font-weight="600"' : ''} text-anchor="${opts.anchor ?? 'start'}" fill="${opts.fill ?? INK}">${esc(value)}</text>`;
  const line = (x1: number, y1: number, x2: number, y2: number, w = 1, stroke = INK) =>
    `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" stroke="${stroke}" stroke-width="${w}"/>`;
  const path = (d: string, w = 1.2, fill = 'none') => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="${w}" stroke-linecap="round"/>`;
  const block = (height: number, body: string): SheetBlock => ({
    width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`,
  });

  const guitar = project.instrument === 'guitar';
  const tuning = resolveTuning(project.instrument, project.tuning);
  const open = Object.values(tuning.open);
  const lowToHigh = [...open].reverse();
  const names = open.map((midi, i) => (!guitar ? noteToThai(midi, sheet.doMidi, 'thai')
    : i === 0 && letter(midi) === letter(open[open.length - 1]) ? letter(midi).toLowerCase() : letter(midi)));
  const thaiLane = mode === 'tab_thai';
  const used = new Set<string>();

  const heading = () => {
    const wide = width >= 600;
    const title = project.title || 'Melodify';
    // Between the logo and the right margin, less the phin's body and head beside its neck.
    const room = (wide ? width - 88 : width - 46) - (guitar ? 0 : 12 + (wide ? 2 * PHIN_BODY : PHIN_BODY + PHIN_HEAD));
    const size = Math.max(13, Math.min(21, room / emWidth(title)));
    let shown = title;
    while (emWidth(shown) * size > room + 0.01) shown = `${shown.replace(/…$/, '').slice(0, -1)}…`;
    const neck = Math.max(90, emWidth(shown) * size + 12);
    const centre = wide ? width / 2 : guitar ? 48 + (emWidth(shown) * size) / 2 : 46 + PHIN_BODY + neck / 2;
    const tune = guitar
      ? `${t('guitar6')} · ${t('scoreTuningLbl')} ${lowToHigh.map(letter).join(' ')}${project.capo ? ` · Capo ${project.capo}` : ''}`
      : `${t('phin3')} · ${t('sheetPhinTuning', { key: tuning.id })} ${lowToHigh.map((midi) => noteToThai(midi, sheet.doMidi, 'thai')).join(' ')} (${lowToHigh.map(letter).join(' ')})`;
    const metaY = guitar ? 77 : 82;
    const tempoY = wide ? metaY : metaY + 18;
    const tempo = sheet.bpm ? `= ${Math.round(sheet.bpm)}  ·  4/4` : t('freeTime');
    const tempoX = wide ? width - (sheet.bpm ? tempo.length * 5.6 : emWidth(tempo) * 12) - 8 : 2;
    const quarter = sheet.bpm
      ? `<ellipse cx="${r1(tempoX + 3)}" cy="${tempoY - 2}" rx="3.4" ry="2.5" transform="rotate(-20 ${r1(tempoX + 3)} ${tempoY - 2})" fill="${INK}"/>${line(tempoX + 6, tempoY - 3, tempoX + 6, tempoY - 13, 1.1)}` : '';
    return block(tempoY + 14, [
      `<g transform="translate(2 4) scale(0.3)" fill="none">${MELODY_LOGO_ART}</g>`,
      text(centre, project.composer || !guitar ? 24 : 30, shown, r1(size), { bold: true, anchor: 'middle' }),
      project.composer ? text(centre, guitar ? 42 : 62, project.composer.slice(0, Math.floor(room / 6.4)), 11, { anchor: 'middle', fill: MUTED }) : '',
      guitar ? line(2, 54, width - 2, 54, 0.7, GREY) : phinUnderline(centre - neck / 2, centre + neck / 2, 44, open.length),
      text(2, metaY, tune, 12), quarter, text(tempoX + (sheet.bpm ? 11 : 0), tempoY, tempo, 12),
    ].join(''));
  };

  const buildBars = (): Bar[] => {
    const slotMs = 15000 / (sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 120);
    const items = timeEditorItems(project.compositionItems, project.bpm)
      .filter(({ item }) => item.type === 'note')
      .sort((a, b) => a.item.startMs - b.item.startMs || a.index - b.index)
      .map(({ item }) => item as NoteItem);
    const bySlot = new Map<number, BridgeMappedNote[]>();
    for (const note of sheet.notes) {
      const slot = Math.max(0, Math.round(note.start_ms / slotMs));
      bySlot.set(slot, [...(bySlot.get(slot) ?? []), note]);
    }
    const onsets = [...bySlot.keys()].sort((a, b) => a - b);
    const ends = onsets.map((slot, i) => {
      const notes = bySlot.get(slot)!;
      const next = onsets[i + 1] ?? (Math.floor(slot / SLOTS) + 1) * SLOTS;
      const end = slot + Math.max(1, Math.round((Math.max(...notes.map((n) => n.end_ms)) - notes[0].start_ms) / slotMs));
      // A note released just before the next one (or a hair past a barline) is written to it, not with a tiny rest or tie.
      if (end >= next - 1 && (i < onsets.length - 1 || end <= next + 1)) return next;
      return end % SLOTS === 1 && end - slot > 1 ? end - 1 : end;
    });
    const chords = sheet.chords.map(({ chord, dur, startMs }) => {
      const slot = Math.max(0, Math.round(startMs / slotMs));
      return { name: chord, slot, end: Math.max(slot + 1, Math.round((startMs + (dur * 60000) / (sheet.bpm || 108)) / slotMs)) };
    });
    const barCount = Math.max(1, Math.ceil(Math.max(ends[ends.length - 1] ?? 0, ...chords.map(({ end }) => end)) / SLOTS));
    const bars: Bar[] = Array.from({ length: barCount }, (_, index) => ({ index, columns: [], rests: [], chords: [], width: 0, xs: new Map() }));
    const addRests = (from: number, to: number) => {
      for (let at = from; at < to;) {
        const inBar = at % SLOTS;
        const value = REST_VALUES.find((v) => inBar % v === 0 && at + v <= to) ?? 1;
        bars[Math.floor(at / SLOTS)].rests.push({ slot: inBar, value });
        at += value;
      }
    };
    let soundsUntil = 0;
    onsets.forEach((slot, i) => {
      addRests(soundsUntil, slot);
      soundsUntil = ends[i];
      const notes = bySlot.get(slot)!;
      const noteItems = notes.map((n) => items[n.index]);
      if (noteItems[0]?.tuplet) {
        const length = (notes[0].end_ms - notes[0].start_ms) / slotMs;
        bars[Math.floor(slot / SLOTS)].columns.push({ slot: slot % SLOTS, notes, items: noteItems, tied: false, value: [1, 2, 4, 8].find((v) => v >= length - 0.1) ?? 16 });
        return;
      }
      for (let at = slot; at < ends[i];) {
        const left = Math.min(ends[i], (Math.floor(at / SLOTS) + 1) * SLOTS) - at;
        const value = NOTE_VALUES.find((v) => v <= left)!;
        bars[Math.floor(at / SLOTS)].columns.push({ slot: at % SLOTS, value, notes, items: noteItems, tied: at > slot });
        at += value;
      }
    });
    if (onsets.length || chords.length) addRests(soundsUntil, bars.length * SLOTS);
    for (const { name, slot } of chords) bars[Math.floor(slot / SLOTS)].chords.push({ slot: slot % SLOTS, name });
    for (const bar of bars) {
      let x = LEAD;
      for (const mark of ([...bar.columns, ...bar.rests] as (Rest & Partial<Column>)[]).sort((a, b) => a.slot - b.slot)) {
        bar.xs.set(mark.slot, x);
        const wide = mark.notes?.some((n) => (n.fret ?? 0) > 9) ? 23 : 0;
        const slides = mark.items?.some((item) => item?.slide) ? 28 + (wide ? 5 : 0) : 0;
        x += Math.max(ADVANCE[mark.value], wide, slides);
      }
      bar.width = Math.max(90, x, LEAD + bar.chords.reduce((sum, { name }) => sum + emWidth(name) * 13 + 8, 0));
    }
    return bars;
  };

  const tabSystems = (): SheetBlock[] => {
    const bars = buildBars();
    const usable = width - LEFT - 2;
    const systems: Bar[][] = [];
    let filled = 0;
    for (const bar of bars) {
      const system = systems[systems.length - 1];
      if (system && system.length < 4 && filled + bar.width <= usable) { system.push(bar); filled += bar.width; }
      else { systems.push([bar]); filled = bar.width; }
    }
    const gap = guitar ? 12 : 15;
    const chordLane = sheet.chords.length ? 16 : 0;
    const thaiY = 27 + chordLane;
    const top = 34 + chordLane + (thaiLane ? 22 : 0);
    const bottom = top + (open.length - 1) * gap;
    const stemTop = bottom + 8;
    const stemEnd = stemTop + 19;

    return systems.map((system, s) => {
      const natural = system.reduce((sum, bar) => sum + bar.width, 0);
      // Full systems run to the margin; a short last line keeps its natural spacing.
      const stretch = s === systems.length - 1 && natural < usable * 0.7 ? 1 : usable / natural;
      const right = LEFT + natural * stretch;
      const out: string[] = [];
      open.forEach((_, i) => {
        const y = top + i * gap;
        out.push(line(18, y, right, y, 0.9, LINE), text(13, y + 4, names[i], 11, { anchor: 'end', fill: MUTED }));
      });
      out.push(line(18, top, 18, bottom, 1.4));
      const clefStep = Math.min(14, (bottom - top) / 2.6);
      ['T', 'A', 'B'].forEach((ch, i) => out.push(text(28, (top + bottom) / 2 + (i - 1) * clefStep + 4, ch, 12, { bold: true, anchor: 'middle' })));
      if (s === 0 && sheet.bpm) {
        const mid = (top + bottom) / 2;
        out.push(text(41, mid - 2, '4', 15, { bold: true, anchor: 'middle' }), text(41, mid + 12, '4', 15, { bold: true, anchor: 'middle' }));
      }

      const placed = system.map((bar, i) => {
        const x = LEFT + system.slice(0, i).reduce((sum, b) => sum + b.width, 0) * stretch;
        const w = bar.width * stretch;
        // A chord name between two notes sits between them.
        const marks = [...bar.xs, [SLOTS, bar.width] as const];
        const at = (slot: number) => {
          const next = marks.findIndex(([k]) => k > slot);
          const [[from, x1], [to, x2]] = [marks[next - 1] ?? [0, LEAD], marks[next]];
          return x + (x1 + ((x2 - x1) * (slot - from)) / (to - from)) * stretch;
        };
        return { bar, x, w, at };
      });
      const columns = placed.flatMap(({ bar, at }) => bar.columns.map((column) => ({ ...column, bar: bar.index, x: at(column.slot) })));

      for (const { bar, x, w, at } of placed) {
        out.push(text(x + 2, 10, String(bar.index + 1), 10, { bold: true, fill: GREY_INK }));
        for (const chord of bar.chords) out.push(text(at(chord.slot), 27, chord.name, 13, { bold: true, anchor: 'middle' }));
        for (const rest of bar.rests) {
          const rx = rest.value === SLOTS ? x + w / 2 : at(rest.slot);
          const mid = (top + bottom) / 2;
          const knock = `<rect x="${r1(rx - 6)}" y="${r1(mid - 10)}" width="12" height="20" fill="#ffffff"/>`;
          if (rest.value >= 8) out.push(`<rect x="${r1(rx - 5)}" y="${r1(mid - (rest.value === SLOTS ? 0 : 4))}" width="10" height="4" fill="${INK}"/>`);
          else if (rest.value === 4) out.push(knock, path(`M${r1(rx - 2)} ${mid - 9}l4 6q-5 4 1 9q-7 -2 -3 4`, 1.7));
          else out.push(knock, ...(rest.value === 2 ? [0] : [0, 5]).map((dy) =>
            `<circle cx="${r1(rx - 2)}" cy="${mid - 5 + dy}" r="1.7" fill="${INK}"/>${path(`M${r1(rx - 2)} ${mid - 4 + dy}q3 1 5 -2`, 1)}`), path(`M${r1(rx + 3)} ${mid - 6}L${r1(rx - 1)} ${mid + 8}`, 1.1));
        }
        const final = s === systems.length - 1 && bar === system[system.length - 1];
        if (final) out.push(line(x + w - 5, top, x + w - 5, bottom, 1.1), line(x + w - 1, top, x + w - 1, bottom, 3));
        else out.push(line(x + w, top, x + w, bottom, 1.1));
      }

      columns.forEach((column, c) => {
        const { x, value, notes, items, tied } = column;
        const next = columns[c + 1];
        const struck = columns.slice(c + 1).find((k) => !k.tied);
        const prev = columns[c - 1];
        const lane: string[] = [];
        const strings = writtenStrings(notes, open.length);
        if (thaiLane && !tied) {
          const high = notes.reduce((a, b) => (b.midi > a.midi ? b : a));
          out.push(text(x, thaiY, formatThaiOctave(high.syllable, high.octave), 16, { bold: true, anchor: 'middle' }));
        }
        notes.forEach((note, i) => {
          const y = top + (strings[i] - 1) * gap;
          const label = `${tied ? '(' : ''}${note.fret === null ? '?' : note.fret}${tied ? ')' : ''}`;
          if (note.fret === null) used.add('?');
          out.push(`<rect x="${r1(x - label.length * 4 - 1.5)}" y="${r1(y - 6)}" width="${label.length * 8 + 3}" height="12" fill="#ffffff"/>`,
            text(x, y + 4.8, label, 13.5, { bold: true, anchor: 'middle' }));
          if (tied) {
            used.add('tie');
            const from = prev?.x ?? LEFT - 4;
            out.push(path(`M${r1(from + 5)} ${y + 7}Q${r1((from + x) / 2)} ${y + 13} ${r1(x - 7)} ${y + 7}`, 1));
            return;
          }
          const target = struck?.notes.find((n) => n.string === note.string);
          const item = items[i];
          if (note.tag === '~') {
            used.add('~');
            out.push(path(`M${r1(x - 8)} ${top - 12}q2 -4 4 0t4 0t4 0t4 0`, 1.2));
          } else if (note.tag) {
            used.add(note.tag);
            const before = prev?.notes.findIndex((n) => n.string === note.string) ?? -1;
            const from = before >= 0 && prev.x;
            const slidHere = before >= 0 && prev.items[before]?.slide; // "sl." stands left of this label
            if (from) out.push(path(`M${r1(from + 4)} ${y - 7}Q${r1((from + x) / 2)} ${y - 15} ${r1(x - 4)} ${y - 7}`, 1.1), text((from + x) / 2 + (slidHere ? 2 : 0), top - 13, note.tag.toUpperCase(), 9, { bold: true, anchor: slidHere ? undefined : 'middle' }));
            else lane.push(note.tag.toUpperCase());
          }
          if (item?.slide) {
            used.add('/');
            // No note on this string to slide to (or it is on the next line): a short stroke, never a line to another string.
            const to = target ? struck!.x - 9 : x + 20;
            const rise = (target?.fret ?? 99) >= (note.fret ?? 0) ? 3.5 : -3.5;
            const letterNext = struck === next && !!target?.tag && target.tag !== '~';
            out.push(line(x + 9, y + rise, to, y - rise, 1.3), text((x + 9 + to) / 2 - (letterNext ? 1 : 0), top - 13, 'sl.', 9, { anchor: letterNext ? 'end' : 'middle' }));
          }
          if (item?.accent && !lane.includes('>')) { used.add('>'); lane.push('>'); }
        });
        if (lane.length) out.push(text(x, top - (notes.some((n) => n.tag === '~') ? 20 : 12), lane.join(' '), 10, { bold: true, anchor: 'middle' }));

        // Rhythm below the staff: whole = no stem, half = short stem, 8ths and 16ths beamed by the beat.
        if (value < 16) out.push(line(x, value >= 8 ? stemTop + 9 : stemTop, x, stemEnd, 1.2));
        if ([12, 6, 3].includes(value)) out.push(`<circle cx="${r1(x + 4)}" cy="${stemEnd - 2}" r="1.3" fill="${INK}"/>`);
        const joins = (a?: typeof column, b?: typeof column) => !!a && !!b && a.value < 4 && b.value < 4 && a.bar === b.bar
          && Math.floor(a.slot / 4) === Math.floor(b.slot / 4) && (a.slot + a.value === b.slot || !!(a.items[0]?.tuplet && b.items[0]?.tuplet));
        if (value < 4) {
          const levels = value === 1 ? 2 : 1;
          const after = joins(column, next);
          const before = joins(prev, column);
          for (let level = 0; level < levels; level++) {
            const y = stemEnd - level * 5;
            if (after && (level === 0 || next.value === 1)) out.push(line(x - 0.6, y, next.x + 0.6, y, 3));
            else if (!before && !after) out.push(path(`M${r1(x)} ${y}q6 -2 5 -9`, 1.4));
            else if (level === 1 && !(before && prev.value === 1)) out.push(line(before ? x - 6 : x, y, before ? x : x + 6, y, 3));
          }
        }
        if (!tied && items.some((item) => item?.tremolo)) {
          used.add('tremolo');
          for (let k = 0; k < 3; k++) out.push(line(x - 4, stemTop + 5 + k * 4, x + 4, stemTop + 2 + k * 4, 1.6));
        }
      });
      for (let c = 0; c < columns.length;) {
        const count = columns[c].items[0]?.tuplet ?? 0;
        if (count < 2) { c++; continue; }
        let end = c;
        while (end + 1 < columns.length && end + 1 < c + count && columns[end + 1].items[0]?.tuplet === count) end++;
        const [x1, x2] = [columns[c].x, columns[end].x];
        const mid = (x1 + x2) / 2;
        out.push(text(mid, stemEnd + 13, String(count), 10, { bold: true, anchor: 'middle' }),
          path(`M${r1(x1 - 3)} ${stemEnd + 5}v4H${r1(mid - 6)}M${r1(mid + 6)} ${stemEnd + 9}H${r1(x2 + 3)}v-4`, 0.9));
        c = end + 1;
      }
      return block(stemEnd + 20, out.join(''));
    });
  };

  const thaiRows = (): SheetBlock[] => {
    const left = 20;
    const room = (width - left - 2) / 8;
    const size = Math.min(15, room / 4.2);
    const rows = buildThai8RoomGrid(sheet).map((row, r, all) => block(30 + (r === 0 ? 2 : 0) + (r === all.length - 1 ? 2 : 0), [
      r === 0 ? line(left - 0.8, 1, width - 1, 1, 1.8) : '',
      `<g transform="translate(0 ${r === 0 ? 1 : 0})">`,
      text(left - 6, 20, String(r + 1), 11, { bold: true, anchor: 'end', fill: GREY_INK }),
      ...row.flatMap(({ tokens }, i) => [
        line(left + i * room, r ? -1 : 0, left + i * room, 30, i === 0 ? 1.8 : 0.9),
        ...tokens.map((token, k) => {
          if (token.text.includes('/')) used.add('together');
          return text(left + (i + (k + 0.62) / 4.24) * room, 20.5, token.text, r1(Math.min(size, (room / 4.24 - 1) / emWidth(token.text))), {
            bold: token.noteIndex !== null, anchor: 'middle', fill: token.noteIndex === null ? MUTED : INK,
          });
        }),
      ]),
      line(width - 2, r ? -1 : 0, width - 2, 30, 1.8), line(left, 30, width - 2, 30, r === all.length - 1 ? 1.8 : 0.9), '</g>',
    ].join('')));
    return thaiLane ? [{ ...block(30, text(2, 20, t('pubDescThai8'), 13, { bold: true })), keepWithNext: true }, ...rows] : rows;
  };

  const legend = () => {
    const parts = [
      ...(mode === 'thai_8room' ? [] : [t('sheetTopLine'), t('sheetFretNumber'), t('sheetOpenString')]),
      ...(used.has('h') ? [`H = ${t('sheetHammer')}`] : []), ...(used.has('p') ? [`P = ${t('sheetPull')}`] : []),
      ...(used.has('/') ? [`sl. = ${t('slide')}`] : []), ...(used.has('~') ? [t('sheetWavy')] : []),
      ...(used.has('tie') ? [`( ) = ${t('sheetHeld')}`] : []), ...(used.has('tremolo') ? [t('sheetTremolo')] : []), ...(used.has('>') ? [`> = ${t('accent')}`] : []),
      ...(used.has('?') ? [`? = ${t('sheetNoFret')}`] : []),
      ...(mode === 'tab_only' ? [] : [t('sheetDotAbove'), t('sheetDotBelow'), `- = ${t('sheetRest')}`]),
      ...(used.has('together') ? [`/ = ${t('sheetTogether')}`] : []),
    ];
    const lines: string[] = [];
    for (const part of parts) {
      const current = lines[lines.length - 1];
      if (current && emWidth(`${current}   ·   ${part}`) * 11.5 < width) lines[lines.length - 1] = `${current}   ·   ${part}`;
      else lines.push(part);
    }
    const foot = lines.length * 17;
    return block(foot + 34, [
      line(2, 8, width - 2, 8, 0.7, GREY),
      ...lines.map((value, i) => text(2, 26 + i * 17, value, 11.5, { fill: MUTED })),
      text(width - 2, foot + 28, t('sheetMadeWith'), 10.5, { bold: true, anchor: 'end', fill: GREY_INK }),
    ].join(''));
  };

  const body = mode === 'thai_8room' ? thaiRows() : [...tabSystems(), ...(thaiLane ? thaiRows() : [])];
  return [heading(), ...body, legend()];
}
