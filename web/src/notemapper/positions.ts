/** String/fret <-> MIDI for an instrument tuning. String 1 = highest string, fret 0 = open. */
import { noteNameToMidi } from "./pitch";
import type { InstrumentProfile } from "./profile";

export interface Position {
  string: number;
  fret: number;
}

/** Semitones above the open string sounded at `fret` (phin frets follow the scale). */
export function semitonesAt(profile: InstrumentProfile, fret: number): number {
  return profile.fret_steps ? profile.fret_steps[fret] ?? Number.NaN : fret;
}

/** Fret that sounds `semis` above the open string, or NaN when no fret does. */
export function fretAt(profile: InstrumentProfile, semis: number): number {
  if (!profile.fret_steps) return semis;
  const f = profile.fret_steps.indexOf(semis);
  return f >= 0 ? f : Number.NaN;
}

/** MIDI pitch of each open string, index 0 = string 1. */
export function openStrings(profile: InstrumentProfile, tuningId: string): number[] {
  const t = profile.tunings[tuningId] ?? Object.values(profile.tunings)[0];
  return t.strings.map(noteNameToMidi);
}

/** Pitch played at (string, fret). Throws if the position does not exist on this instrument. */
export function positionMidi(profile: InstrumentProfile, tuningId: string, string: number, fret: number): number {
  const open = openStrings(profile, tuningId);
  if (string < 1 || string > open.length) throw new Error(`no string ${string}`);
  if (fret < 0 || fret > profile.max_fret || !Number.isInteger(fret)) throw new Error(`no fret ${fret}`);
  return open[string - 1] + semitonesAt(profile, fret);
}

/** Every (string, fret) that plays this pitch, string 1 first. */
export function positionsOf(profile: InstrumentProfile, tuningId: string, midi: number): Position[] {
  return openStrings(profile, tuningId)
    .map((o, i) => ({ string: i + 1, fret: fretAt(profile, midi - o) }))
    .filter((p) => p.fret >= 0 && p.fret <= profile.max_fret);
}

/** MIDI for a solfege degree (0..11 semitones above ด) in an octave relative to the sheet's middle ด. */
export function solfegeMidi(doMidi: number, degree: number, octave: number): number {
  return doMidi + octave * 12 + degree;
}
