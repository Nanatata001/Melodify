import { useI18n } from '@/lib/v13/i18n';
import { memo, useMemo } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { pressedState } from '@/components/v13/glass/primitives';
import { mod12 } from '@/lib/v13/score-bridge';
import { SKIP_OFFSCREEN } from '@/hooks/use-layout';
import { useStableRows } from '@/hooks/use-stable-rows';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';

import { scoreStyles } from './score-controls';
import { pitchName, thaiPitch, type ScoreEntry } from './score-model';
import { beamGroups, layoutStaffSystems, slotAtX, type PlacedColumn, type StaffSystemLayout } from './staff-layout';
import { scoreStrings, unsureStrings } from './strings';

const PAPER_WIDTH = 1100;
const MIN_WIDTH = 320;
const MAX_WIDTH = 1600;
const staffLines = [68, 82, 96, 110, 124];
const MIDDLE = 96;
const STEM = 34;
const diatonicSteps = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const flatSteps = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const naturalPitches = [0, 2, 4, 5, 7, 9, 11];
const CLEF = 'M49 115 C38 117 31 112 32 104 C33 92 55 85 54 75 C54 67 47 68 45 77 C42 89 47 108 50 121 C53 136 45 139 40 131 M39 107 C35 99 44 93 52 98 C64 106 54 118 44 115';
const QUARTER_REST = 'M-4 83 L7 96 L1 102 L6 110 Q-4 107 1 116 Q-11 108-3 106 L-7 100 L0 94Z';
const EIGHTH_REST = 'M-7 91 C-3 86 0 93 0 95 L8 91 L1 113 L-2 113 L4 96 Q-6 101-7 91Z';

function staffY(midi: number, flats: boolean) {
  return 138 - ((Math.floor(midi / 12) - 5) * 7 + (flats ? flatSteps : diatonicSteps)[mod12(midi)]) * 7;
}

function staffMidi(y: number) {
  const step = Math.max(-14, Math.min(21, Math.round((138 - y) / 7)));
  return 60 + Math.floor(step / 7) * 12 + naturalPitches[((step % 7) + 7) % 7];
}

type Head = { entry: ScoreEntry; midi: number; y: number; dx: number };
type Stem = { up: boolean; end: number; flags: number };

/** Heads, stems and beams of one line; stems follow the beam group, or the column when unbeamed. */
function engrave(system: StaffSystemLayout, flats: boolean) {
  const heads = new Map<PlacedColumn, Head[]>();
  for (const column of system.columns) {
    if (!column.notes.length) continue;
    const seen = new Set<number>();
    heads.set(column, column.notes.flatMap((entry) => {
      const midi = entry.item.type === 'note' ? entry.item.midi : 0;
      if (seen.has(midi)) return [];
      seen.add(midi);
      return [{ entry, midi, y: staffY(midi, flats), dx: 0 }];
    }));
  }
  const span = (column: PlacedColumn) => {
    const ys = heads.get(column)!.map(({ y }) => y);
    return [Math.min(...ys), Math.max(...ys)] as const;
  };
  const stemsUp = (columns: PlacedColumn[]) =>
    columns.reduce((total, column) => total + (span(column)[0] + span(column)[1]) / 2, 0) / columns.length > MIDDLE;
  const natural = (column: PlacedColumn, up: boolean) => (up ? span(column)[0] - STEM : span(column)[1] + STEM);
  const stemX = (column: PlacedColumn, up: boolean) => column.x + (up ? 7 : -7);

  const stems = new Map<PlacedColumn, Stem>();
  const beams: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const group of beamGroups(system.columns)) {
    const up = stemsUp(group);
    const xs = group.map((column) => stemX(column, up));
    const ends = group.map((column) => natural(column, up));
    const run = xs[xs.length - 1] - xs[0] || 1;
    const rise = Math.max(-8, Math.min(8, ends[ends.length - 1] - ends[0]));
    const slope = (x: number) => (rise * (x - xs[0])) / run;
    // Slide the beam until every stem is at least its natural length.
    const offsets = ends.map((end, i) => end - slope(xs[i]));
    const base = up ? Math.min(...offsets) : Math.max(...offsets);
    const beamY = (x: number) => base + slope(x);
    group.forEach((column, i) => stems.set(column, { up, end: beamY(xs[i]), flags: 0 }));
    beams.push({ x1: xs[0], y1: beamY(xs[0]), x2: xs[xs.length - 1], y2: beamY(xs[xs.length - 1]) });
    const inner = up ? 9 : -9;
    group.forEach((column, i) => {
      if (column.value !== 1) return;
      if (group[i + 1]?.value === 1) {
        beams.push({ x1: xs[i], y1: beamY(xs[i]) + inner, x2: xs[i + 1], y2: beamY(xs[i + 1]) + inner });
      } else if (group[i - 1]?.value !== 1) {
        const to = xs[i] + (i > 0 ? -10 : 10);
        beams.push({ x1: xs[i], y1: beamY(xs[i]) + inner, x2: to, y2: beamY(to) + inner });
      }
    });
  }
  for (const column of heads.keys()) {
    if (stems.has(column) || column.value >= 16) continue;
    const up = stemsUp([column]);
    stems.set(column, { up, end: natural(column, up), flags: column.value === 1 ? 2 : column.value <= 3 ? 1 : 0 });
  }
  // A second in a chord sits on the other side of the stem.
  for (const [column, list] of heads) {
    const up = stems.get(column)?.up ?? true;
    list.sort((a, b) => (up ? b.y - a.y : a.y - b.y));
    list.forEach((head, i) => {
      const previous = list[i - 1];
      if (previous && Math.abs(head.y - previous.y) === 7 && !previous.dx) head.dx = up ? 15 : -15;
    });
  }

  let high = 56;
  let low = 136;
  for (const [column] of heads) {
    const [top, bottom] = span(column);
    const stem = stems.get(column);
    high = Math.min(high, top - 8, stem?.up ? stem.end : top);
    low = Math.max(low, bottom + 8, stem && !stem.up ? stem.end : bottom);
  }
  const numberY = Math.min(60, high - 6);
  // Chord names that would touch go one row up.
  const rowEnds: number[] = [];
  const chordY = system.chords.map(({ x }) => {
    const free = rowEnds.findIndex((end) => end <= x - 20);
    const row = free < 0 ? rowEnds.length : free;
    rowEnds[row] = x + 26;
    return numberY - 40 - row * 26;
  });
  const top = numberY - 14 - (rowEnds.length ? rowEnds.length * 26 + 4 : 0);
  const labelY = Math.max(162, low + 22);
  return { heads, stems, beams, numberY, chordY, top, labelY, height: labelY + 8 - top, stemX };
}

