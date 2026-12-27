import type { ScoreEntry } from '@/components/v13/score/score-model';
import { beamGroups, layoutStaffSystems, slotAtX, staffColumns } from '@/components/v13/score/staff-layout';

// 120 BPM: a beat is 500 ms, a 16th 125 ms.
const note = (id: string, midi: number, startMs: number, endMs: number) =>
  ({ item: { id, type: 'note', midi, dur: 1 }, startMs, endMs, note: undefined }) as ScoreEntry;
const shape = (entries: ScoreEntry[]) =>
  staffColumns(entries, 120).map(({ slot, value, notes }) => [slot, value, notes.map(({ item }) => (item.type === 'note' ? item.midi : 0))]);

test('a strum shares one column, notes read to the next onset and a beat of silence becomes rests', () => {
  const entries = [
    note('low', 52, 0, 240), note('mid', 59, 12, 228), note('high', 64, 25, 215),
    note('d', 60, 250, 500), note('e', 62, 500, 600), note('f', 64, 1500, 2000),
  ];
  expect(shape(entries)).toEqual([
    [0, 2, [64, 59, 52]], [2, 2, [60]], [4, 1, [62]],
    [5, 1, []], [6, 2, []], [8, 4, []],
    [12, 4, [64]],
  ]);
  expect(beamGroups(staffColumns(entries, 120)).map((group) => group.map(({ slot }) => slot))).toEqual([[0, 2]]);
});

test('an empty bar is one whole rest and the last bar is filled with rests', () => {
  expect(shape([note('a', 60, 0, 2000), note('b', 62, 4000, 4500)])).toEqual([
    [0, 16, [60]], [16, 16, []], [32, 4, [62]], [36, 4, []], [40, 8, []],
  ]);
});

test('a length no single note can show is written as tied notes', () => {
  const tied = (entries: ScoreEntry[]) => staffColumns(entries, 120).map((column) => [column.slot, column.value, !!column.tied]);
  expect(tied([note('a', 60, 0, 1500), note('b', 62, 1500, 2500), note('c', 64, 2500, 4000)])) // over the barline
    .toEqual([[0, 12, false], [12, 4, false], [16, 4, true], [20, 12, false]]);
  expect(tied([note('a', 60, 0, 1250), note('b', 62, 1250, 2000)])).toEqual([[0, 8, false], [8, 2, true], [10, 6, false]]); // 2.5 beats
  expect(tied([note('a', 60, 0, 1500), note('b', 62, 1500, 2130)])).toEqual([[0, 12, false], [12, 4, false]]); // a hair past the end
});

test('dense bars take more room, beats line up and full lines are justified', () => {
  const sixteenths = Array.from({ length: 32 }, (_, i) => note(`s${i}`, 60 + (i % 5), i * 125, i * 125 + 125));
  const quarters = Array.from({ length: 16 }, (_, i) => note(`q${i}`, 67, 4000 + i * 500, 4500 + i * 500));
  const systems = layoutStaffSystems([...sixteenths, ...quarters], 120, 1100);
  expect(systems.map(({ bars }) => bars.map(({ index }) => index))).toEqual([[0, 1], [2, 3, 4, 5]]);
  expect(systems[1].bars[3].right).toBeCloseTo(1075);
  const xs = systems[1].columns.filter(({ bar }) => bar === 2).map(({ x }) => x);
  expect(xs[2] - xs[1]).toBeCloseTo(xs[1] - xs[0]);
  expect(beamGroups(systems[0].columns).map((group) => group.length)).toEqual(Array(8).fill(4));
});

test('a press on the staff finds the notes or the beat under it, and writing leaves an empty bar', () => {
  const entries = [note('a', 60, 0, 500), note('b', 62, 1000, 1500)]; // beats 1 and 3
  const [system, ...rest] = layoutStaffSystems(entries, 120, 1100, true);
  expect(rest).toEqual([]);
  expect(system.bars).toHaveLength(2);
  expect(layoutStaffSystems(entries, 120, 1100)[0].bars).toHaveLength(1);
  const [first, second] = system.bars;
  expect(slotAtX(system, system.columns[0].x + 10, 1)).toBe(0);
  expect(slotAtX(system, first.beats[1] - 4, 1)).toBe(4);
  expect(slotAtX(system, first.beats[1] + 22, 0.5)).toBe(6); // an eighth can start on the half beat
  expect(slotAtX(system, first.right - 1, 1)).toBe(12); // stays in the bar that was pressed
  expect(slotAtX(system, second.left + 1, 1)).toBe(16);
  expect(slotAtX(system, second.right + 50, 1)).toBe(28);
});
