/**
 * Melody Studio v1.3 — Standard 8-Room Thai Solfège Notation Table
 *
 * Renders the full song in standard 8 rooms per row × 4 sub-beats per room
 * ('-' for rests/sustains, นิคหิต/พินทุ octave marks, sharps #, repeat markers).
 * Highlights the active cell in real time and lets users tap any cell to audition/edit.
 */
import { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  buildThai8RoomGrid,
  THAI_ROOMS_PER_ROW,
  type BridgeSheet,
} from '@/lib/v13/score-bridge';
import { onWidth, SKIP_OFFSCREEN } from '@/hooks/use-layout';
import { useStableRows } from '@/hooks/use-stable-rows';
import { useI18n } from '@/lib/v13/i18n';
import { useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK, V13_RADIUS, V13_SPACE } from '@/theme/v13-tokens';

const EDIT_ROOM_WIDTH = 198;
const PAPER_ROOM_WIDTH = 78;

export interface Thai8RoomTableProps {
  sheet: BridgeSheet;
  selectedNoteIndex: number | null;
  paper?: boolean;
  onPressCell?: (noteIndex: number | null, rowIdx: number, roomIdx: number, subIdx: number) => void;
}

/** Gets the active note only when it is on this row, so playback redraws one row instead of the song. */
const ThaiRow = memo(function ThaiRow({ row, rowIdx, unsure, activeNoteIndex, selectedNoteIndex, paper, onPressCell }: {
  row: ReturnType<typeof buildThai8RoomGrid>[number];
  rowIdx: number;
  /** indexes of this row's notes to check, joined by commas */
  unsure: string;
  activeNoteIndex: number | null;
  selectedNoteIndex: number | null;
  paper: boolean;
  onPressCell: Thai8RoomTableProps['onPressCell'];
}) {
  const { t } = useI18n();
  const roomCell = [styles.roomCell, { width: paper ? PAPER_ROOM_WIDTH : EDIT_ROOM_WIDTH, borderColor: paper ? '#94a3b8' : V13_DARK.border }];
  const ink = paper ? null : { color: V13_DARK.text2 };
  const border = paper ? null : { borderColor: V13_DARK.border };
  return (
    <View style={[styles.row, border, !paper && SKIP_OFFSCREEN]}>
      {row.map((room, roomIdx) => (
        // One room is one beat; the id lets playback bring it into view.
        <View key={`rm-${rowIdx}-${roomIdx}`} nativeID={paper ? undefined : `score-thai-room-${rowIdx * THAI_ROOMS_PER_ROW + roomIdx}`} style={roomCell}>
          <View style={[styles.subbeatRow, paper && { gap: 0 }]}>
            {room.tokens.map((tok, subIdx) => {
              const isPlaying = tok.notes.some((index) => index === activeNoteIndex);
              const isSelected = tok.notes.some((index) => index === selectedNoteIndex);
              const Cell = onPressCell && tok.noteIndex !== null ? Pressable : View;
              return (
                <Cell
                  key={`sb-${rowIdx}-${roomIdx}-${subIdx}`}
                  {...(Cell === Pressable ? {
                    accessibilityRole: 'button' as const,
                    accessibilityLabel: `${t('tableRoom', { number: roomIdx + 1 })} · ${tok.text}`,
                    onPress: () => onPressCell?.(tok.noteIndex, rowIdx, roomIdx, subIdx),
                  } : {})}
                  style={[
                    styles.subbeatBtn,
                    isPlaying && styles.subbeatPlaying,
                    isSelected && styles.subbeatSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.subbeatText,
                      ink,
                      tok.text === '-' && styles.dotText,
                      paper && tok.text.length > 2 && { fontSize: 9 },
                      isPlaying && styles.playingText,
                      isSelected && styles.playingText,
                    ]}
                  >
                    {tok.text}{!paper && tok.notes.some((index) => unsure.split(',').includes(String(index))) ? '?' : ''}
                  </Text>
                </Cell>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
});

export function Thai8RoomTable({
  sheet,
  selectedNoteIndex,
  paper = false,
  onPressCell,
}: Thai8RoomTableProps) {
  const { t } = useI18n();
  const grid = useStableRows(useMemo(() => buildThai8RoomGrid(sheet), [sheet]));
  const [roomViewportWidth, setRoomViewportWidth] = useState(0);
  const roomWidth = paper ? PAPER_ROOM_WIDTH : EDIT_ROOM_WIDTH;
  const roomCell = [styles.roomCell, { width: roomWidth, borderColor: paper ? '#94a3b8' : V13_DARK.border }];
  const ink = paper ? null : { color: V13_DARK.text2 };
  const heading = paper ? null : { backgroundColor: V13_DARK.glass2 };
  const border = paper ? null : { borderColor: V13_DARK.border };
  // The sounding note, not the time: the table redraws when it changes, not on every tick.
  const activeNoteIndex = useV13Store(({ transport: { playing, currentTimeSec, offsetMs } }) => {
    if (paper || !playing) return null;
    const now = Math.max(0, currentTimeSec * 1000 + offsetMs);
    return sheet.notes.findLast((n) => now >= n.start_ms && now <= n.end_ms)?.index ?? null;
  });

  return (
    <View style={[styles.shell, !paper && { backgroundColor: V13_DARK.bg, borderColor: V13_DARK.border }]}>
      {!paper && (
        <View style={[styles.header, border]}>
          <Text style={[styles.meta, ink]}>
            {t('thaiTableMeta', { rows: grid.length, rooms: THAI_ROOMS_PER_ROW })}
          </Text>
        </View>
      )}

      {!paper && roomViewportWidth > 0 && roomViewportWidth < THAI_ROOMS_PER_ROW * roomWidth ? (
        <Text style={[styles.meta, ink]}>{t('scrollRight')}</Text>
      ) : null}
      <View style={[styles.table, border]}>
        <View>
          <View style={[styles.rowNumCell, styles.headerRow, heading, border]}>
            <Text style={[styles.colHeaderText, ink]}>{t('tableRow')}</Text>
          </View>
          {grid.map((_, index) => (
            // A row is 8 one-beat rooms: two 4/4 bars. The id lets playback follow this table too.
            <View key={index} nativeID={`score-thai-bar-${(index * THAI_ROOMS_PER_ROW) / 4}`} style={[styles.rowNumCell, styles.row, heading, border]}>
              <Text style={[styles.rowNumText, ink]}>{`${index * 2 + 1}–${index * 2 + 2}`}</Text>
            </View>
          ))}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          onLayout={onWidth(setRoomViewportWidth)}
        >
          <View>
            {/* Column headers 1..8 */}
            <View style={[styles.row, styles.headerRow, heading, border]}>
              {Array.from({ length: THAI_ROOMS_PER_ROW }).map((_, i) => (
                <View key={`h-${i}`} style={roomCell}>
                  <Text style={[styles.colHeaderText, ink]}>{t('tableRoom', { number: i + 1 })}</Text>
                </View>
              ))}
            </View>

            {/* Song rows */}
            {grid.map((row, rowIdx) => {
              const mine = (index: number | null) => (index !== null && row.some((room) => room.tokens.some((tok) => tok.notes.includes(index))) ? index : null);
              return (
                <ThaiRow key={`r-${rowIdx}`} row={row} rowIdx={rowIdx} paper={paper}
                  unsure={row.flatMap((room) => room.tokens).flatMap((tok) => tok.notes).filter((i) => sheet.notes[i]?.unsure).join()} onPressCell={onPressCell}
                  activeNoteIndex={mine(activeNoteIndex)} selectedNoteIndex={mine(selectedNoteIndex)} />
              );
            })}
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: V13_DARK.paperBg,
    borderRadius: V13_RADIUS.md,
    borderWidth: 1,
    borderColor: V13_DARK.paperGridBorder,
    padding: V13_SPACE.md,
    gap: V13_SPACE.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: V13_SPACE.xs,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingBottom: V13_SPACE.xs,
  },
  meta: {
    fontFamily: F.regular,
    color: V13_DARK.paperMuted,
    fontSize: 11,
  },
  table: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 6,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    height: 57,
    borderBottomWidth: 1,
    borderBottomColor: '#94a3b8',
  },
  headerRow: {
    height: 34,
    backgroundColor: '#f1f5f9',
  },
  rowNumCell: {
    width: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 1,
    borderRightColor: '#94a3b8',
    paddingVertical: 6,
    backgroundColor: '#f8fafc',
  },
  colHeaderText: {
    color: '#334155',
    fontSize: 11,
    fontFamily: F.bold,
  },
  rowNumText: {
    color: '#475569',
    fontSize: 11,
    fontFamily: F.bold,
  },
  roomCell: {
    borderRightWidth: 1,
    borderRightColor: '#94a3b8',
    paddingVertical: 6,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  subbeatRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  subbeatBtn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
  },
  subbeatPlaying: {
    backgroundColor: V13_DARK.paperActiveBg,
  },
  subbeatSelected: {
    backgroundColor: '#fde68a',
    borderWidth: 1,
    borderColor: '#b45309',
  },
  subbeatText: {
    color: V13_DARK.paperInk,
    fontSize: 13,
    fontFamily: F.bold,
  },
  dotText: {
    color: '#94a3b8',
    fontFamily: F.regular,
  },
  playingText: {
    color: '#92400e',
  },
});
