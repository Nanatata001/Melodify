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
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { pressed } from '@/lib/pressed';
import { useReducedMotion } from '@/components/ui/motion';
import { formatThaiOctave, type BridgeSheet } from '@/lib/v13/score-bridge';
import { timeEditorItems, type NoteItem } from './editor-items';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { V13_DARK, V13_RADIUS, V13_SPACE } from '@/theme/v13-tokens';
import type { CompositionItem, TabDisplayMode } from '@/types/v13';

import { pitchName } from './score-model';
import { slotOf, SLOTS_PER_BAR } from './staff-layout';
import { scoreStrings, unsureStrings } from './strings';

export interface TabEngravingProps {
  sheet: BridgeSheet;
  items: CompositionItem[];
  /** Open-string MIDI, string 1 (highest) first. */
  openMidi: number[];
  displayMode: TabDisplayMode;
  currentTimeSec: number;
  offsetMs: number;
  selectedNoteIndex: number | null;
  paper?: boolean;
  onSelectNote?: (noteIndex: number) => void;
  /** tap a bar number (practice: loop that bar) */
  onPressBar?: (barIndex: number) => void;
  /** first and last looped bar, highlighted on the bar numbers */
  loopBars?: [number, number] | null;
}

const ROW_BARS = 4;
const STRING_GAP = 16;
const CLEF_W = 54;
const BAR_W = 190;
const ROW_W = ROW_BARS * BAR_W;
const TAB_GAP = 21; // narrowest room between neighbouring fret numbers
const PAD_X = 30; // room for the string names left of the staff

