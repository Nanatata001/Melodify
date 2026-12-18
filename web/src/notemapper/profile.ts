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
  fret_steps?: number[]; // semitones above the open string per fret; absent = chromatic
  melody_strings: number[];
  range_midi: [number, number];
  tunings: Record<string, TuningDef>;
  lai: Record<string, LaiDef>;
  default_lai: string;
}

/** Extra tunings the UI offers but the profile JSON does not ship. */
const EXTRA_TUNINGS: Record<string, Record<string, TuningDef>> = {
  phin: {
    Em: { name_th: "ลาย Em (E4 - B3 - E3)", strings: ["E4", "B3", "E3"], drone: ["E3"] },
  },
};

function withExtraTunings(profile: InstrumentProfile): InstrumentProfile {
  const extra = EXTRA_TUNINGS[profile.id];
  if (!extra) return profile;
  return { ...profile, tunings: { ...profile.tunings, ...extra } };
}

export const PROFILES: Record<string, InstrumentProfile> = {
  phin: withExtraTunings(phin as unknown as InstrumentProfile),
  guitar: withExtraTunings(guitar as unknown as InstrumentProfile),
};
