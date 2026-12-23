import { solveFingering } from '../src/lib/v13/fingering';
import { semitonesForFret } from '../src/lib/music';
import { resolveTuning } from '../src/lib/v13/score-bridge';

test.each(['phin', 'guitar'])('Smart Fingering solves 2,000 %s notes in under 4,000 ms', (instrument) => {
  const phin = instrument === 'phin';
  const { open, maxFret } = resolveTuning(instrument);
  const phrase = [57, 59, 60, 62, 64, 65, 67, 69, 72, 69, 67, 64];
  const notes = Array.from({ length: 2000 }, (_, i) => ({ midi: phrase[i % phrase.length] }));

  const start = performance.now();
  const positions = solveFingering(notes, { open, maxFret, phinFrets: phin });
  const elapsed = performance.now() - start;

  // shortcut: loose budget because parallel jest workers share the CPU; use a benchmark job for real perf numbers.
  expect(elapsed).toBeLessThan(4000);
  expect(positions.map((position) => position && open[position.string] + semitonesForFret(position.fret, phin)))
    .toEqual(notes.map(({ midi }) => midi));
});