export function TabEngraving({
  sheet,
  items,
  openMidi,
  displayMode,
  currentTimeSec,
  offsetMs,
  selectedNoteIndex,
  paper = false,
  onSelectNote,
  onPressBar,
  loopBars,
}: TabEngravingProps) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const [viewportWidth, setViewportWidth] = useState(0);
  const background = paper ? V13_DARK.paperBg : V13_DARK.bg;
  const ink = paper ? V13_DARK.paperInk : V13_DARK.text;
  const line = paper ? V13_DARK.paperLine : '#3a4254';
  const muted = paper ? V13_DARK.paperMuted : V13_DARK.text2;
  const nStrings = Math.max(3, Math.min(6, openMidi.length || 3));
  // String names as tab readers expect (e B G D A E): string 1 is lower-case when it shares the lowest string's letter.
  const stringNames = Array.from({ length: nStrings }, (_, i) => {
    const name = openMidi[i] === undefined ? String(i + 1) : pitchName(openMidi[i]).replace(/-?\d+$/, '');
    return i === 0 && openMidi.length > 1 && name === pitchName(openMidi[openMidi.length - 1]).replace(/-?\d+$/, '') ? name.toLowerCase() : name;
  });
  const noteItems = useMemo(
    () => timeEditorItems(items, sheet.bpm)
      .filter(({ item }) => item.type === 'note')
      .sort((a, b) => a.item.startMs - b.item.startMs || a.index - b.index)
      .map(({ item }) => item as NoteItem),
    [items, sheet.bpm],
  );

  const playheadMs = currentTimeSec < 0 ? -1 : Math.max(0, currentTimeSec * 1000 + offsetMs);
  const topPad = displayMode === 'tab_thai' ? 88 : 72;
  const staffH = (nStrings - 1) * STRING_GAP;
  const stemY1 = topPad + staffH + 8;
  const stemY2 = stemY1 + 18;
  const rowH = stemY2 + 24;

  // 4/4 bars on the staff's 16th grid (free time: 2 s bars); a bar widens until its fret numbers stop colliding.
  const bars = useMemo(() => {
    const bpm = sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 120;
    const msPerBar = 240000 / bpm;
    type Placed = (typeof sheet.notes)[number] & { slot: number };
    const grouped = new Map<number, Placed[]>();
    for (const n of sheet.notes) {
      const slot = slotOf(n.start_ms, bpm);
      const b = Math.floor(slot / SLOTS_PER_BAR);
      grouped.set(b, [...(grouped.get(b) ?? []), { ...n, slot: slot % SLOTS_PER_BAR }]);
    }
    const maxBar = Math.max(...grouped.keys(), sheet.notes.length ? 3 : 0);
    return Array.from({ length: maxBar + 1 }, (_, b) => {
      const notes = grouped.get(b) ?? [];
      const slots = [...new Set(notes.map((n) => n.slot))].sort((x, y) => x - y);
      const gap = slots.reduce((min, slot, i) => Math.min(min, (slots[i + 1] ?? SLOTS_PER_BAR) - slot), SLOTS_PER_BAR);
      return {
        barIndex: b,
        startMs: b * msPerBar,
        endMs: (b + 1) * msPerBar,
        notes,
        width: Math.max(BAR_W, 24 + (SLOTS_PER_BAR * TAB_GAP) / gap),
      };
    });
  }, [sheet]);

  const rows = useMemo(() => {
    const out: (typeof bars)[] = [];
    let used = 0;
    for (const bar of bars) {
      const row = out[out.length - 1];
      if (row && row.length < ROW_BARS && used + bar.width <= ROW_W) {
        row.push(bar);
        used += bar.width;
      } else {
        out.push([bar]);
        used = bar.width;
      }
    }
    return out;
  }, [bars]);

  const svgWidth = PAD_X * 2 + CLEF_W + ROW_W;
  const drawWidth = paper && viewportWidth > 0 ? Math.min(svgWidth, viewportWidth) : svgWidth;

  return (
    <View style={[styles.paperShell, { backgroundColor: background, borderColor: paper ? V13_DARK.paperGridBorder : V13_DARK.border }]}>
      <View style={[styles.paperHeader, { borderBottomColor: paper ? '#e2e8f0' : V13_DARK.border }]}>
        <Text style={[styles.paperMeta, { color: muted }]}>
          {`${t('stringCount', { count: nStrings })} · ${sheet.bpm ? `${sheet.bpm} BPM · 4/4` : t('freeTime')}`}
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={!paper}
        onLayout={(event) => setViewportWidth(event.nativeEvent.layout.width)}>
        <View style={styles.rowsContainer}>
          {rows.map((rowBars, rowIdx) => {
            const isFirstRow = rowIdx === 0;
            const isLastRow = rowIdx === rows.length - 1;
            const natural = rowBars.reduce((total, bar) => total + bar.width, 0);
            const stretch = isLastRow ? 1 : ROW_W / natural;
            const widths = rowBars.map((bar) => bar.width * stretch);
            const lefts = widths.map((_, i) => PAD_X + CLEF_W + widths.slice(0, i).reduce((total, w) => total + w, 0));
            const contentRight = lefts[lefts.length - 1] + widths[widths.length - 1];
            const rowHitboxes: { index: number; x: number; y: number; label: string }[] = [];

            return (
              <View key={`row-${rowIdx}`} nativeID={`score-tab-bar-${rowBars[0].barIndex}`}
                style={{ position: 'relative', width: drawWidth, height: rowH * drawWidth / svgWidth }}>
                <Svg width={drawWidth} height={rowH * drawWidth / svgWidth} viewBox={`0 0 ${svgWidth} ${rowH}`}>
                {/* Crisp white paper background */}
                <Rect x={0} y={0} width={svgWidth} height={rowH} fill={background} />

                {/* Left closing barline */}
                <Line
                  x1={PAD_X}
                  y1={topPad}
                  x2={PAD_X}
                  y2={topPad + staffH}
                  stroke={ink}
                  strokeWidth={2}
                />

                {/* Horizontal TAB string lines */}
                {Array.from({ length: nStrings }).map((_, sIdx) => {
                  const y = topPad + sIdx * STRING_GAP;
                  return (
                    <G key={`str-${sIdx}`}>
                      <Line x1={PAD_X} y1={y} x2={contentRight} y2={y} stroke={line} strokeWidth={1} />
                      <SvgText x={PAD_X - 6} y={y + 4} fill={muted} fontSize={11} fontFamily={F.bold} textAnchor="end">
                        {stringNames[sIdx]}
                      </SvgText>
                    </G>
                  );
                })}

                {/* T A B Clef */}
                {(['T', 'A', 'B'] as const).map((ch, idx) => (
                  <SvgText
                    key={ch}
                    x={PAD_X + 14}
                    y={topPad + (staffH / 2) + (idx - 1) * Math.min(15, staffH / 2.6) + 4}
                    fill={ink}
                    fontSize={12}
                    fontFamily={F.bold}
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
                      fill={ink}
                      fontSize={13}
                      fontFamily={F.bold}
                      textAnchor="middle"
                    >
                      4
                    </SvgText>
                    <SvgText
                      x={PAD_X + 38}
                      y={topPad + staffH * 0.78 + 4}
                      fill={ink}
                      fontSize={13}
                      fontFamily={F.bold}
                      textAnchor="middle"
                    >
                      4
                    </SvgText>
                  </G>
                ) : null}

                {/* Bars & Notes */}
                {rowBars.map((bar, localIdx) => {
                  const barX = lefts[localIdx];
                  const barW = widths[localIdx];
                  const barRight = barX + barW;
                  const isFinalBar = isLastRow && localIdx === rowBars.length - 1;
                  const barSpanMs = Math.max(1, bar.endMs - bar.startMs);

                  // Playhead inside this bar
                  const hasPlayhead = !reduceMotion && playheadMs >= bar.startMs && playheadMs <= bar.endMs;
                  const playheadX = hasPlayhead
                    ? barX + 10 + ((playheadMs - bar.startMs) / barSpanMs) * (barW - 20)
                    : null;

                  // Rhythmic beam groups (pairs/groups of 4 eighth/sixteenth notes)
                  const noteCoords = bar.notes.map((n) => {
                    const x = barX + 12 + ((n.slot + 0.5) / SLOTS_PER_BAR) * (barW - 24);
                    const sIdx = Math.min(nStrings - 1, Math.max(0, (n.string ?? 1) - 1));
                    const y = topPad + sIdx * STRING_GAP;
                    const item = noteItems[n.index];
                    return { n, x, y, item };
                  });

                  // One Thai syllable per chord: its highest note.
                  const labelOf = new Map<number, (typeof noteCoords)[number]['n']>();
                  for (const { n } of noteCoords) if ((labelOf.get(n.slot)?.midi ?? -1) < n.midi) labelOf.set(n.slot, n);

                  const beatMs = sheet.bpm ? 60000 / sheet.bpm : 60000 / 108;
                  const beamable = (coord: (typeof noteCoords)[number]) =>
                    (coord.item?.dur ?? (coord.n.end_ms - coord.n.start_ms) / beatMs) < 1;
                  const tuplets: { count: number; firstX: number; lastX: number; length: number }[] = [];
                  let group: (typeof tuplets)[number] | undefined;
                  for (const { item, x } of noteCoords) {
                    const count = item?.tuplet;
                    if (!count || count < 2) {
                      group = undefined;
                    } else if (group?.count === count && group.length < count) {
                      group.lastX = x;
                      group.length++;
                    } else {
                      group = { count, firstX: x, lastX: x, length: 1 };
                      tuplets.push(group);
                    }
                  }

                  return (
                    <G key={`bar-${bar.barIndex}`}>
                      {/* Measure number */}
                      <SvgText
                        x={barX + 4}
                        y={13}
                        fill={muted}
                        fontSize={10}
                        fontFamily={F.bold}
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

                      {noteCoords.slice(1).map((current, index) => {
                        const previous = noteCoords[index];
                        // Beams group the notes of one beat, as in standard notation.
                        if (!beamable(previous) || !beamable(current) || current.n.start_ms - previous.n.end_ms > 5
                          || Math.floor(previous.n.slot / 4) !== Math.floor(current.n.slot / 4)) return null;
                        return <Line
                          key={current.n.index}
                          x1={previous.x}
                          y1={stemY2}
                          x2={current.x}
                          y2={stemY2}
                          stroke={ink}
                          strokeWidth={2.5}
                        />;
                      })}

                      {tuplets.map(({ count, firstX, lastX }) => (
                        <G key={firstX}>
                          <Path
                            d={`M ${firstX - 6} ${stemY2 + 6} v 6 H ${lastX + 6} v -6`}
                            stroke={ink}
                            strokeWidth={1}
                            fill="none"
                          />
                          <Rect
                            x={(firstX + lastX) / 2 - 5}
                            y={stemY2 + 6}
                            width={10}
                            height={12}
                            fill={background}
                          />
                          <SvgText
                            x={(firstX + lastX) / 2}
                            y={stemY2 + 16}
                            fill={ink}
                            fontSize={10}
                            fontFamily={F.bold}
                            textAnchor="middle"
                          >
                            {count}
                          </SvgText>
                        </G>
                      ))}

                      {/* Individual Notes */}
                      {noteCoords.map(({ n, x, y, item }, nIdx) => {
                        const isSelected = selectedNoteIndex === n.index;
                        const isActive = playheadMs >= n.start_ms && playheadMs <= n.end_ms;
                        // No fret = the pitch sits between phin scale frets or off the neck: flag it instead of showing a wrong 0.
                        const fretLabel = n.fret !== null ? String(n.fret) : '?';
                        const finger = !paper && n.finger ? String(n.finger) : null;
                        const nextCoord = noteCoords[nIdx + 1];
                        const thai = formatThaiOctave(n.syllable, n.octave);
                        const markers = [
                          item?.accent && '>',
                          item?.slide && 'S',
                          n.tag?.toUpperCase(),
                          item?.tremolo && t('tremolo'),
                        ].filter(Boolean);
                        rowHitboxes.push({
                          index: n.index,
                          x,
                          y,
                          label: [thai, t('fretNumber', { number: fretLabel }),
                            finger && t(scoreStrings.scoreTabFingerNumber, { number: finger }),
                            !paper && n.unsureReason && t(unsureStrings[n.unsureReason]),
                          ].filter(Boolean).join(' · '),
                        });

                        return (
                          <G key={`n-${n.index}`}>
                            {/* Thai solfege in dedicated upper lane above all markers */}
                            {displayMode === 'tab_thai' && labelOf.get(n.slot) === n ? (
                              <SvgText
                                x={x}
                                y={26}
                                fill={ink}
                                fontSize={11}
                                fontFamily={F.bold}
                                textAnchor="middle"
                              >
                                {thai}
                              </SvgText>
                            ) : null}

                            {markers.map((marker, index) => (
                              <SvgText
                                key={index}
                                x={x}
                                y={topPad - 12 - index * 12}
                                fill={ink}
                                fontSize={9}
                                fontFamily={F.bold}
                                textAnchor="middle"
                              >
                                {marker}
                              </SvgText>
                            ))}

                            {/* Slide diagonal line (S + /) to next note */}
                            {item?.slide && nextCoord && nextCoord.x - x > 16 ? (
                                <Line
                                  x1={x + 8}
                                  y1={y + 4}
                                  x2={nextCoord.x - 8}
                                  y2={nextCoord.y - 4}
                                  stroke={ink}
                                  strokeWidth={1.4}
                                />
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
                                  ? paper ? '#fde68a' : V13_DARK.accentBorder
                                  : isActive
                                    ? V13_DARK.paperActiveBg
                                    : background
                              }
                            />

                            {/* Fret number */}
                            <SvgText
                              x={x}
                              y={y + 4}
                              fill={!paper && n.unsure && !isSelected && !isActive ? V13_DARK.warn : ink}
                              fontSize={12}
                              fontFamily={F.bold}
                              textAnchor="middle"
                            >
                              {fretLabel}
                            </SvgText>
                            {!paper && n.unsure && n.fret !== null && (
                              <SvgText x={x + 9} y={y + 10} fill={V13_DARK.warn} fontSize={10} fontFamily={F.bold}>?</SvgText>
                            )}
                            {finger && (
                              <SvgText x={x + 9} y={y - 5} fill={V13_DARK.accent} fontSize={8} fontFamily={F.numBold}>
                                {finger}
                              </SvgText>
                            )}

                            {/* Rhythmic stem below staff */}
                            <Line
                              x1={x}
                              y1={stemY1}
                              x2={x}
                              y2={stemY2}
                              stroke={ink}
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
                            stroke={ink}
                            strokeWidth={1.2}
                          />
                          <Line
                            x1={barRight}
                            y1={topPad}
                            x2={barRight}
                            y2={topPad + staffH}
                            stroke={ink}
                            strokeWidth={3}
                          />
                        </G>
                      ) : (
                        <Line
                          x1={barRight}
                          y1={topPad}
                          x2={barRight}
                          y2={topPad + staffH}
                          stroke={ink}
                          strokeWidth={1.3}
                        />
                      )}
                    </G>
                  );
                })}
              </Svg>
              {onPressBar ? rowBars.map((bar, localIdx) => {
                const scale = drawWidth / svgWidth;
                const inLoop = !!loopBars && bar.barIndex >= loopBars[0] && bar.barIndex <= loopBars[1];
                return (
                  <Pressable key={`bar-hit-${bar.barIndex}`} accessibilityRole="button"
                    accessibilityLabel={t("tpLoopBar", { bar: bar.barIndex + 1 })} {...pressed(inLoop)}
                    onPress={() => onPressBar(bar.barIndex)}
                    style={[styles.barHitbox, inLoop && styles.barHitboxOn, { left: lefts[localIdx] * scale, width: widths[localIdx] * scale }]} />
                );
              }) : null}
              {onSelectNote
                ? rowHitboxes.map((hb) => (
                    <Pressable
                      key={`hb-${hb.index}`}
                      accessibilityRole="button"
                      accessibilityLabel={hb.label}
                      hitSlop={8}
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
  barHitbox: { position: "absolute", top: 0, height: 22, borderRadius: 6 },
  barHitboxOn: { backgroundColor: "rgba(212,175,55,0.22)" },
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
  paperMeta: {
    color: V13_DARK.paperMuted,
    fontSize: 12,
    fontFamily: F.semibold,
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