interface SystemProps {
  system: StaffSystemLayout;
  /** the sheet's ด */
  doMidi: number;
  /** the key is written with flats */
  flats: boolean;
  paper: boolean;
  scale: number;
  activeId?: string;
  selectedId?: string;
  /** bar under the playhead, -1 when it is on another line */
  activeBar: number;
  loopA: number;
  loopB: number;
  last: boolean;
  noteBeats: number;
  onAdd?: (midi: number, slot?: number) => void;
  onHoverPitch?: (midi: number | null) => void;
  onPressBar?: (bar: number) => void;
  onSelect?: (entry: ScoreEntry) => void;
}

const StaffSystem = memo(function StaffSystem({
  system, doMidi, flats, paper, scale, activeId, selectedId, activeBar, loopA, loopB, last, noteBeats, onAdd, onHoverPitch, onPressBar, onSelect,
}: SystemProps) {
  const { t } = useI18n();
  const { heads, stems, beams, numberY, chordY, top, labelY, height, stemX } = useMemo(() => engrave(system, flats), [system, flats]);
  const line = paper ? '#4a5160' : '#606b80'; // 3:1 or better on the dark card
  const lineWidth = paper ? 1.2 : 1.6;
  const ink = paper ? '#14171e' : T.text;
  const accent = paper ? '#8a621c' : T.accent;
  const muted = paper ? '#5b6374' : T.text2;
  const lastBar = system.bars[system.bars.length - 1];
  const right = lastBar.right;
  const bars = `${system.bars[0].index + 1}${system.bars.length > 1 ? `–${lastBar.index + 1}` : ''}`;

  return (
    <View nativeID={`score-staff-bar-${system.bars[0].index}`} style={[{ width: system.width * scale, height: height * scale }, !paper && SKIP_OFFSCREEN]}>
      <View pointerEvents="none" accessibilityElementsHidden={!paper} importantForAccessibility={paper ? 'auto' : 'no-hide-descendants'}>
        <Svg accessibilityLabel={t(scoreStrings.staff)} width={system.width * scale} height={height * scale}
          viewBox={`0 ${top} ${system.width} ${height}`}>
          {system.bars.map((bar) => bar.index === activeBar && (
            <Rect key={`now-${bar.index}`} x={bar.left + 2} y={numberY - 12} width={bar.right - bar.left - 4} height={labelY - numberY + 20}
              rx={8} fill={accent} opacity={0.1} />
          ))}
          {staffLines.map((y) => <Line key={y} x1={20} x2={right} y1={y} y2={y} stroke={line} strokeWidth={lineWidth} />)}
          {system.bars.map((bar, i) => last && i === system.bars.length - 1 ? (
            <G key={`bar-${bar.index}`}>
              <Line x1={bar.right - 6} x2={bar.right - 6} y1={68} y2={124} stroke={line} strokeWidth={lineWidth} />
              <Line x1={bar.right - 1.5} x2={bar.right - 1.5} y1={68} y2={124} stroke={ink} strokeWidth={3} />
            </G>
          ) : <Line key={`bar-${bar.index}`} x1={bar.right} x2={bar.right} y1={68} y2={124} stroke={line} strokeWidth={lineWidth} />)}
          <Path d={CLEF} stroke={accent} strokeWidth={3} strokeLinecap="round" fill="none" />
          <Ellipse cx={40} cy={130} rx={3.5} ry={3.5} fill={accent} />
          {system.index === 0 && [92, 116].map((y) => <SvgText key={y} x={72} y={y} fill={muted} fontSize={18} fontFamily={F.numBold}>4</SvgText>)}
          {system.bars.map((bar) => {
            const now = bar.index === activeBar;
            return (
              <SvgText key={`no-${bar.index}`} x={bar.left + 4} y={numberY} fill={now ? accent : muted}
                fontSize={now ? 13 : 11} fontFamily={now ? F.numBold : F.num}>{bar.index + 1}</SvgText>
            );
          })}
          {system.chords.map(({ entry, x }, i) => {
            const y = chordY[i];
            const on = !paper && (entry.item.id === activeId || entry.item.id === selectedId);
            return entry.item.type === 'chord' && (
              <G key={entry.item.id}>
                <Rect x={x - 20} y={y} width={44} height={22} rx={6} fill={paper ? '#ece3cf' : T.accentSoft} stroke={accent}
                  strokeWidth={on ? 2 : 1} />
                <SvgText x={x + 2} y={y + 15} textAnchor="middle" fontFamily={F.bold} fontSize={12} fill={accent}>{entry.item.chord}</SvgText>
              </G>
            );
          })}
          {system.columns.map((column, i) => {
            const list = heads.get(column);
            if (!list) {
              const on = !paper && !!column.rest && (column.rest.item.id === activeId || column.rest.item.id === selectedId);
              const v = column.value;
              return (
                <G key={`r-${column.slot}`} x={column.x} fill={on ? accent : ink} opacity={column.rest ? 1 : 0.75}>
                  {v >= 8 ? <Rect x={-8} y={v >= 16 ? 82 : 90} width={16} height={6} />
                    : v >= 4 ? <Path d={QUARTER_REST} />
                      : v >= 2 ? <Path d={EIGHTH_REST} />
                        : <G><Path d={EIGHTH_REST} /><Path d={EIGHTH_REST} transform="translate(-3 10)" /></G>}
                  {(v === 12 || v === 6 || v === 3) && <Circle cx={12} cy={89} r={2.2} />}
                </G>
              );
            }
            const stem = stems.get(column);
            const hollow = column.value >= 8;
            const dotted = column.value === 12 || column.value === 6 || column.value === 3;
            const active = !paper && list.some(({ entry }) => entry.item.id === activeId);
            const selected = !paper && list.some(({ entry }) => entry.item.id === selectedId);
            const label = thaiPitch(column.notes[0].item.type === 'note' ? column.notes[0].item.midi : 0, doMidi);
            const unsure = !paper && list.some(({ entry }) => entry.item.type === 'note' && entry.item.unsure);
            const [highY, lowY] = [Math.min(...list.map(({ y }) => y)), Math.max(...list.map(({ y }) => y))];
            const sx = stem ? stemX(column, stem.up) : column.x;
            const tieFrom = system.columns[i - 1]?.x ?? column.x - 30; // the note it continues is on the line above
            const dotX = column.x + 13 + (list.some(({ dx }) => dx > 0) ? 15 : 0);
            return (
              <G key={`c-${column.slot}`}>
                {active && <Line x1={column.x} x2={column.x} y1={numberY + 4} y2={labelY - 16} stroke={accent} strokeDasharray="4 3" opacity={0.6} />}
                {list.map(({ entry, midi, y, dx }) => {
                  const color = !paper && (entry.item.id === activeId || entry.item.id === selectedId) ? accent : ink;
                  const x = column.x + dx;
                  const ledgers = y >= 138 ? Math.floor((y - 138) / 14) + 1 : y <= 54 ? Math.floor((54 - y) / 14) + 1 : 0;
                  return (
                    <G key={entry.item.id}>
                      {Array.from({ length: ledgers }, (_, index) => {
                        const ly = y >= 138 ? 138 + index * 14 : 54 - index * 14;
                        return <Line key={ly} x1={x - 13} x2={x + 13} y1={ly} y2={ly} stroke={line} strokeWidth={paper ? 1 : lineWidth} />;
                      })}
                      {column.tied ? <Path d={`M${tieFrom + 9} ${y + 8} Q${(tieFrom + column.x) / 2} ${y + 17} ${column.x - 9} ${y + 8}`} stroke={color} strokeWidth={1.8} fill="none" />
                        : pitchName(midi).includes('#') && <SvgText x={column.x - 19} y={y + 5} fill={accent} fontSize={15}>{flats ? '♭' : '♯'}</SvgText>}
                      <Ellipse cx={x} cy={y} rx={7.8} ry={5.6} transform={`rotate(-18 ${x} ${y})`}
                        fill={hollow ? 'none' : color} stroke={color} strokeWidth={2} />
                      {dotted && <Circle cx={dotX} cy={(y - 68) % 14 === 0 ? y - 4 : y} r={2.2} fill={color} />}
                    </G>
                  );
                })}
                {stem && (
                  <Line x1={sx} x2={sx} y1={stem.up ? lowY : highY} y2={stem.end} stroke={active || selected ? accent : ink} strokeWidth={1.8} />
                )}
                {stem && Array.from({ length: stem.flags }, (_, i) => {
                  const y = stem.end + (stem.up ? i * 8 : -i * 8);
                  return <Path key={i} d={`M${sx} ${y} q10 ${stem.up ? 6 : -6} 7 ${stem.up ? 12 : -12}`}
                    stroke={active || selected ? accent : ink} strokeWidth={2} fill="none" />;
                })}
                {active && !column.tied && <Rect x={column.x - 16} y={labelY - 14} width={32} height={19} rx={6} fill={accent} />}
                {!column.tied && <SvgText x={column.x} y={labelY} textAnchor="middle" fontFamily={F.semibold} fontSize={13}
                  fill={active ? T.accentInk : accent}>{unsure ? `${label}?` : label}</SvgText>}
              </G>
            );
          })}
          {beams.map((beam, i) => (
            <Line key={`beam-${i}`} x1={beam.x1} y1={beam.y1} x2={beam.x2} y2={beam.y2} stroke={ink} strokeWidth={5} />
          ))}
        </Svg>
      </View>
      {onAdd && (
        <Pressable accessibilityRole="button" accessibilityLabel={`${t(scoreStrings.staffAdd)} · ${t('tpBar', { n: bars })}`}
          onPress={({ nativeEvent }) => {
            // React Native Web dispatches a DOM click and native dispatches a responder event.
            const click = nativeEvent as unknown as MouseEvent;
            const web = Platform.OS === 'web';
            if (web && !click.detail) return onAdd(64); // keyboard: no place was pointed at, so it goes to the end
            const [x, y] = web ? [click.offsetX, click.offsetY] : [nativeEvent.locationX, nativeEvent.locationY];
            onAdd(staffMidi(top + y / scale), slotAtX(system, x / scale, noteBeats));
          }}
          onPointerMove={Platform.OS === 'web' && onHoverPitch ? (event) => {
            const bounds = (event.currentTarget as unknown as HTMLElement).getBoundingClientRect();
            onHoverPitch(staffMidi(top + (event.nativeEvent.clientY - bounds.top) / scale));
          } : undefined}
          onHoverOut={onHoverPitch ? () => onHoverPitch(null) : undefined}
          style={[StyleSheet.absoluteFill, Platform.OS === 'web' && { cursor: 'crosshair' }]} />
      )}
      {onSelect && system.columns.map((column) => {
        const list = heads.get(column);
        if (!list || column.tied) return null;
        const beat = 1 + (column.slot % 16) / 4;
        // one target per notehead so every note of a chord can be selected, by touch or screen reader
        return list.map(({ entry, midi, y, dx }) => (
          <Pressable key={`pick-${entry.item.id}`} accessibilityRole="button" hitSlop={list.length > 1 ? 0 : 4}
            accessibilityLabel={[t('scoreStaffNote', { bar: column.bar + 1, beat, note: `${thaiPitch(midi, doMidi)} (${pitchName(midi)})` }),
              entry.item.type === 'note' && entry.item.unsure && t(unsureStrings[entry.item.unsure])].filter(Boolean).join(' · ')}
            onPress={() => onSelect(entry)}
            style={[styles.pick, list.length > 1 && styles.pickChord, {
              left: (column.x + dx) * scale - 18, top: (y - top) * scale - (list.length > 1 ? 9 : 18),
            }]} />
        ));
      })}
      {onPressBar && system.bars.map((bar) => {
        const inLoop = bar.index >= loopA && bar.index <= loopB;
        return (
          <Pressable key={`loop-${bar.index}`} accessibilityRole="button" accessibilityLabel={t('tpLoopBar', { bar: bar.index + 1 })}
            accessibilityState={{ selected: inLoop }} {...pressedState(inLoop)} onPress={() => onPressBar(bar.index)}
            style={[styles.barButton, inLoop && styles.barButtonOn, {
              left: bar.left * scale, width: (bar.right - bar.left) * scale, height: Math.max(36, (68 - top) * scale),
            }]} />
        );
      })}
    </View>
  );
});

