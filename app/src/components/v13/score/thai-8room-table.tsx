/**
 * Melody Studio v1.3 — Standard 8-Room Thai Solfège Notation Table
 *
 * Renders the full song in standard 8 rooms per row × 4 sub-beats per room
 * ('.' for rests/sustains, นิคหิต/พินทุ octave marks, sharps #, repeat markers).
 * Highlights the active cell in real time and lets users tap any cell to audition/edit.
 */
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  buildThai8RoomGrid,
  THAI_ROOMS_PER_ROW,
  type BridgeSheet,
} from '@/lib/v13/score-bridge';
import { V13_DARK, V13_RADIUS, V13_SPACE } from '@/theme/v13-tokens';

export interface Thai8RoomTableProps {
  sheet: BridgeSheet;
  currentTimeSec: number;
  offsetMs: number;
  selectedNoteIndex: number | null;
  onPressCell?: (noteIndex: number | null, rowIdx: number, roomIdx: number, subIdx: number) => void;
}

export function Thai8RoomTable({
  sheet,
  currentTimeSec,
  offsetMs,
  selectedNoteIndex,
  onPressCell,
}: Thai8RoomTableProps) {
  const grid = useMemo(() => buildThai8RoomGrid(sheet), [sheet]);
  const playheadMs = Math.max(0, currentTimeSec * 1000 + offsetMs);

  const activeNoteIndex = useMemo(() => {
    const found = sheet.notes.find((n) => playheadMs >= n.start_ms && playheadMs <= n.end_ms);
    return found ? found.index : null;
  }, [sheet.notes, playheadMs]);

  return (
    <View style={styles.shell}>
      <View style={styles.header}>
        <Text style={styles.title}>ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน</Text>
        <Text style={styles.meta}>
          {`${grid.length} แถว · แถวละ ${THAI_ROOMS_PER_ROW} ห้อง (แตะช่องเพื่อฟัง/แก้โน้ต)`}
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={styles.table}>
          {/* Column headers 1..8 */}
          <View style={[styles.row, styles.headerRow]}>
            <View style={styles.rowNumCell}>
              <Text style={styles.colHeaderText}>แถว</Text>
            </View>
            {Array.from({ length: THAI_ROOMS_PER_ROW }).map((_, i) => (
              <View key={`h-${i}`} style={styles.roomCell}>
                <Text style={styles.colHeaderText}>{`ห้อง ${i + 1}`}</Text>
              </View>
            ))}
          </View>

          {/* Song rows */}
          {grid.map((row, rowIdx) => (
            <View key={`r-${rowIdx}`} style={styles.row}>
              <View style={styles.rowNumCell}>
                <Text style={styles.rowNumText}>{String(rowIdx + 1)}</Text>
              </View>

              {row.map((room, roomIdx) => (
                <View key={`rm-${rowIdx}-${roomIdx}`} style={styles.roomCell}>
                  <View style={styles.subbeatRow}>
                    {room.tokens.map((tok, subIdx) => {
                      const isPlaying = tok.noteIndex !== null && tok.noteIndex === activeNoteIndex;
                      const isSelected = tok.noteIndex !== null && tok.noteIndex === selectedNoteIndex;
                      return (
                        <Pressable
                          key={`sb-${rowIdx}-${roomIdx}-${subIdx}`}
                          onPress={() => onPressCell?.(tok.noteIndex, rowIdx, roomIdx, subIdx)}
                          style={({ pressed }) => [
                            styles.subbeatBtn,
                            isPlaying && styles.subbeatPlaying,
                            isSelected && styles.subbeatSelected,
                            pressed && styles.subbeatPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subbeatText,
                              tok.text === '.' && styles.dotText,
                              isPlaying && styles.playingText,
                            ]}
                          >
                            {tok.text}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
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
  title: {
    color: V13_DARK.paperInk,
    fontSize: 14,
    fontWeight: '800',
  },
  meta: {
    color: V13_DARK.paperMuted,
    fontSize: 11,
  },
  table: {
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 6,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#94a3b8',
  },
  headerRow: {
    backgroundColor: '#f1f5f9',
  },
  rowNumCell: {
    width: 40,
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
    fontWeight: '700',
  },
  rowNumText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '700',
  },
  roomCell: {
    width: 104,
    borderRightWidth: 1,
    borderRightColor: '#94a3b8',
    paddingVertical: 4,
    paddingHorizontal: 3,
    justifyContent: 'center',
  },
  subbeatRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 2,
  },
  subbeatBtn: {
    flex: 1,
    minHeight: 28,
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
  subbeatPressed: {
    opacity: 0.65,
  },
  subbeatText: {
    color: V13_DARK.paperInk,
    fontSize: 13,
    fontWeight: '700',
  },
  dotText: {
    color: '#94a3b8',
    fontWeight: '400',
  },
  playingText: {
    color: '#92400e',
  },
});
