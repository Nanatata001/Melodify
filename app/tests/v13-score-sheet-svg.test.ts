import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import { renderScoreSheet } from '@/lib/v13/score-sheet-svg';
import { createV13Project } from '@/state/v13-store';
import type { CompositionItem } from '@/types/v13';

function draw(...notes: [midi: number, dur: number, extra?: object][]) {
  const compositionItems = notes.map(([midi, dur, extra], i) => ({ id: `n${i}`, type: 'note', midi, dur, ...extra }) as CompositionItem);
  const project = createV13Project({ title: 'T', bpm: 120, instrument: 'guitar', tuning: 'standard', compositionItems });
  const sheet = compositionItemsToSheet(compositionItems, { bpm: 120, instrument: 'guitar', tuning: 'standard' });
  return renderScoreSheet(sheet, project, 'tab_only', { width: 720, fonts: { text: 'a', bold: 'b' } }).map((b) => b.svg).join('');
}
const ties = (svg: string) => svg.match(/>\(\d+\)</g)?.length ?? 0;

test('lengths with no single note value, or crossing a barline, are written as tied notes', () => {
  expect(ties(draw([64, 1], [64, 3]))).toBe(0);
  expect(ties(draw([64, 1.25], [64, 2.75]))).toBe(2); // 4+1 and 8+3 sixteenths
  const crossing = draw([64, 3], [64, 2]);
  expect(ties(crossing)).toBe(1);
  expect(crossing).toContain('>2</text>'); // the second bar exists
});

test('a slide only reaches a note on the same string', () => {
  const slideLength = (svg: string) => {
    const [, x1, x2] = svg.match(/<line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)" y2="[\d.]+" stroke="#111111" stroke-width="1.3"/)!;
    return Number(x2) - Number(x1);
  };
  expect(slideLength(draw([76, 2, { slide: true }], [79, 2]))).toBeGreaterThan(20);
  expect(slideLength(draw([76, 2, { slide: true }], [40, 2]))).toBeCloseTo(11);
});

test('chords without notes get bars of rests, with the names spread over the beats', () => {
  const compositionItems = ['Am', 'C', 'G', 'F', 'Cmaj7'].map((chord, i) => ({ id: `c${i}`, type: 'chord', chord, dur: 1 }) as CompositionItem);
  const project = createV13Project({ title: 'T', bpm: 120, compositionItems });
  const svg = renderScoreSheet(compositionItemsToSheet(compositionItems, { bpm: 120 }), project, 'tab_only', { width: 720, fonts: { text: 'a', bold: 'b' } })
    .map((b) => b.svg).join('');
  const xs = [...svg.matchAll(/<text x="([\d.]+)" y="27" [^>]*>(Am|C|G|F|Cmaj7)</g)].map(([, x]) => Number(x));
  expect(xs).toHaveLength(5);
  xs.slice(1).forEach((x, i) => expect(x - xs[i]).toBeGreaterThan(18));
  expect(svg).toContain('>2</text>');
});

test('a note no string can play takes a string its chord leaves free', () => {
  const svg = draw([64, 1, { startMs: 0, stringIdx: 0, fret: 0 }], [30, 1, { startMs: 0 }]);
  const row = (label: string) => svg.match(new RegExp(`y="([\\d.]+)" font-size="13.5"[^>]*>${label}<`))![1];
  expect(row('\\?')).not.toBe(row('0'));
});

test('the phin neck under the title grows with the title and stays on the page', () => {
  const heading = (title: string, width: number, instrument: 'phin' | 'guitar' = 'phin') => {
    const project = createV13Project({ title, bpm: 120, instrument, compositionItems: [] });
    const sheet = compositionItemsToSheet([], { bpm: 120, instrument, tuning: project.tuning });
    return renderScoreSheet(sheet, project, 'tab_only', { width, fonts: { text: 'a', bold: 'b' } })[0].svg;
  };
  const ends = (svg: string) => [...svg.matchAll(/translate\(([\d.]+) 44\)/g)].map((m) => Number(m[1]));
  const neck = (svg: string) => ends(svg)[1] - ends(svg)[0];
  expect(neck(heading('ลายเต้ยโขงประยุกต์', 720))).toBeGreaterThan(neck(heading('เซิ้ง', 720)));
  for (const width of [400, 720]) {
    const [from, to] = ends(heading('ลายสุดสะแนน '.repeat(20), width));
    expect(from).toBeGreaterThan(36 + 62); // clear of the logo, with the body to its left
    expect(to + 41).toBeLessThanOrEqual(width);
  }
  expect(ends(heading('Song', 720, 'guitar'))).toEqual([]);
});

test('a hammer-on ends on the marked fret even when it is the final note', () => {
  const svg = draw([67, 1, { stringIdx: 0, fret: 3, fingerLocked: true }],
    [69, 1, { stringIdx: 0, fret: 5, fingerLocked: true, tag: 'h' }]);
  expect(svg).toMatch(/<path [^>]*Q[^>]*stroke-width="1.1"[^>]*\/>\s*<text [^>]*>H<\/text>/);
});
