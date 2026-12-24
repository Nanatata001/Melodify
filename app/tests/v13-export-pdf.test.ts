import { buildPdf } from '@/lib/v13/export-pdf';
import { exportPrintableA4Html, scorePages } from '@/lib/v13/export-tab';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import { createV13Project } from '@/state/v13-store';
import type { CompositionItem } from '@/types/v13';

test('the PDF index points at every object, and the Thai title survives', () => {
  const page = { data: new Uint8Array([0x78, 0x9c, 0xff, 0x00]), width: 1, height: 1 };
  const pdf = Array.from(buildPdf([page, page], 'ลาย'), (byte) => String.fromCharCode(byte)).join('');
  const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
  expect(pdf.slice(start, start + 4)).toBe('xref');
  const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
  expect(offsets).toHaveLength(3 + 2 * 3);
  offsets.forEach((at, i) => expect(pdf.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
  expect(pdf).toContain('/Count 2');
  expect(pdf).toContain('<feff0e250e320e22>');
});

test('a long song breaks into numbered pages without a heading left alone at the foot', () => {
  for (const bars of [20, 22, 24, 26, 28, 60]) {
    const compositionItems = Array.from({ length: bars * 4 }, (_, i) => ({ id: `n${i}`, type: 'note', midi: 64, dur: 1 }) as CompositionItem);
    const project = createV13Project({ title: 'T', bpm: 120, instrument: 'phin', compositionItems });
    const sheet = compositionItemsToSheet(compositionItems, { bpm: 120, instrument: 'phin', tuning: project.tuning });
    const pages = scorePages(sheet, project, 'tab_thai');
    pages.forEach((page, i) => expect(page).toContain(`>${i + 1} / ${pages.length}</text>`));
    const heading = pages.find((page) => page.includes('โน้ตไทย 8 ห้อง'))!;
    expect(heading.split('โน้ตไทย 8 ห้อง')[1].match(/<svg /g)).not.toBeNull();
    expect(exportPrintableA4Html(sheet, project, 'tab_thai').match(/210mm/g)).toHaveLength(pages.length);
  }
});
