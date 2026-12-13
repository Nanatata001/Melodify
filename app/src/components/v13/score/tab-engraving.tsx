/**
 * Melody Studio v1.3 — Standard Guitar Pro TAB Engraving (React Native SVG)
 *
 * Crisp white-paper / black-ink (#ffffff / #111111) engraving:
 * - T A B clef, left closing bar, 4/4 time signature, measure numbers
 * - Stems & rhythmic beams below staff, double closing barline at end
 * - Articulations: H / P / ~ (legato), Slide (S + /), Accent (>), Tuplet bracket (6)
 * - Synced playhead cursor driven by currentTimeSec + offsetMs
 * - Default mode: 'tab_only' (Guitar Pro), 1-click toggle to 'tab_thai'
 */
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { BridgeSheet } from '@/lib/v13/score-bridge';
import { V13_DARK, V13_RADIUS, V13_SPACE } from '@/theme/v13-tokens';
import type { CompositionItem, TabDisplayMode } from '@/types/v13';

export interface TabEngravingProps {
  sheet: BridgeSheet;
  items: CompositionItem[];
  stringsCount: number;
  displayMode: TabDisplayMode;
  currentTimeSec: number;
  offsetMs: number;
  selectedNoteIndex: number | null;
  onSelectNote?: (noteIndex: number) => void;
}

const ROW_BARS = 4;
const STRING_GAP = 16;
const CLEF_W = 54;
const BAR_W = 190;
const PAD_X = 16;