interface StaffProps {
  entries: ScoreEntry[];
  doMidi: number;
  flats?: boolean;
  bpm: number;
  paper: boolean;
  width: number;
  zoom: number;
  activeId?: string;
  activeBar?: number;
  selectedId: string | null;
  loopBars?: [number, number] | null;
  /** length of the next note in beats; sets how finely a click on the staff snaps */
  noteBeats?: number;
  onAdd?: (midi: number, slot?: number) => void;
  onHoverPitch?: (midi: number | null) => void;
  onPressBar?: (bar: number) => void;
  /** tap a note (its top note in a chord) to select and hear it */
  onSelect?: (entry: ScoreEntry) => void;
}

export const ScoreStaff = memo(function ScoreStaff({
  entries, doMidi, flats = false, bpm, paper, width, zoom, activeId, activeBar = -1, selectedId, loopBars, noteBeats = 1, onAdd, onHoverPitch, onPressBar, onSelect,
}: StaffProps) {
  const avail = Math.max(0, width - 22);
  // On screen the lines reflow to the card at the chosen zoom; paper keeps the A4 layout and scales it down.
  const units = paper || !avail ? PAPER_WIDTH : Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, avail / (zoom / 100))));
  const scale = paper ? Math.min(PAPER_WIDTH, Math.max(1, avail)) / PAPER_WIDTH : zoom / 100;
  const writing = !paper && !!onAdd;
  const systems = useStableRows(useMemo(() => layoutStaffSystems(entries, bpm, units, writing), [entries, bpm, units, writing]));
  const lineOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const system of systems) {
      for (const column of system.columns) {
        if (!column.tied) for (const entry of column.rest ? [column.rest] : column.notes) map.set(entry.item.id, system.index);
      }
      for (const { entry } of system.chords) map.set(entry.item.id, system.index);
    }
    return map;
  }, [systems]);
  const notation = systems.map((system) => {
    const first = system.bars[0].index;
    const last = system.bars[system.bars.length - 1].index;
    const mine = (id?: string | null) => (id && lineOf.get(id) === system.index ? id : undefined);
    const looped = loopBars && loopBars[1] >= first && loopBars[0] <= last;
    return (
      <StaffSystem key={system.index} system={system} doMidi={doMidi} flats={flats} paper={paper} scale={scale}
        activeId={mine(activeId)} selectedId={mine(selectedId)}
        activeBar={activeBar >= first && activeBar <= last ? activeBar : -1}
        loopA={looped ? loopBars[0] : -1} loopB={looped ? loopBars[1] : -1} last={system.index === systems.length - 1}
        noteBeats={noteBeats} onAdd={paper ? undefined : onAdd} onHoverPitch={onHoverPitch} onPressBar={paper ? undefined : onPressBar}
        onSelect={paper ? undefined : onSelect} />
    );
  });
  return (
    <View style={[scoreStyles.inset, { overflow: 'hidden', backgroundColor: paper ? '#ffffff' : '#0d0f16', borderColor: paper ? '#ddd8cc' : T.border }]}>
      {paper ? <View style={{ padding: 10 }}>{notation}</View> : (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 10 }}>
          <View>{notation}</View>
        </ScrollView>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  barButton: { position: 'absolute', top: 0, borderRadius: 8 },
  pick: { position: 'absolute', width: 36, height: 36, borderRadius: 18 },
  pickChord: { height: 18, borderRadius: 9 },
  barButtonOn: { backgroundColor: 'rgba(212,175,55,0.18)' },
});
