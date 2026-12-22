/**
 * Phin/guitar note model, ported from docs/ux-redesign/prototype/app.js (ลายใหญ่: ด = C4).
 * Beats are the time unit inside a section; seconds = beat * 60 / bpm.
 */
export type Tag = 'h' | 'p' | null;

export type Note = {
  id: number;
  midi: number;
  beat: number;
  dur: number;
  /** hammer-on (h) / pull-off (p). Owner decision: only these two techniques are shown. */
  tag: Tag;
  /** the AI guessed the tag but is not sure → shown as "h?" for the player to confirm */
  tagUnsure: boolean;
  /** the AI is not sure about the pitch */
  unsure: boolean;
  /** string number, 1 = highest */
  s: number;
  /**
   * Real onset/offset in ms from the section start (SYNC-HP-PLAN Q1). Highlight and playhead use
   * these; `beat`/`dur` only place the note on the sheet. Old local data has none: see time-map.ts.
   */
  startMs?: number;
  endMs?: number;
  /** vibrato (~), experimental display (Q9/Q11) */
  vib?: boolean;
  guitarTechnique?: 'slide' | 'bend';
  /** the AI guessed the vibrato but is not sure */
  vibUnsure?: boolean;
  /** who set the technique marks: 'user' = confirmed or edited by the player (always a solid line) */
  tagBy?: 'ai' | 'user';
  /** the player confirmed this out-of-scale pitch is intended; cleared when the pitch changes */
  scaleOk?: boolean;
  /** player/instrument line (events.part); parts are fingered independently */
  part?: number | null;
  /** 'pair': one of two strings plucked together an octave apart (events.voice_role) */
  voiceRole?: 'pair' | null;
  /** tremolo / ดีดรัว articulation */
  tremolo?: boolean;
  /** the AI guessed the tremolo but is not sure */
  tremoloUnsure?: boolean;
  /** who set the tremolo mark */
  tremoloBy?: 'ai' | 'user';
  /** detected tremolo stroke rate in Hz */
  tremoloRateHz?: number;
  /** identifier grouping notes in one legato chain */
  legatoGroupId?: number;
  /** true when this legato group is a rapid 2–4 note cluster anchored to one quarter-beat slot */
  legatoCluster?: boolean;
};

export type Instrument = 'phin' | 'guitar';

export const SOLF = ['ด', 'ด#', 'ร', 'ร#', 'ม', 'ฟ', 'ฟ#', 'ซ', 'ซ#', 'ล', 'ล#', 'ท'] as const;
const SCALE = new Set([9, 0, 2, 4, 7]); // ล ด ร ม ซ
export const OPEN: Record<number, number> = { 1: 64, 2: 57, 3: 52 }; // E4 A3 E3 (profiles/phin.json ลายใหญ่)
/** Open-string MIDI per instrument (string 1 = highest). Guitar uses standard tuning E A D G B E. */
export const OPEN_BY: Record<'phin' | 'guitar', Record<number, number>> = {
  phin: OPEN,
  guitar: { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40 },
};
/** Highest fret per instrument (profiles/phin.json and guitar.json max_fret). */
export const MAX_FRET_BY: Record<Instrument, number> = { phin: 15, guitar: 19 };
/**
 * Phin frets follow the scale, not semitones: semitones above the open string for frets 0-15,
 * the same on every string (Hamdan et al. 2025, BioResources 20(4), measured 15-fret phin).
 */
export const PHIN_FRET_STEPS: readonly number[] = [0, 1, 2, 3, 5, 7, 8, 10, 12, 13, 15, 17, 19, 20, 22, 24];
/** Fret that sounds `semis` above the open string, or NaN when the phin has no such fret. Guitar frets are semitones. */
export function fretForSemitones(semis: number, phin: boolean): number {
  if (!phin) return semis;
  const fret = PHIN_FRET_STEPS.indexOf(semis);
  return fret >= 0 ? fret : Number.NaN;
}
/** Semitones above the open string for a fret (NaN past the phin's last fret). */
export function semitonesForFret(fret: number, phin: boolean): number {
  return phin ? PHIN_FRET_STEPS[fret] ?? Number.NaN : fret;
}
/** Default/phin limit, kept for older callers; the score context decides the real one. */
export const MAX_FRET = MAX_FRET_BY.phin;
export const TAG_TH = { h: 'ตีขึ้น', p: 'ดึงลง' } as const;

