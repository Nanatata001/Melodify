import { renderHook } from '@testing-library/react-native';

import { useStableRows } from '@/hooks/use-stable-rows';

test('keeps the object of every unchanged row and the whole list when nothing changed', async () => {
  const rows = (...ids: number[]) => ids.map((id) => ({ id }));
  const first = rows(1, 2, 3);
  const { result, rerender } = await renderHook(({ list }: { list: { id: number }[] }) => useStableRows(list), { initialProps: { list: first } });
  const kept = result.current;
  expect(kept).toEqual(first);
  const stringify = jest.spyOn(JSON, 'stringify');
  await rerender({ list: first });
  expect(stringify).not.toHaveBeenCalled(); // the ~30 playback ticks a second cost nothing
  stringify.mockRestore();
  await rerender({ list: rows(1, 2, 3) });
  expect(result.current).toBe(kept);
  await rerender({ list: rows(1, 9, 3, 4) });
  expect(result.current).toEqual(rows(1, 9, 3, 4));
  expect(result.current[0]).toBe(first[0]);
  expect(result.current[1]).not.toBe(first[1]);
  expect(result.current[2]).toBe(first[2]);
  await rerender({ list: rows(1) });
  expect(result.current).toEqual(rows(1));
});
