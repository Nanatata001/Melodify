import { makeNote } from '../src/lib/edit';
import type { Note } from '../src/lib/music';
import { buildPrintHtml, escapeHtml } from '../src/lib/print-a4';
import { ROOMS_PER_ROW, SUBBEATS, buildThaiRooms, repeatedRows, thaiOctaveText } from '../src/lib/thai-grid';

const n = (id: number, beat: number, midi = 67): Note => ({ ...makeNote(beat, midi, 1), id });

describe('thai grid', () => {
  it('pads to full rows of 8 rooms with 4 sub-slots', () => {
    const rooms = buildThaiRooms([n(1, 0)], 4);
    expect(rooms.length).toBe(ROOMS_PER_ROW);
    expect(rooms.every((r) => r.tokens.length === SUBBEATS)).toBe(true);
    expect(rooms[1].tokens.every((t) => t.text === '.')).toBe(true);
  });

  it('puts a lone note at the end of its room and uses dots for rests', () => {
    const rooms = buildThaiRooms([n(1, 0)], 1);
    expect(rooms[0].tokens.map((t) => t.noteId)).toEqual([null, null, null, 1]);
    expect(rooms[0].tokens[0].text).toBe('.');
  });

  it('spreads sub-beat notes into slots and keeps ids', () => {
    const rooms = buildThaiRooms([n(1, 0), n(2, 0.25), n(3, 0.5), n(4, 0.75)], 1);
    expect(rooms[0].tokens.map((t) => t.noteId)).toEqual([1, 2, 3, 4]);
  });

  it('keeps dense beats whole and adds octave marks / sharps', () => {
    const many = [0, 0.1, 0.2, 0.3, 0.4, 0.5].map((b, i) => n(i + 1, b));
    expect(buildThaiRooms(many, 1)[0].tokens.length).toBe(6);
    expect(thaiOctaveText('ฟ#', 1)).toBe('ฟํ#');
    expect(thaiOctaveText('ม', -1)).toBe('มฺ');
    expect(thaiOctaveText('ม', 0)).toBe('ม');
  });

  it('marks a row that repeats the previous one, never an empty row', () => {
    const notes: Note[] = [];
    for (let i = 0; i < 16; i++) notes.push(n(i + 1, i, 60 + (i % 8)));
    expect(repeatedRows(buildThaiRooms(notes, 16))).toEqual([false, true]);
    expect(repeatedRows(buildThaiRooms([], 24))).toEqual([false, false, false]);
  });
});

describe('print html', () => {
  const base = { title: 'เพลง', bpm: 100, notes: [n(1, 0), n(2, 1)], strings: 3, totalBeats: 16 };

  it.each(['tab', 'tab-thai', 'thai-grid'] as const)('has layout class and page counter css for %s', (layout) => {
    const html = buildPrintHtml({ ...base, layout });
    expect(html).toContain(`layout-${layout}`);
    expect(html).toContain('size: A4');
    expect(html).toContain('counter(page)');
    expect(html).toContain('counter(pages)');
    expect(html).toContain('100 BPM');
  });

  it('renders svg rows for tab and a table for thai-grid', () => {
    expect(buildPrintHtml({ ...base, layout: 'tab' })).toContain('<svg');
    expect(buildPrintHtml({ ...base, layout: 'tab-thai' })).toContain('class="syl"');
    expect(buildPrintHtml({ ...base, layout: 'thai-grid' })).toContain('thai-std-row');
  });

  it('escapes user text', () => {
    const html = buildPrintHtml({ ...base, title: '<script>alert("x")</script>', tuning: 'a&b', layout: 'tab' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('a&amp;b');
    expect(escapeHtml(`'"<>&`)).toBe('&#39;&quot;&lt;&gt;&amp;');
  });
});
