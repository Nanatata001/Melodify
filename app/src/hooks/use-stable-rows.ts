import { useRef } from 'react';

/**
 * Keeps last render's object for every row whose content is the same, so an edit redraws the lines it
 * changed and memo skips the rest of the song. Rows must be plain data.
 */
export function useStableRows<T>(rows: T[]): T[] {
  const last = useRef<{ input: T[] | null; rows: T[]; json: string[] }>({ input: null, rows: [], json: [] });
  /* eslint-disable react-hooks/refs -- a cache: any render, even a dropped one, may fill it with equal rows */
  if (last.current.input !== rows) {
    const { rows: old, json: oldJson } = last.current;
    const json = rows.map((row) => JSON.stringify(row));
    const same = rows.length === old.length && json.every((text, i) => text === oldJson[i]);
    last.current = { input: rows, rows: same ? old : rows.map((row, i) => (json[i] === oldJson[i] ? old[i] : row)), json };
  }
  return last.current.rows;
  /* eslint-enable react-hooks/refs */
}
