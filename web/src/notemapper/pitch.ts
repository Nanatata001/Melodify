const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C" -> 0, "Bb" -> 10, "F#" -> 6 */
export function pitchClass(name: string): number {
  const m = /^([A-Ga-g])([#b]?)$/.exec(name.trim());
  if (!m) throw new Error(`bad pitch class ${name}`);
  return (PC[m[1].toUpperCase()] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12) % 12;
}

/** "A3" -> 57, "C#4" -> 61 */
export function noteNameToMidi(name: string): number {
  const m = /^([A-Ga-g][#b]?)(-?\d)$/.exec(name.trim());
  if (!m) throw new Error(`bad note name ${name}`);
  const pc = PC[m[1][0].toUpperCase()] + (m[1][1] === "#" ? 1 : m[1][1] === "b" ? -1 : 0);
  return (Number(m[2]) + 1) * 12 + pc;
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export function midiToName(midi: number): string {
  return NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

export const mod12 = (x: number) => ((x % 12) + 12) % 12;
