import { exportSheetToMusicXml } from '@/lib/v13/export-musicxml';
import { exportPrintableA4Html, exportSheetToTabText } from '@/lib/v13/export-tab';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import {
  addV13Layer,
  createV13Project,
  deleteV13Project,
  getActiveV13Project,
  getV13State,
  patchV13Ui,
  redoV13,
  removeV13Layer,
  undoV13,
  updateActiveV13Project,
} from '@/state/v13-store';

describe('v13 MusicXML & TAB exporters', () => {
  test('exportSheetToMusicXml emits paired start/stop hammer-on, pull-off, and wavy-line tags', () => {
    const sheet = compositionItemsToSheet(
      [
        { id: 'n1', type: 'note', midi: 64, dur: 0.5, tag: 'h' },
        { id: 'n2', type: 'note', midi: 67, dur: 0.5, tag: 'p' },
        { id: 'n3', type: 'note', midi: 69, dur: 1, tag: '~' },
      ],
      { bpm: 112, instrument: 'phin', tuning: 'yai', strings: 3 },
    );

    const xml = exportSheetToMusicXml(sheet, { title: 'ลายทดสอบ', stringsCount: 3 });
    expect(xml).toContain('<clef><sign>TAB</sign><line>5</line></clef>');
    expect(xml).toContain('<staff-type>tab</staff-type>');
    expect(xml).toContain('<hammer-on type="start"');
    expect(xml).toContain('<hammer-on type="stop"');
    expect(xml).toContain('<pull-off type="start"');
    expect(xml).toContain('<pull-off type="stop"');
    expect(xml).toContain('<wavy-line type="start"');
    expect(xml).toContain('<wavy-line type="stop"');
  });

  test('exportSheetToTabText and exportPrintableA4Html support all 3 print modes', () => {
    const proj = createV13Project({ title: 'ลายหย่าว' });
    const sheet = compositionItemsToSheet(proj.compositionItems, {
      bpm: proj.bpm,
      instrument: proj.instrument,
      strings: proj.strings,
    });

    const txt = exportSheetToTabText(sheet, proj);
    expect(txt).toContain('[GUITAR PRO TAB]');
    expect(txt).toContain('[ตารางโน้ตไทย 8 ห้องมาตรฐาน]');

    const txtTabOnly = exportSheetToTabText(sheet, proj, { includeThai: false, include8Room: false });
    expect(txtTabOnly).toContain('[GUITAR PRO TAB]');
    expect(txtTabOnly).not.toContain('[ตารางโน้ตไทย 8 ห้องมาตรฐาน]');
    expect(txtTabOnly).not.toContain('ด   ');

    const html8 = exportPrintableA4Html(sheet, proj, 'thai_8room');
    expect(html8).toContain('counter(page)');
    expect(html8).toContain('ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน');
    expect(html8).not.toContain('[GUITAR PRO TAB]');
    expect(html8).not.toContain('<pre class="tab-pre">');

    const htmlTab = exportPrintableA4Html(sheet, proj, 'tab_only');
    expect(htmlTab).toContain('แท็บสากลล้วน (Guitar Pro)');
    expect(htmlTab).toContain('[GUITAR PRO TAB]');
    expect(htmlTab).not.toContain('ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน');
    expect(htmlTab).not.toContain('[ตารางโน้ตไทย 8 ห้องมาตรฐาน]');
    expect(htmlTab).not.toContain('<table class="thai-grid">');

    const htmlTabThai = exportPrintableA4Html(sheet, proj, 'tab_thai');
    expect(htmlTabThai).toContain('แท็บสากล + โน้ตไทย');
    expect(htmlTabThai).toContain('[GUITAR PRO TAB]');
    expect(htmlTabThai).toContain('<table class="thai-grid">');
    expect(htmlTabThai).not.toContain('[ตารางโน้ตไทย 8 ห้องมาตรฐาน]');
    expect(htmlTabThai.match(/ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน/g)?.length).toBe(1);
  });
});

describe('v13 store undo/redo and layer rollback', () => {
  test('supports undo/redo and rollback layer removal without leaving orphan layers', () => {
    createV13Project({ title: 'Test Rollback' });
    const beforeCount = getActiveV13Project()!.layers.length;

    const added = addV13Layer({ name: 'Temp Upload' });
    expect(added).not.toBeNull();
    expect(getActiveV13Project()!.layers.length).toBe(beforeCount + 1);

    // Simulate rollback on failed transcription
    removeV13Layer(added!.id, { recordUndo: false });
    expect(getActiveV13Project()!.layers.length).toBe(beforeCount);

    // Test title edit + undo/redo
    updateActiveV13Project((p) => ({ ...p, title: 'Renamed Title' }));
    expect(getActiveV13Project()!.title).toBe('Renamed Title');
    expect(undoV13()).toBe(true);
    expect(getActiveV13Project()!.title).toBe('Test Rollback');
    expect(redoV13()).toBe(true);
    expect(getActiveV13Project()!.title).toBe('Renamed Title');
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
