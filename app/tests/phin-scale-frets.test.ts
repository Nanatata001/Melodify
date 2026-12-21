import phin from '../../profiles/phin.json';
import { fretForSemitones, MAX_FRET_BY, PHIN_FRET_STEPS, semitonesForFret } from '../src/lib/music';

describe('phin scale frets', () => {
  test('mirror profiles/phin.json and round-trip', () => {
    expect([...PHIN_FRET_STEPS]).toEqual(phin.fret_steps);
    expect(MAX_FRET_BY.phin).toBe(phin.max_fret);
    PHIN_FRET_STEPS.forEach((semis, fret) => {
      expect(fretForSemitones(semis, true)).toBe(fret);
      expect(semitonesForFret(fret, true)).toBe(semis);
    });
  });

  test('a pitch between scale frets has no phin fret; guitar stays chromatic', () => {
    expect(fretForSemitones(4, true)).toBeNaN();
    expect(fretForSemitones(4, false)).toBe(4);
    expect(semitonesForFret(16, true)).toBeNaN();
  });
});
