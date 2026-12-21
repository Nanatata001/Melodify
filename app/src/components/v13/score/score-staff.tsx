import { useI18n } from '@/lib/v13/i18n';
import { memo, useMemo } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import Svg, { Ellipse, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { mod12 } from '@/lib/v13/score-bridge';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';

import { scoreStyles } from './score-controls';
import { thaiPitch, type ScoreEntry } from './score-model';
import { scoreStrings } from './strings';

const staffWidth = 1100;
const staffLines = [68, 82, 96, 110, 124];
const STAFF_LEFT = 96;
const STAFF_RIGHT = 1075;
const MIN_STEP = 30; // narrowest gap between onsets before noteheads and Thai labels collide
const MIN_BAR = 170;
const diatonicSteps = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const naturalPitches = [0, 2, 4, 5, 7, 9, 11];

function staffY(midi: number) {
  return 138 - ((Math.floor(midi / 12) - 5) * 7 + diatonicSteps[mod12(midi)]) * 7;
}

function staffMidi(y: number) {
  const step = Math.max(-14, Math.min(21, Math.round((138 - y) / 7)));
  return 60 + Math.floor(step / 7) * 12 + naturalPitches[((step % 7) + 7) % 7];
}

function layoutStaff(entries: ScoreEntry[], bpm: number) {
  const measureMs = 240000 / (bpm || 108);
  const measures = new Map<number, ScoreEntry[]>();
  for (const entry of entries) {
    const measure = Math.floor(entry.startMs / measureMs + 1e-7);
    measures.set(measure, [...(measures.get(measure) ?? []), entry]);
  }
  const onsetsOf = (items: ScoreEntry[]) => [...new Set(items.map(({ startMs }) => startMs))].sort((x, y) => x - y);
  const need = (items: ScoreEntry[]) => Math.max(MIN_BAR, 60 + (onsetsOf(items).length - 1) * MIN_STEP);
  // Pack bars into systems by the room their notes need (at most 4 per line) so dense bars never overlap.
  const room = STAFF_RIGHT - STAFF_LEFT;
  const systems: number[][] = [[]];
  let used = 0;
  for (let m = 0; m <= Math.max(0, ...measures.keys()); m++) {
    const w = Math.min(room, need(measures.get(m) ?? []));
    const current = systems[systems.length - 1];
    if (current.length && (current.length >= 4 || used + w > room)) {
      systems.push([]);
      used = 0;
    }
    systems[systems.length - 1].push(m);
    used += w;
  }
  return systems.map((bars, system) => {
    const widths = bars.map((m) => Math.min(room, need(measures.get(m) ?? [])));
    const total = widths.reduce((sum, w) => sum + w, 0);
    // Fill the line, except a short last line keeps its natural spacing.
    const stretch = system < systems.length - 1 || total > room * 0.7 ? room / total : 1;
    let left = STAFF_LEFT;
    const edges = widths.map((w) => {
      const edge = { left, right: left + w * stretch };
      left = edge.right;
      return edge;
    });
    const positioned = bars.flatMap((m, bar) => {
      const items = measures.get(m) ?? [];
      const onsets = onsetsOf(items);
      const distance = edges[bar].right - edges[bar].left - 36;
      const step = Math.min(56, distance / Math.max(1, onsets.length - 1));
      const chordRows = new Map<number, number>();
      return items.map((entry) => {
        const chordRow = chordRows.get(entry.startMs) ?? 0;
        if (entry.item.type === 'chord') chordRows.set(entry.startMs, chordRow + 1);
        return {
          ...entry,
          x: edges[bar].left + 24 + onsets.indexOf(entry.startMs) * step,
          chordRow,
        };
      });
    });
    const yPositions = positioned.flatMap(({ item }) => item.type === 'note' ? [staffY(item.midi)] : []);
    const chordSpace = positioned.reduce((max, entry) => entry.item.type === 'chord' ? Math.max(max, entry.chordRow * 25) : max, 0);
    const top = yPositions.reduce((min, y) => Math.min(min, y - 54), 0) - chordSpace;
    const labelY = yPositions.reduce((max, y) => Math.max(max, y + 53), 168);
    return { system, positioned, barRight: edges.map((e) => e.right), labelY, top, height: labelY + 17 - top };
  });
}

interface StaffProps {
  entries: ScoreEntry[];
  bpm: number;
  paper: boolean;
  width: number;
  zoom: number;
  activeId?: string;
  selectedId: string | null;
  onAdd: (midi: number) => void;
  onHoverPitch?: (midi: number | null) => void;
}

export const ScoreStaff = memo(function ScoreStaff({ entries, bpm, paper, width, zoom, activeId, selectedId, onAdd, onHoverPitch }: StaffProps) {
  const { t } = useI18n();
  const rows = useMemo(() => layoutStaff(entries, bpm), [entries, bpm]);
  const drawWidth = paper ? Math.min(staffWidth, Math.max(1, width - 22)) : staffWidth * zoom / 100;
  const scale = drawWidth / staffWidth;
  const line = paper ? '#4a5160' : '#3a4254';
  const ink = paper ? '#14171e' : T.text;
  const accent = paper ? '#8a621c' : T.accent;
  const muted = paper ? '#5b6374' : T.text2;
  const notation = rows.map(({ system, positioned, barRight, top, height, labelY }) => (
    <View key={system} nativeID={`score-staff-row-${system}`} style={{ width: drawWidth, height: height * scale }}>
      <View pointerEvents="none" accessibilityElementsHidden={!paper} importantForAccessibility={paper ? 'auto' : 'no-hide-descendants'}>
        <Svg accessibilityLabel={t(scoreStrings.staff)} width={drawWidth} height={height * scale} viewBox={`0 ${top} ${staffWidth} ${height}`}>
          {staffLines.map((y) => <Line key={y} x1={20} x2={barRight.at(-1) ?? STAFF_RIGHT} y1={y} y2={y} stroke={line} strokeWidth={1.2} />)}
          {barRight.map((x) => <Line key={x} x1={x} x2={x} y1={68} y2={124} stroke={line} strokeWidth={1.2} />)}
          <Path d="M49 115 C38 117 31 112 32 104 C33 92 55 85 54 75 C54 67 47 68 45 77 C42 89 47 108 50 121 C53 136 45 139 40 131 M39 107 C35 99 44 93 52 98 C64 106 54 118 44 115"
            stroke={accent} strokeWidth={3} strokeLinecap="round" fill="none" />
          <Ellipse cx={40} cy={130} rx={3.5} ry={3.5} fill={accent} />
          {[92, 116].map((y) => <SvgText key={y} x={72} y={y} fill={muted} fontSize={18} fontFamily={F.numBold}>4</SvgText>)}
          {positioned.map(({ item, x, chordRow }) => {
            const active = !paper && item.id === activeId;
            const color = active || (!paper && item.id === selectedId) ? accent : ink;
            if (item.type === 'chord') {
              const badgeY = top + 14 + chordRow * 25;
              return (
                <G key={item.id}>
                  <Rect x={x - 18} y={badgeY} width={44} height={22} rx={6} fill={paper ? '#ece3cf' : T.accentSoft} stroke={accent} />
                  <SvgText x={x + 4} y={badgeY + 15} textAnchor="middle" fontFamily={F.bold} fontSize={12} fill={accent}>{item.chord}</SvgText>
                </G>
              );
            }
            if (item.type === 'rest') {
              return (
                <G key={item.id} x={x} fill={color}>
                  {item.dur >= 2
                    ? <Rect x={-8} y={item.dur >= 4 ? 82 : 90} width={16} height={6} />
                    : item.dur <= 0.5
                      ? <Path d="M-7 91 C-3 86 0 93 0 95 L8 91 L1 113 L-2 113 L4 96 Q-6 101-7 91Z" />
                      : <Path d="M-4 83 L7 96 L1 102 L6 110 Q-4 107 1 116 Q-11 108-3 106 L-7 100 L0 94Z" />}
                  <SvgText y={labelY} textAnchor="middle" fill={muted} fontSize={13}>-</SvgText>
                </G>
              );
            }
            const y = staffY(item.midi);
            const up = y >= 96;
            const stemX = x + (up ? 7 : -7);
            const stemEnd = y + (up ? -34 : 34);
            const ledgerCount = y >= 138 ? Math.floor((y - 138) / 14) + 1 : y <= 54 ? Math.floor((54 - y) / 14) + 1 : 0;
            return (
              <G key={item.id}>
                {active && <Line x1={x} x2={x} y1={top + 40} y2={labelY + 6} stroke={accent} strokeDasharray="4 3" opacity={0.6} />}
                {Array.from({ length: ledgerCount }, (_, index) => {
                  const ly = y >= 138 ? 138 + index * 14 : 54 - index * 14;
                  return <Line key={ly} x1={x - 13} x2={x + 13} y1={ly} y2={ly} stroke={line} />;
                })}
                {thaiPitch(item.midi).includes('#') && <SvgText x={x - 19} y={y + 5} fill={accent} fontSize={15}>♯</SvgText>}
                <Ellipse cx={x} cy={y} rx={7.8} ry={5.6} transform={`rotate(-18 ${x} ${y})`}
                  fill={item.dur >= 2 ? 'none' : color} stroke={color} strokeWidth={2} />
                {item.dur < 4 && <Line x1={stemX} x2={stemX} y1={y} y2={stemEnd} stroke={color} strokeWidth={1.8} />}
                {item.dur <= 0.5 && <Path d={`M${stemX} ${stemEnd} q10 ${up ? 6 : -6} 7 ${up ? 12 : -12}`}
                  stroke={color} strokeWidth={2} fill="none" />}
                <SvgText x={x} y={labelY} textAnchor="middle" fontFamily={F.semibold} fontSize={13} fill={accent}>{thaiPitch(item.midi)}</SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      {!paper && (
        <Pressable accessibilityRole="button" accessibilityLabel={t(scoreStrings.staffAdd)}
          onPress={({ nativeEvent }) => {
            // React Native Web dispatches a DOM click and native dispatches a responder event.
            const click = nativeEvent as unknown as MouseEvent;
            const y = Platform.OS === 'web' ? (click.detail > 0 ? click.offsetY : undefined) : nativeEvent.locationY;
            onAdd(y === undefined ? 64 : staffMidi(top + y / scale));
          }}
          onPointerMove={Platform.OS === 'web' && onHoverPitch ? (event) => {
            const bounds = (event.currentTarget as unknown as HTMLElement).getBoundingClientRect();
            onHoverPitch(staffMidi(top + (event.nativeEvent.clientY - bounds.top) / scale));
          } : undefined}
          onHoverOut={onHoverPitch ? () => onHoverPitch(null) : undefined}
          style={[
            { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
            Platform.OS === 'web' && { cursor: 'crosshair' },
          ]} />
      )}
    </View>
  ));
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
