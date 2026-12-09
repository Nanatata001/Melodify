/**
 * Thai 8-room table view of a section (ตารางโน้ตไทย). Tapping a cell goes through the same
 * handler as tapping a note on the sheet; the cell that is playing is highlighted.
 */
import { memo, useMemo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { T } from '@/components/ui/text';
import { useHead, type HeadStore } from '@/lib/player';
import { type Note } from '@/lib/music';
import { ROOMS_PER_ROW, buildThaiRooms, repeatedRows, thaiRows, type ThaiToken } from '@/lib/thai-grid';
import { R, S } from '@/theme/tokens';
import { useThemedStyles, type Colors } from '@/theme/use-theme';

const ROOM_MIN_W = 56;

/** one room = one beat, so a row of 8 rooms spans this many 4-beat bars (for follow-scroll) */
const BARS_PER_ROW = ROOMS_PER_ROW / 4;

export function ThaiGrid({ notes, totalBeats, head, selId, onNotePress, onBarLayout }: {
  notes: Note[]; totalBeats: number; head: HeadStore; selId: number | null; onNotePress: (n: Note) => void;
  /** reports each row as the bars it covers, so the screen can follow the playing note */
  onBarLayout?: (bar: number, y: number, h: number) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const rooms = useMemo(() => buildThaiRooms(notes, totalBeats), [notes, totalBeats]);
  const rows = useMemo(() => thaiRows(rooms), [rooms]);
  const repeats = useMemo(() => repeatedRows(rooms), [rooms]);
  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}
      accessibilityLabel="ตารางโน้ตไทย 8 ห้องต่อแถว">
      <View style={[styles.table, { minWidth: ROOM_MIN_W * ROOMS_PER_ROW }]}>
        {rows.map((row, r) => (
          <View key={r} style={[styles.row, r === rows.length - 1 && { borderBottomWidth: 0 }, repeats[r] && styles.repeat]}
            accessibilityLabel={repeats[r] ? `แถว ${r + 1} ซ้ำแถวก่อนหน้า` : `แถว ${r + 1}`}
            onLayout={onBarLayout ? (e) => {
              const { y, height } = e.nativeEvent.layout;
              for (let b = 0; b < BARS_PER_ROW; b++) onBarLayout(r * BARS_PER_ROW + b, y, height);
            } : undefined}>
            {row.map((room, c) => (
              <View key={c} style={[styles.room, c === row.length - 1 && { borderRightWidth: 0 }]}>
                {room.tokens.map((tk, k) => (
                  <Cell key={k} token={tk} note={tk.noteId != null ? byId.get(tk.noteId) : undefined}
                    head={head} selected={tk.noteId != null && tk.noteId === selId} onPress={onNotePress} />
                ))}
              </View>
            ))}
            {repeats[r] ? <T v="label" muted style={styles.badge}>ซ้ำ</T> : null}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const Cell = memo(function Cell({ token, note, head, selected, onPress }: {
  token: ThaiToken; note?: Note; head: HeadStore; selected: boolean; onPress: (n: Note) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const playing = useHead(head, (s) => token.noteId != null && s.noteId === token.noteId);
  if (!note) return <View style={styles.sub}><T v="small" muted center>{token.text}</T></View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`โน้ต ${token.text}${playing ? ' กำลังเล่น' : ''}`}
      accessibilityState={{ selected: selected || playing }}
      onPress={() => onPress(note)}
      style={[styles.sub, styles.noteCell, selected && styles.selected, playing && styles.playing]}>
      <T v="smallBold" center style={{ fontSize: 13 }}>{token.text}</T>
    </Pressable>
  );
});

const makeStyles = (C: Colors) => ({
  table: { width: '100%' as const, borderWidth: 1, borderColor: C.lineStrong, borderRadius: R.md, backgroundColor: C.surface, overflow: 'hidden' as const },
  row: { flexDirection: 'row' as const, borderBottomWidth: 1, borderBottomColor: C.line },
  repeat: { backgroundColor: C.surface2 },
  room: { flex: 1, minWidth: ROOM_MIN_W, flexDirection: 'row' as const, borderRightWidth: 1, borderRightColor: C.line, paddingVertical: S.xs },
  sub: { flex: 1, minHeight: 36, alignItems: 'center' as const, justifyContent: 'center' as const, borderRadius: 4 },
  noteCell: { backgroundColor: 'transparent' },
  selected: { backgroundColor: C.primarySoft },
  playing: { backgroundColor: C.playBg, borderWidth: 1, borderColor: C.playBorder },
  badge: { position: 'absolute' as const, right: 2, top: 0 },
});