/**
 * Open-string MIDI per tuning (string 1 = highest), mirroring profiles/*.json.
 * phin noi is phin yai a whole tone lower; guitar "phin" is open Am (E A E A C E, low → high).
 */
export const TUNINGS: Record<string, Record<number, number>> = {
  'phin:yai': OPEN,
  'phin:noi': { 1: 62, 2: 55, 3: 50 },
  'guitar:standard': OPEN_BY.guitar,
  'guitar:drop_d': { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 38 },
  'guitar:eb': { 1: 63, 2: 58, 3: 54, 4: 49, 5: 44, 6: 39 },
  'guitar:phin': { 1: 64, 2: 60, 3: 57, 4: 52, 5: 45, 6: 40 },
};

/**
 * Score context: where ด sits and which open strings are in use, for the section on screen.
 * Every syllable, octave, scale and fret helper below reads it, so ลายเล็ก (ด = Bb) and guitar
 * tunings display correctly without threading props through every component. Set it with
 * setScoreContext() before rendering a section; the default is phin ลายใหญ่ (ด = C4).
 */
const ctx = { capo: 0, instrument: 'phin' as Instrument, doMidi: 60, open: OPEN as Record<number, number>, scale: SCALE, maxFret: MAX_FRET_BY.phin };

export function resolveCapo(instrument: string | undefined, capo?: number): number {
  return instrument === 'guitar' && Number.isInteger(capo) && capo! >= 0 && capo! <= 7 ? capo! : 0;
}

export function setScoreContext(c: { instrument?: Instrument; capo?: number; doMidi?: number; tuningKey?: string; scale?: number[] | null }) {
  ctx.instrument = c.instrument ?? (c.tuningKey?.startsWith('guitar:') ? 'guitar' : 'phin');
  ctx.capo = resolveCapo(ctx.instrument, c.capo);
  ctx.doMidi = c.doMidi ?? 60;
  ctx.open = (c.tuningKey && TUNINGS[c.tuningKey]) || OPEN_BY[ctx.instrument];
  ctx.scale = c.scale ? new Set(c.scale) : SCALE;
  ctx.maxFret = MAX_FRET_BY[ctx.instrument] - ctx.capo;
}
export const maxFret = () => ctx.maxFret;
export const doMidi = () => ctx.doMidi;
export const openStrings = (includeCapo = true) => includeCapo && ctx.capo
  ? Object.fromEntries(Object.entries(ctx.open).map(([s, midi]) => [s, midi + ctx.capo])) : ctx.open;

export const pc = (m: number) => (((m - ctx.doMidi) % 12) + 12) % 12;
export const oct = (m: number) => Math.floor((m - ctx.doMidi) / 12);
export const sylOf = (m: number) => SOLF[pc(m)];
/** `inst` is accepted for older callers; the active score context decides the tuning. */
export const fretOf = (m: number, s: number, _inst?: Instrument) =>
  fretForSemitones(m - (ctx.open[s] ?? Number.NaN) - ctx.capo, ctx.instrument === 'phin');
export const validString = (m: number, s: number, _inst?: Instrument) =>
  s in ctx.open && fretOf(m, s) >= 0 && fretOf(m, s) <= ctx.maxFret;
/** The note can be played somewhere on this instrument and tuning. */
export const playable = (m: number) => Object.keys(ctx.open).some((s) => validString(m, Number(s)));
/**
 * String for a pitch: among playable strings, the lowest fret. If no string can play it (too low or
 * above the top fret), the string where it is closest to playable; the score shows "–" and flags it.
 */
