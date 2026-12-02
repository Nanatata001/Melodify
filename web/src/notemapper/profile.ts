import phin from "../../../profiles/phin.json";
import guitar from "../../../profiles/guitar.json";

export interface TuningDef {
  name_th: string;
  strings: string[]; // high to low, string 1 first
  drone: string[];
}

export interface LaiDef {
  name_th: string;
  tuning: string;
  do: string | null; // pitch class of ด; null = detect automatically
  home: string | null;
  scale: string[] | null;
}

export interface InstrumentProfile {
  id: string;
  name_th: string;
  max_fret: number;
  melody_strings: number[];
  range_midi: [number, number];
  tunings: Record<string, TuningDef>;
  lai: Record<string, LaiDef>;
  default_lai: string;
}

export const PROFILES: Record<string, InstrumentProfile> = {
  phin: phin as unknown as InstrumentProfile,
  guitar: guitar as unknown as InstrumentProfile,
};
