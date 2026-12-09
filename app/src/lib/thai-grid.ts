/**
 * Thai 8-room notation table (ตารางโน้ตไทย 8 ห้องต่อแถว), ported from web/src/v13/thai-grid.ts.
 * One room per beat, 4 sub-slots per room, "." for a rest or a held sub-beat. Pure: no React.
 */
import { oct, sylOf, type Note } from './music';

export const ROOMS_PER_ROW = 8;
export const SUBBEATS = 4;

export type ThaiToken = {
  text: string;
  /** Note.id for sounding cells, null for "." */
  noteId: number | null;
};

export type ThaiRoom = { tokens: ThaiToken[] };

const dot = (): ThaiToken => ({ text: '.', noteId: null });
const emptyRoom = (): ThaiRoom => ({ tokens: Array.from({ length: SUBBEATS }, dot) });

/** Syllable plus octave mark on the base consonant: high = นิคหิต, low = พินทุ ("ฟํ#", not "ฟ#ํ"). */
export function thaiOctaveText(syl: string, octave: number): string {
  if (!octave || !syl) return syl;
  const mark = octave > 0 ? 'ํ' : 'ฺ';
  return syl.slice(0, 1) + mark + syl.slice(1);
}

export const thaiNoteText = (n: Pick<Note, 'midi'>) => thaiOctaveText(sylOf(n.midi), oct(n.midi));

/** Rooms for the whole section (one per beat), padded to full rows of 8. */
export function buildThaiRooms(notes: readonly Note[], totalBeats = 0): ThaiRoom[] {
  const sorted = [...notes].sort((a, b) => a.beat - b.beat || a.id - b.id);
  const last = sorted.reduce((m, n) => Math.max(m, n.beat), 0);
  const beatCount = Math.max(1, Math.ceil(totalBeats - 1e-6), sorted.length ? Math.floor(last + 1e-6) + 1 : 0);
  const byBeat: Note[][] = Array.from({ length: beatCount }, () => []);
  for (const n of sorted) byBeat[Math.max(0, Math.floor(n.beat + 1e-6))].push(n);

  const rooms: ThaiRoom[] = byBeat.map((group) => {
    if (group.length > SUBBEATS) {
      // dense run: every note keeps its own sub-slot, the room is just wider
      return { tokens: group.map((n) => ({ text: thaiNoteText(n), noteId: n.id })) };
    }
    const slots: ThaiToken[] = Array.from({ length: SUBBEATS }, dot);
    for (const n of group) {
      const frac = n.beat - Math.floor(n.beat + 1e-6);
      let pos = Math.min(SUBBEATS - 1, Math.max(0, Math.round(frac * SUBBEATS)));
      // a lone note on the beat is written at the end of its room ("...ม"), as in Thai convention
      if (group.length === 1 && frac < 0.125) pos = SUBBEATS - 1;
      while (pos < SUBBEATS && slots[pos].noteId !== null) pos++;
      if (pos >= SUBBEATS) pos = slots.findIndex((s) => s.noteId === null);
      slots[pos] = { text: thaiNoteText(n), noteId: n.id };
    }
    return { tokens: slots };
  });

  const padded = Math.max(ROOMS_PER_ROW, Math.ceil(rooms.length / ROOMS_PER_ROW) * ROOMS_PER_ROW);
  while (rooms.length < padded) rooms.push(emptyRoom());
  return rooms;
}

export function thaiRows(rooms: readonly ThaiRoom[]): ThaiRoom[][] {
  const rows: ThaiRoom[][] = [];
  for (let i = 0; i < rooms.length; i += ROOMS_PER_ROW) rows.push(rooms.slice(i, i + ROOMS_PER_ROW));
  return rows;
}

const rowKey = (row: readonly ThaiRoom[]) => row.map((r) => r.tokens.map((t) => t.text).join('')).join('|');
const rowIsEmpty = (row: readonly ThaiRoom[]) => row.every((r) => r.tokens.every((t) => t.text === '.'));

/** Per row: true when it repeats the row right before it note for note (ท่อนซ้ำ). Empty rows never count. */
export function repeatedRows(rooms: readonly ThaiRoom[]): boolean[] {
  const rows = thaiRows(rooms);
  return rows.map((row, r) => r > 0 && !rowIsEmpty(row) && rowKey(row) === rowKey(rows[r - 1]));
}
