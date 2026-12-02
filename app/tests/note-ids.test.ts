import { nextNoteId, reserveNoteIds } from '../src/lib/music';

describe('note ids after reload', () => {
  it('keeps new ids above every note already loaded from saved work', () => {
    reserveNoteIds([{ id: 40 }, { id: 7 }]);
    expect(nextNoteId()).toBeGreaterThan(40);
  });

  it('never moves the counter backwards', () => {
    const before = nextNoteId();
    reserveNoteIds([{ id: 1 }]);
    expect(nextNoteId()).toBeGreaterThan(before);
  });
});
