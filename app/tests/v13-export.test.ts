import { insertNoteAfter } from '@/components/v13/score/editor-items';
import { exportSheetToMusicXml } from '@/lib/v13/export-musicxml';
import { exportPrintableA4Html, exportSheetToTabText } from '@/lib/v13/export-tab';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import {
  addV13Layer,
  createV13Project,
  deleteV13Project,
  getActiveV13Project,
  getV13State,
  patchV13Prefs,
  patchV13Ui,
  redoV13,
  removeV13Layer,
  undoV13,
  updateActiveV13Project,
} from '@/state/v13-store';
import { V13_LIGHT } from '@/theme/v13-tokens';
import type { CompositionItem } from '@/types/v13';

test('light accent meets WCAG AA contrast against the light background', () => {
  const luminance = (hex: string) => {
    const rgb = [1, 3, 5].map((start) => {
      const sRgb = parseInt(hex.slice(start, start + 2), 16) / 255;
      return sRgb <= 0.04045 ? sRgb / 12.92 : ((sRgb + 0.055) / 1.055) ** 2.4;
    });
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const [dark, light] = [luminance(V13_LIGHT.accent), luminance(V13_LIGHT.bg)].sort((a, b) => a - b);
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
});

describe('v13 MusicXML & TAB exporters', () => {
  test('a held bass does not delay a later melody or add a measure', () => {
    const sheet = compositionItemsToSheet([
      { id: 'bass', type: 'note', midi: 40, dur: 4, startMs: 0 },
      { id: 'top', type: 'note', midi: 64, dur: 1, startMs: 500 },
    ], { bpm: 120, instrument: 'guitar' });
    const xml = exportSheetToMusicXml(sheet);
    expect(xml.match(/<measure /g)).toHaveLength(1);
    const notes = xml.split('<note>').slice(1);
    expect(notes[0]).toContain('<duration>4</duration>');
    expect(notes[1]).toContain('<tie type="stop"/>');
    expect(notes[2]).toMatch(/^<chord\/>\s*<pitch><step>E<\/step><octave>4/);
    expect(notes[3]).toContain('<duration>8</duration>');
  });

  test('simultaneous notes advance once, including across a barline', () => {
    const sheet = compositionItemsToSheet([
      { id: 'a', type: 'note', midi: 60, dur: 2, startMs: 1500 },
      { id: 'b', type: 'note', midi: 64, dur: 2, startMs: 1500 },
      { id: 'c', type: 'note', midi: 67, dur: 1, startMs: 3000 },
    ], { bpm: 120, instrument: 'guitar', tuning: 'standard' });
    const notes = exportSheetToMusicXml(sheet).split('<note>').slice(1);
    expect(notes.map(n => n.startsWith('<chord/>'))).toEqual([false, false, true, false, true, false, false]);
    expect(notes[5]).toContain('<rest/><duration>4</duration>');
  });

  test('exportSheetToMusicXml emits paired start/stop hammer-on, pull-off, and wavy-line tags', () => {
    const sheet = compositionItemsToSheet(
      [
        // The tag sits on the note reached by the technique: n2 is hammered from n1, n3 pulled off from n2.
        { id: 'n1', type: 'note', midi: 64, dur: 0.5 },
        { id: 'n2', type: 'note', midi: 67, dur: 0.5, tag: 'h' },
        { id: 'n3', type: 'note', midi: 64, dur: 0.5, tag: 'p' },
        { id: 'n4', type: 'note', midi: 69, dur: 1, tag: '~' },
      ],
      { bpm: 112, instrument: 'phin', tuning: 'yai', strings: 3 },
    );

    const xml = exportSheetToMusicXml(sheet, { title: 'ลายทดสอบ', stringsCount: 3 });
    expect(xml).toContain('<clef><sign>TAB</sign><line>2</line></clef>');
    expect(xml).toContain('<staff-lines>3</staff-lines>');
    expect(xml).toContain('<staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>');
    expect(xml.match(/<staff-tuning line=/g)).toHaveLength(3);
    expect(xml).toContain('<hammer-on type="start"');
    expect(xml).toContain('<hammer-on type="stop"');
    expect(xml).toContain('<pull-off type="start"');
    expect(xml).toContain('<pull-off type="stop"');
    expect(xml).toContain('<wavy-line type="start"');
    expect(xml).toContain('<wavy-line type="stop"');
    const notes = xml.split('<note>').slice(1);
    expect(notes[0]).toContain('<hammer-on type="start"');
    expect(notes[0]).toContain('<slur type="start"');
    expect(notes[1]).toContain('<hammer-on type="stop"');
    expect(notes[1]).toContain('<pull-off type="start"');
    expect(notes[2]).toContain('<pull-off type="stop"');
    expect(notes[1]).toContain('<string>1</string><fret>3</fret>');
    expect(xml).toContain('<midi-program>26</midi-program>');
  });

  test('packs 4/4 measures by duration, preserving rests and tying notes across barlines', () => {
    const sheet = compositionItemsToSheet([
      { id: 'rest', type: 'rest', dur: 1 },
      { id: 'n1', type: 'note', midi: 58, dur: 2.5 },
      { id: 'n2', type: 'note', midi: 64, dur: 5 },
    ], { bpm: 120, doMidi: 60, instrument: 'guitar', tuning: 'standard' });

    const xml = exportSheetToMusicXml(sheet);
    const measures = [...xml.matchAll(/<measure[^>]*>([\s\S]*?)<\/measure>/g)];
    expect(measures.map(([, body]) => [...body.matchAll(/<duration>(\d+)<\/duration>/g)]
      .reduce((sum, [, length]) => sum + Number(length), 0))).toEqual([16, 16, 2]);
    expect(xml).toContain('<rest/><duration>4</duration>');
    expect(xml).toContain('<tie type="start"/>');
    expect(xml).toContain('<tie type="stop"/>');
    expect(xml).toContain('<tied type="start"/>');
    expect(xml).toContain('<tied type="stop"/>');
    expect(xml.match(/<lyric /g)).toHaveLength(2);
    expect(xml).toContain('<text>ลฺ#</text>');
    expect(exportSheetToTabText(sheet, { title: 'TAB', bpm: 120, instrument: 'guitar' })).toContain('ลฺ#');
    expect(xml).toContain('<staff-lines>6</staff-lines>');
    expect(xml).toContain('<clef><sign>TAB</sign><line>3</line></clef>');
    expect(xml.match(/<staff-tuning line=/g)).toHaveLength(6);
    expect(xml).toContain('<staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>');
  });

  test('exportSheetToTabText and exportPrintableA4Html support all 3 print modes', () => {
    const proj = createV13Project({ title: 'ลายหย่าว' });
    const sheet = compositionItemsToSheet(proj.compositionItems, {
      bpm: proj.bpm,
      instrument: proj.instrument,
      strings: proj.strings,
    });

    const txt = exportSheetToTabText(sheet, proj);
    expect(txt).toContain('[TAB]');
    expect(txt).toContain('[ตารางโน้ตไทย 8 ห้อง]');
    // string 1 on top with its name, scale frets, bars split by |, tuning header and only the used legend
    expect(txt).toContain('ตั้งสาย: 1=E4  2=A3  3=E3');
    // four beats fill one bar: no empty bar after it, though ms rounding ends the last note at beat 4.0003
    expect(txt).toMatch(/^e\|-0-3-4h-5-6-4-\|$/m);
    expect(txt).toContain('h = ตบสาย');
    expect(txt).not.toContain('p = เกี่ยวสาย');

    const txtTabOnly = exportSheetToTabText(sheet, proj, { includeThai: false, include8Room: false });
    expect(txtTabOnly).toContain('[TAB]');
    expect(txtTabOnly).not.toContain('[ตารางโน้ตไทย 8 ห้อง]');
    expect(txtTabOnly).not.toContain('ด   ');

    // Same marks a player expects on paper; the Thai letters and table appear only in their own modes.
    const html8 = exportPrintableA4Html(sheet, proj, 'thai_8room');
    expect(html8).toContain('1 / 1');
    expect(html8).toContain('ตั้งสายคีย์ Am มฺ ลฺ ม (E A E)');
    expect(html8).toContain('>-</text>');
    expect(html8).not.toContain('H = ตบสาย');

    const htmlTab = exportPrintableA4Html(sheet, proj, 'tab_only');
    expect(htmlTab).toContain('H = ตบสาย');
    expect(htmlTab).not.toContain('P = เกี่ยวสาย');
    expect(htmlTab).not.toContain('จุดบน');
    expect(htmlTab).not.toContain('โน้ตไทย 8 ห้อง');

    expect(exportPrintableA4Html(sheet, proj, 'tab_thai')).toContain('โน้ตไทย 8 ห้อง');
    const unsafe = exportPrintableA4Html(sheet, { ...proj, title: '<img onerror=x>' }, 'tab_only');
    expect(unsafe).not.toContain('<img');
  });
});

describe('chords, unplayable notes and languages on paper', () => {
  const items: CompositionItem[] = [
    { id: 'c1', type: 'chord', chord: 'Am', dur: 2 },
    { id: 'c2', type: 'chord', chord: 'G', dur: 2 },
    { id: 'c3', type: 'chord', chord: 'Am', dur: 4 },
    { id: 'n1', type: 'note', midi: 64, dur: 1, startMs: 0 },
    { id: 'n2', type: 'note', midi: 30, dur: 1, startMs: 0 }, // below the phin
    { id: 'n3', type: 'note', midi: 57, dur: 0.125, startMs: 1000 },
    { id: 'n4', type: 'note', midi: 60, dur: 0.125, startMs: 1050 },
  ];
  const song = () => {
    const proj = createV13Project({ title: 'Song', bpm: 120, compositionItems: items });
    return { proj, sheet: compositionItemsToSheet(items, { bpm: 120, instrument: 'phin', tuning: 'Am' }) };
  };
  afterEach(() => patchV13Prefs({ lang: 'th' }));

  test('text TAB writes chord names over their beats and keeps a note no string can play', () => {
    const { proj, sheet } = song();
    const lines = exportSheetToTabText(sheet, proj, { includeThai: false }).split('\n');
    const top = lines.findIndex((line) => line.startsWith('e|'));
    const [chords, first, second] = lines.slice(top - 1);
    expect(chords.trim().split(/\s+/)).toEqual(['Am', 'G', 'Am']);
    expect(first[chords.indexOf('Am')]).toBe('0');
    expect(second[chords.indexOf('Am')]).toBe('?');
    expect(first[chords.lastIndexOf('Am') - 2]).toBe('|'); // the third chord opens bar 2
    expect(lines.join('\n')).toContain('? = ไม่มีช่องที่ให้เสียงนี้');
    expect(lines.find((line) => line.startsWith('01 |'))).toMatch(/^01 \| ---\(ฟฺ#\/ม\) \| ---- \| ---\(ลฺด\) \|/);
  });

  test.each(['en', 'zh', 'yue', 'nan', 'ja'] as const)('files in %s carry no Thai beyond the note letters', (lang) => {
    patchV13Prefs({ lang });
    const { proj, sheet } = song();
    const files = [exportSheetToTabText(sheet, proj), ...(['tab_only', 'tab_thai', 'thai_8room'] as const).map((mode) => exportPrintableA4Html(sheet, proj, mode))];
    for (const file of files) expect(file.match(/[\u0e00-\u0e7f]/g)?.filter((ch) => !'ดรมฟซลท\u0e3a\u0e4d'.includes(ch)) ?? []).toEqual([]);
    expect(files[1]).toContain(`<html lang="${lang}">`);
  });
});

describe('v13 store undo/redo and layer rollback', () => {
  test('inserting a note uses project tempo and shifts later notes and rests', () => {
    const items = insertNoteAfter([
      { id: 'selected', type: 'note', midi: 64, dur: 0.5, startMs: 100, endMs: 310, stringIdx: 0, fret: 0, fingerLocked: true },
      { id: 'rest', type: 'rest', dur: 0.5, startMs: 310, endMs: 560 },
      { id: 'chord', type: 'chord', chord: 'Am', dur: 1 },
      { id: 'later', type: 'note', midi: 67, dur: 1 },
    ], 120, 0, 'inserted');
    expect(items).toMatchObject([
      { id: 'selected', startMs: 100, endMs: 310 },
      { id: 'inserted', startMs: 310, endMs: 560, stringIdx: 0, fret: 0, fingerLocked: true },
      { id: 'rest', startMs: 560, endMs: 810 },
      { id: 'chord', type: 'chord' },
      { id: 'later', startMs: 810, endMs: 1310 },
    ]);
  });

  test('supports undo/redo and rollback layer removal without leaving orphan layers', () => {
    createV13Project({ title: 'Test Rollback' });
    const beforeCount = getActiveV13Project()!.layers.length;

    const added = addV13Layer({ name: 'Temp Upload' });
    expect(added).not.toBeNull();
    expect(getActiveV13Project()!.layers.length).toBe(beforeCount + 1);

    // Simulate rollback on failed transcription
    removeV13Layer(added!.id, { recordUndo: false });
    expect(getActiveV13Project()!.layers.length).toBe(beforeCount);

    updateActiveV13Project((p) => ({ ...p, title: 'Renamed Title' }));
    expect(getActiveV13Project()!.title).toBe('Renamed Title');
    expect(undoV13()).toBe(true);
    expect(getActiveV13Project()!.title).toBe('Test Rollback');
    expect(redoV13()).toBe(true);
    expect(getActiveV13Project()!.title).toBe('Renamed Title');
  });

  test('undo and redo take back notes, never the title, composer or lyrics typed since', () => {
    const { compositionItems } = createV13Project({ title: 'Before' });
    updateActiveV13Project((p) => ({ ...p, compositionItems: [] }));
    updateActiveV13Project((p) => ({ ...p, title: 'Typed', composer: 'Me', lyrics: 'La' }), { recordUndo: false });
    undoV13();
    expect(getActiveV13Project()).toMatchObject({ compositionItems, title: 'Typed', composer: 'Me', lyrics: 'La' });
    updateActiveV13Project((p) => ({ ...p, lyrics: 'La la' }), { recordUndo: false });
    redoV13();
    expect(getActiveV13Project()).toMatchObject({ compositionItems: [], title: 'Typed', composer: 'Me', lyrics: 'La la' });
  });

  test('deleteV13Project resets ui selections and undo/redo stacks, and blank guitar project has 6 strings and 0 notes', () => {
    const guitarProj = createV13Project({
      title: 'ลายกีตาร์ใหม่',
      instrument: 'guitar',
      strings: 6,
      tuning: 'standard',
      compositionItems: [],
    });
    expect(guitarProj.instrument).toBe('guitar');
    expect(guitarProj.strings).toBe(6);
    expect(guitarProj.compositionItems).toHaveLength(0);

    updateActiveV13Project((p) => ({ ...p, title: 'Guitar Edited' }));
    patchV13Ui({ selectedItemId: 'stale-item' });
    expect(getV13State().undoStack.length).toBeGreaterThan(0);

    deleteV13Project(guitarProj.id);
    const after = getV13State();
    expect(after.ui.selectedItemId).toBeNull();
    expect(after.undoStack).toEqual([]);
    expect(after.redoStack).toEqual([]);
  });
});