export function TabEngraving({
  sheet,
  items,
  stringsCount,
  displayMode,
  currentTimeSec,
  offsetMs,
  selectedNoteIndex,
  onSelectNote,
}: TabEngravingProps) {
  const nStrings = Math.max(3, Math.min(6, stringsCount || 3));
  const noteItems = useMemo(
    () => items.filter((it): it is Extract<CompositionItem, { type: 'note' }> => it.type === 'note'),
    [items],
  );

  const playheadMs = Math.max(0, currentTimeSec * 1000 + offsetMs);
  const topPad = displayMode === 'tab_thai' ? 54 : 30;
  const staffH = (nStrings - 1) * STRING_GAP;
  const stemY1 = topPad + staffH + 8;
  const stemY2 = stemY1 + 18;
  const rowH = stemY2 + 24;

  // Group notes into measures (4 beats per measure or 8 notes per bar in free-time)
  const bars = useMemo(() => {
    const notes = sheet.notes;
    if (!notes.length) return [{ barIndex: 0, startMs: 0, endMs: 2000, notes: [] as typeof notes }];
    const msPerBar = sheet.bpm && sheet.bpm > 0 ? (60000 / sheet.bpm) * 4 : 2000;
    const grouped = new Map<number, typeof notes>();
    for (const n of notes) {
      const b = Math.max(0, Math.floor(n.start_ms / msPerBar));
      const arr = grouped.get(b) ?? [];
      arr.push(n);
      grouped.set(b, arr);
    }
    const maxBar = Math.max(...grouped.keys(), 3);
    const out: { barIndex: number; startMs: number; endMs: number; notes: typeof notes }[] = [];
    for (let b = 0; b <= maxBar; b++) {
      out.push({
        barIndex: b,
        startMs: b * msPerBar,
        endMs: (b + 1) * msPerBar,
        notes: grouped.get(b) ?? [],
      });
    }
    return out;
  }, [sheet]);

  const rows = useMemo(() => {
    const out: (typeof bars)[] = [];
    for (let i = 0; i < bars.length; i += ROW_BARS) {
      out.push(bars.slice(i, i + ROW_BARS));
    }
    return out;
  }, [bars]);

  const svgWidth = PAD_X * 2 + CLEF_W + ROW_BARS * BAR_W;

  return (
    <View style={styles.paperShell}>
      <View style={styles.paperHeader}>
        <Text style={styles.paperTitle}>
          {displayMode === 'tab_only' ? 'แท็บสากล (Guitar Pro TAB)' : 'แท็บสากล + โน้ตไทย'}
        </Text>
        <Text style={styles.paperMeta}>
          {`${nStrings} สาย · ${sheet.bpm ? `${sheet.bpm} BPM · 4/4` : 'Free-Time'}`}
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={styles.rowsContainer}>
          {rows.map((rowBars, rowIdx) => {
            const isFirstRow = rowIdx === 0;
            const isLastRow = rowIdx === rows.length - 1;
            const contentRight = PAD_X + CLEF_W + rowBars.length * BAR_W;
            const rowHitboxes: { index: number; x: number; y: number; label: string }[] = [];

            return (
              <View key={`row-${rowIdx}`} style={{ position: 'relative', width: svgWidth, height: rowH }}>
                <Svg width={svgWidth} height={rowH}>
                {/* Crisp white paper background */}
                <Rect x={0} y={0} width={svgWidth} height={rowH} fill={V13_DARK.paperBg} />

                {/* Left closing barline */}
                <Line
                  x1={PAD_X}
                  y1={topPad}
                  x2={PAD_X}
                  y2={topPad + staffH}
                  stroke={V13_DARK.paperInk}
                  strokeWidth={2}
                />

                {/* Horizontal TAB string lines */}
                {Array.from({ length: nStrings }).map((_, sIdx) => {
                  const y = topPad + sIdx * STRING_GAP;
                  return (
                    <Line
                      key={`str-${sIdx}`}
                      x1={PAD_X}
                      y1={y}
                      x2={contentRight}
                      y2={y}
                      stroke={V13_DARK.paperLine}
                      strokeWidth={1}
                    />
                  );
                })}

                {/* T A B Clef */}
                {(['T', 'A', 'B'] as const).map((ch, idx) => (
                  <SvgText
                    key={ch}
                    x={PAD_X + 14}
                    y={topPad + (staffH / 2) + (idx - 1) * Math.min(15, staffH / 2.6) + 4}
                    fill={V13_DARK.paperInk}
                    fontSize={12}
                    fontWeight="800"
                    textAnchor="middle"
                  >
                    {ch}
                  </SvgText>
                ))}

                {/* 4/4 Time Signature on first row */}
                {isFirstRow && sheet.bpm ? (
                  <G>
                    <SvgText
                      x={PAD_X + 38}
                      y={topPad + staffH * 0.35 + 4}
                      fill={V13_DARK.paperInk}
                      fontSize={13}
                      fontWeight="800"
                      textAnchor="middle"
                    >
                      4
                    </SvgText>
                    <SvgText
                      x={PAD_X + 38}
                      y={topPad + staffH * 0.78 + 4}
                      fill={V13_DARK.paperInk}
                      fontSize={13}
                      fontWeight="800"
                      textAnchor="middle"
                    >
                      4
                    </SvgText>
                  </G>
                ) : null}

                {/* Bars & Notes */}
                {rowBars.map((bar, localIdx) => {
                  const barX = PAD_X + CLEF_W + localIdx * BAR_W;
                  const barRight = barX + BAR_W;
                  const isFinalBar = isLastRow && localIdx === rowBars.length - 1;
                  const barSpanMs = Math.max(1, bar.endMs - bar.startMs);

                  // Playhead inside this bar
                  const hasPlayhead = playheadMs >= bar.startMs && playheadMs <= bar.endMs;
                  const playheadX = hasPlayhead
                    ? barX + 10 + ((playheadMs - bar.startMs) / barSpanMs) * (BAR_W - 20)
                    : null;

                  // Rhythmic beam groups (pairs/groups of 4 eighth/sixteenth notes)
                  const noteCoords = bar.notes.map((n) => {
                    const frac = Math.min(0.95, Math.max(0.05, (n.start_ms - bar.startMs) / barSpanMs));
                    const x = barX + 12 + frac * (BAR_W - 24);
                    const sIdx = Math.min(nStrings - 1, Math.max(0, (n.string ?? 1) - 1));
                    const y = topPad + sIdx * STRING_GAP;
                    const item = noteItems[n.index];
                    return { n, x, y, item };
                  });

                  const hasSextuplet = noteCoords.length >= 6 && noteCoords.length % 6 === 0;

                  return (
                    <G key={`bar-${bar.barIndex}`}>
                      {/* Measure number */}
                      <SvgText
                        x={barX + 4}
                        y={13}
                        fill={V13_DARK.paperMuted}
                        fontSize={10}
                        fontWeight="700"
                      >
                        {String(bar.barIndex + 1)}
                      </SvgText>

                      {/* Playhead cursor */}
                      {playheadX !== null ? (
                        <Line
                          x1={playheadX}
                          y1={topPad - 8}
                          x2={playheadX}
                          y2={stemY2 + 4}
                          stroke={V13_DARK.paperPlayhead}
                          strokeWidth={2.5}
                        />
                      ) : null}

                      {/* Beam connecting notes in bar */}
                      {noteCoords.length >= 2 ? (
                        <Line
                          x1={noteCoords[0].x}
                          y1={stemY2}
                          x2={noteCoords[noteCoords.length - 1].x}
                          y2={stemY2}
                          stroke={V13_DARK.paperInk}
                          strokeWidth={2.5}
                        />
                      ) : null}

                      {/* Tuplet bracket (└─ 6 ─┘) for fast 6-note phin runs */}
                      {hasSextuplet ? (
                        <G>
                          <Path
                            d={`M ${noteCoords[0].x} ${stemY2 + 6} L ${noteCoords[0].x} ${stemY2 + 12} L ${noteCoords[5].x} ${stemY2 + 12} L ${noteCoords[5].x} ${stemY2 + 6}`}
                            stroke={V13_DARK.paperInk}
                            strokeWidth={1}
                            fill="none"
                          />
                          <Rect
                            x={(noteCoords[0].x + noteCoords[5].x) / 2 - 7}
                            y={stemY2 + 6}
                            width={14}
                            height={12}
                            fill={V13_DARK.paperBg}
                          />
                          <SvgText
                            x={(noteCoords[0].x + noteCoords[5].x) / 2}
                            y={stemY2 + 16}
                            fill={V13_DARK.paperInk}
                            fontSize={10}
                            fontWeight="700"
                            textAnchor="middle"
                          >
                            6
                          </SvgText>
                        </G>
                      ) : null}

                      {/* Individual Notes */}
                      {noteCoords.map(({ n, x, y, item }, nIdx) => {
                        const isSelected = selectedNoteIndex === n.index;
                        const isActive = playheadMs >= n.start_ms && playheadMs <= n.end_ms;
                        const fretLabel = n.fret !== null ? String(n.fret) : '0';
                        const nextCoord = noteCoords[nIdx + 1];
                        rowHitboxes.push({
                          index: n.index,
                          x,
                          y,
                          label: `โน้ต ${n.thai} เฟรต ${fretLabel}`,
                        });

                        return (
                          <G key={`n-${n.index}`}>
                            {/* Thai solfege in dedicated upper lane above all markers */}
                            {displayMode === 'tab_thai' ? (
                              <SvgText
                                x={x}
                                y={26}
                                fill={V13_DARK.paperInk}
                                fontSize={11}
                                fontWeight="700"
                                textAnchor="middle"
                              >
                                {n.thai}
                              </SvgText>
                            ) : null}

                            {/* Accent (>) or Legato (H/P/~) or Slide (S) marker */}
                            {item?.accent ? (
                              <SvgText
                                x={x}
                                y={topPad - 16}
                                fill={V13_DARK.paperInk}
                                fontSize={11}
                                fontWeight="800"
                                textAnchor="middle"
                              >
                                &gt;
                              </SvgText>
                            ) : null}

                            {n.tag ? (
                              <SvgText
                                x={x}
                                y={y - 8}
                                fill={V13_DARK.paperInk}
                                fontSize={9}
                                fontWeight="800"
                                textAnchor="middle"
                              >
                                {n.tag.toUpperCase()}
                              </SvgText>
                            ) : null}

                            {/* Slide diagonal line (S + /) to next note */}
                            {item?.slide && nextCoord ? (
                              <G>
                                <Line
                                  x1={x + 8}
                                  y1={y + 4}
                                  x2={nextCoord.x - 8}
                                  y2={nextCoord.y - 4}
                                  stroke={V13_DARK.paperInk}
                                  strokeWidth={1.4}
                                />
                                <SvgText
                                  x={(x + nextCoord.x) / 2}
                                  y={Math.min(y, nextCoord.y) - 6}
                                  fill={V13_DARK.paperInk}
                                  fontSize={9}
                                  fontWeight="800"
                                  textAnchor="middle"
                                >
                                  S
                                </SvgText>
                              </G>
                            ) : null}

                            {/* White knockout pill behind fret number */}
                            <Rect
                              x={x - 9}
                              y={y - 7}
                              width={18}
                              height={14}
                              rx={3}
                              fill={
                                isSelected
                                  ? '#fde68a'
                                  : isActive
                                    ? V13_DARK.paperActiveBg
                                    : V13_DARK.paperBg
                              }
                            />

                            {/* Fret number */}
                            <SvgText
                              x={x}
                              y={y + 4}
                              fill={V13_DARK.paperInk}
                              fontSize={12}
                              fontWeight="800"
                              textAnchor="middle"
                            >
                              {fretLabel}
                            </SvgText>

                            {/* Rhythmic stem below staff */}
                            <Line
                              x1={x}
                              y1={stemY1}
                              x2={x}
                              y2={stemY2}
                              stroke={V13_DARK.paperInk}
                              strokeWidth={1.3}
                            />
                          </G>
                        );
                      })}

                      {/* Barline (double closing barline at final bar) */}
                      {isFinalBar ? (
                        <G>
                          <Line
                            x1={barRight - 5}
                            y1={topPad}
                            x2={barRight - 5}
                            y2={topPad + staffH}
                            stroke={V13_DARK.paperInk}
                            strokeWidth={1.2}
                          />
                          <Line
                            x1={barRight}
                            y1={topPad}
                            x2={barRight}
                            y2={topPad + staffH}
                            stroke={V13_DARK.paperInk}
                            strokeWidth={3}
                          />
                        </G>
                      ) : (
                        <Line
                          x1={barRight}
                          y1={topPad}
                          x2={barRight}
                          y2={topPad + staffH}
                          stroke={V13_DARK.paperInk}
                          strokeWidth={1.3}
                        />
                      )}
                    </G>
                  );
                })}
              </Svg>
              {onSelectNote
                ? rowHitboxes.map((hb) => (
                    <Pressable
                      key={`hb-${hb.index}`}
                      accessibilityRole="button"
                      accessibilityLabel={hb.label}
                      onPress={() => onSelectNote(hb.index)}
                      style={[
                        styles.noteHitbox,
                        { left: hb.x - 14, top: hb.y - 14 },
                      ]}
                    />
                  ))
                : null}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  paperShell: {
    backgroundColor: V13_DARK.paperBg,
    borderRadius: V13_RADIUS.md,
    borderWidth: 1,
    borderColor: V13_DARK.paperGridBorder,
    padding: V13_SPACE.md,
    gap: V13_SPACE.sm,
  },
  paperHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingBottom: V13_SPACE.xs,
  },
  paperTitle: {
    color: V13_DARK.paperInk,
    fontSize: 14,
    fontWeight: '800',
  },
  paperMeta: {
    color: V13_DARK.paperMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  rowsContainer: {
    gap: V13_SPACE.sm,
  },
  noteHitbox: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'transparent',
  },
});
