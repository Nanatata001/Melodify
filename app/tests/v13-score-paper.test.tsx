import { fireEvent, render, screen } from '@testing-library/react-native';

import { buildScoreItems, pitchName, thaiPitch } from '@/components/v13/score/score-model';
import { ScorePaper } from '@/components/v13/score/score-paper';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import { getActiveV13Project } from '@/state/v13-store';

test('a score with 2,000 notes mounts only visible chip batches and keeps the delete label', async () => {
  const project = getActiveV13Project()!;
  const notes = Array.from({ length: 2000 }, (_, index) => ({
    type: 'note' as const, id: String(index), midi: 60, dur: 1,
  }));
  const entries = buildScoreItems(notes, compositionItemsToSheet(notes));
  const onRemove = jest.fn();
  const noop = () => {};
  await render(
    <ScorePaper project={project} entries={entries} doMidi={60} sections={['stamps', 'lyrics']} paper={false} zoom={1}
      compact selectedId={null} onMetadataChange={noop} onAdd={noop} onFirstNote={noop} onSelect={noop}
      onRemove={onRemove}>{null}</ScorePaper>,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'แสดงรายการโน้ต (2000)' })); // long lists start collapsed
  const buttons = screen.getAllByRole('button', { name: `ลบ ${thaiPitch(60, 60)} (${pitchName(60)})` });
  expect(buttons.length).toBeLessThan(2000);
  await fireEvent.press(buttons[0]);
  expect(onRemove).toHaveBeenCalledWith('0');
});