export const defString = (m: number) => {
  const strings = Object.keys(ctx.open).map(Number);
  const ok = strings.filter((s) => validString(m, s));
  if (ok.length) return ok.reduce((best, s) => (fretOf(m, s) < fretOf(m, best) ? s : best));
  // Distance in semitones from the playable range; a phin pitch between two frets counts as just outside.
  const top = semitonesForFret(ctx.maxFret, ctx.instrument === 'phin');
  const miss = (s: number) => {
    const semis = m - (ctx.open[s] ?? Number.NaN) - ctx.capo;
    return semis < 0 ? -semis : semis > top ? semis - top : 0.5;
  };
  return strings.reduce((best, s) => (miss(s) < miss(best) ? s : best));
};
/** Fret text for the score: the number, or "–" when this string cannot play the note. */
export const fretLabel = (m: number, s: number) => (validString(m, s) ? String(fretOf(m, s)) : '–');
/** Outside the section's scale and not yet confirmed by the player. */
export const outOfScale = (n: Note) => ctx.instrument === 'phin' && !n.scaleOk && !ctx.scale.has(pc(n.midi));
export const needsCheck = (n: Note) =>
  n.unsure || n.tagUnsure || Boolean(n.tremolo && n.tremoloUnsure) || outOfScale(n) || !validString(n.midi, n.s);
/** Thai name with octave, e.g. "ล ต่ำ", "ด สูง". */
export const noteName = (n: Pick<Note, 'midi'>) => `${sylOf(n.midi)}${oct(n.midi) < 0 ? ' ต่ำ' : oct(n.midi) > 0 ? ' สูง' : ''}`;
export const midiToHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
export const beatsToSec = (beats: number, bpm: number) => (beats * 60) / bpm;
export const secToBeats = (sec: number, bpm: number) => (sec * bpm) / 60;

let uid = 1;
export const nextNoteId = () => uid++;

/** Ids restart at 1 each launch, so keep new ids above every note already loaded from saved work. */
export function reserveNoteIds(notes: readonly Pick<Note, 'id'>[]): void {
  for (const n of notes) if (n.id >= uid) uid = n.id + 1;
}

/**
 * Parse the compact demo notation: one string per 4-beat bar, tokens separated by spaces.
 * "ด/ร(h)" splits a beat; "-" extends the previous note; "," / "'" = octave down/up;
 * "(h?)" = AI-guessed technique; trailing "?" = unsure pitch.
 */
export function parseBars(bars: string[]): Note[] {
  const out: Note[] = [];
  bars.forEach((bar, b) => {
    bar.split(' ').forEach((tok, k) => {
      const beat = b * 4 + k;
      if (tok === '-') {
        if (out.length) out[out.length - 1].dur += 1;
        return;
      }
      const parts = tok.split('/');
      parts.forEach((p, j) => {
        const m = p.match(/^([฀-๿]+#?)([,']?)(?:\((h|p)(\?)?\))?([?!])?$/u);
        if (!m) return;
        const midi = 60 + SOLF.indexOf(m[1] as (typeof SOLF)[number]) + (m[2] === ',' ? -12 : m[2] === "'" ? 12 : 0);
        out.push({
          id: nextNoteId(), midi, beat: beat + j / parts.length, dur: 1 / parts.length,
          tag: (m[3] as Tag) || null, tagUnsure: !!m[4], unsure: m[5] === '?', s: defString(midi),
        });
      });
    });
  });
  return out;
}

/** Instrument settings mirroring profiles/phin.json and profiles/guitar.json. Tunings low → high. */
export const INSTR = {
  phin: {
    name: 'พิณ 3 สาย', strings: 3, defLai: 'yai',
    lai: { yai: ['ลายใหญ่', 'yai'], noi: ['ลายเล็ก', 'noi'] },
    tunings: { yai: 'ลายใหญ่ (E A E)', noi: 'ลายเล็ก (D G D)' },
  },
  guitar: {
    name: 'กีตาร์ 6 สาย', strings: 6, defLai: 'auto',
    lai: { auto: ['เล่นทั่วไป (หาคีย์ให้)', 'standard'], yai: ['ลายใหญ่ (Am)', 'phin'], noi: ['ลายเล็ก (Gm)', 'phin'] },
    tunings: { standard: 'ปกติ (E A D G B E)', drop_d: 'Drop D (D A D G B E)', eb: 'Eb (Eb Ab Db Gb Bb Eb)', phin: 'ตั้งสายแบบพิณ (E A E A C E)' },
  },
} as const satisfies Record<Instrument, {
  name: string; strings: number; defLai: string;
  lai: Record<string, readonly [string, string]>; tunings: Record<string, string>;
}>;

export const SPEEDS = [0.5, 0.6, 0.75, 0.85, 1, 1.25] as const;
export const speedLabel = (v: number) => (v === 1 ? '1× ปกติ' : `${v}×`);
export const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
