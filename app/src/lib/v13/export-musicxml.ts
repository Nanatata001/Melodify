/**
 * Melody Studio v1.3 — Pure TypeScript MusicXML Exporter (React Native + Web)
 *
 * Guarantees valid MusicXML 4.0 structure for MuseScore / Guitar Pro / Sibelius:
 * - <hammer-on>/<pull-off> (+ <slur>) start on the note before the tagged one and stop on it; <wavy-line> spans the tagged note.
 * - TAB clef and tuning reflect the instrument's strings.
 * - Thai solfege <lyric> attached to every note.
 * - Chords are <harmony> symbols over the notes; rests run on under chords that outlast the notes.
 */
import { formatThaiOctave, resolveTuning, type BridgeSheet } from '@/lib/v13/score-bridge';
import type { MusicalKeyId, StudioInstrument } from '@/types/v13';

export const keyFifths: Record<MusicalKeyId, number> = {
  C_major: 0, D_major: 2, E_major: 4, F_major: -1, G_major: 1, A_major: 3,
  A_minor: 0, D_minor: -1, phin_pentatonic: 0,
};

const STEP_NAMES = [
  ['C', 0],
  ['C', 1],
  ['D', 0],
  ['D', 1],
  ['E', 0],
  ['F', 0],
  ['F', 1],
  ['G', 0],
  ['G', 1],
  ['A', 0],
  ['A', 1],
  ['B', 0],
] as const;

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function pitchXml(midi: number, prefix = '', flats = false): string {
  const m = Math.round(midi);
  const pc = ((m % 12) + 12) % 12;
  // In a flat key a black key is the note above, lowered.
  const flat = flats && STEP_NAMES[pc][1] > 0;
  const [step, alter] = flat ? [STEP_NAMES[pc + 1][0], -1] : STEP_NAMES[pc];
  const octave = Math.floor(m / 12) - 1;
  return `<${prefix}step>${step}</${prefix}step>${alter ? `<${prefix}alter>${alter}</${prefix}alter>` : ''}<${prefix}octave>${octave}</${prefix}octave>`;
}

const NOTE_VALUES = [
  [16, 'whole', false],
  [12, 'half', true],
  [8, 'half', false],
  [6, 'quarter', true],
  [4, 'quarter', false],
  [3, 'eighth', true],
  [2, 'eighth', false],
  [1, '16th', false],
] as const;

export function exportSheetToMusicXml(
  sheet: BridgeSheet,
  opts: { title?: string; composer?: string; musicalKey?: MusicalKeyId; lyrics?: string; stringsCount?: number; capo?: number; instrument?: StudioInstrument } = {},
): string {
  const title = escapeXml(opts.title || 'Melodify Score');
  const key = opts.musicalKey ?? 'C_major';
  const mode = key === 'phin_pentatonic' ? 'none' : key.endsWith('_minor') ? 'minor' : 'major';
  const composer = opts.composer ? `<creator type="composer">${escapeXml(opts.composer)}</creator>` : '';
  const fields = [opts.lyrics ? `<miscellaneous-field name="melodify-lyrics">${escapeXml(opts.lyrics)}</miscellaneous-field>` : '', sheet.notes.at(-1)?.slide ? '<miscellaneous-field name="melodify-final-slide">true</miscellaneous-field>' : ''].join('');
  const lyrics = fields ? `<miscellaneous>${fields}</miscellaneous>` : '';
  const stringsCount = Math.max(3, Math.min(6, Math.round(opts.stringsCount ?? (sheet.tuning === 'standard' ? 6 : 3))));
  const instrument = stringsCount > 3 || sheet.tuning === 'standard' ? 'guitar' : 'phin';
  const tuning = resolveTuning(instrument, sheet.tuning);
  const partName = { phin: 'Phin', guitar: 'Guitar', khaen: 'Khaen', piano: 'Piano', ranat: 'Ranat' }[opts.instrument ?? instrument];
  // MusicXML staff lines count from the bottom, TAB strings from the top.
  const staffTuning = Array.from({ length: stringsCount }, (_, index) =>
    `<staff-tuning line="${index + 1}">${pitchXml(tuning.open[stringsCount - index], 'tuning-')}</staff-tuning>`,
  ).join('');
  const bpm = sheet.bpm && sheet.bpm > 0 ? sheet.bpm : 108;
  const msPerQuarter = 60000 / bpm;
  const divisions = 4; // 16th-note resolution

  const measureCapacity = 4 * divisions;
  type Note = BridgeSheet['notes'][number];
  type Fragment = {
    at: number;
    note: Note | null;
    chord: boolean;
    value: (typeof NOTE_VALUES)[number];
    first: boolean;
    last: boolean;
  };
  const measures: Fragment[][] = [[]];
  let cursor = 0;

  const slot = (ms: number) => Math.max(0, Math.round(ms * divisions / msPerQuarter));
  // Split sustained voices at each new onset. Only the first pitch in a chord advances time.
  const events = sheet.notes.flatMap((note) => {
    const start = slot(note.start_ms);
    const end = Math.max(start + 1, slot(note.end_ms));
    return Number.isFinite(start) && Number.isFinite(end) ? [{ note, start, end }] : [];
  });
  const harmonies = sheet.chords.flatMap(({ chord, dur, startMs }) => {
    const [, step, accidental, suffix] = /^([A-G])([#b]?)(.*)$/.exec(chord) ?? [];
    return step ? [{ step, accidental, suffix, start: slot(startMs), end: Math.max(slot(startMs) + 1, slot(startMs + dur * msPerQuarter)) }] : [];
  });
  const harmoniesEnd = Math.max(0, ...harmonies.map(({ end }) => end));
  let active: typeof events = [];
  let i = 0;
  do {
    while (i < events.length && events[i].start <= cursor) active.push(events[i++]);
    const limit = active.reduce((end, voice) => Math.min(end, voice.end), events[i]?.start ?? Infinity);
    const available = Math.min(measureCapacity - cursor % measureCapacity, limit - cursor);
    const value = NOTE_VALUES.find(([length]) => length <= available)!;
    const measure = measures[Math.floor(cursor / measureCapacity)] ??= [];
    if (!active.length) measure.push({ at: cursor, note: null, value, chord: false, first: true, last: true });
    active.forEach(({ note, start, end }, index) => measure.push({
      at: cursor, note, value, chord: index > 0, first: cursor === start, last: cursor + value[0] === end,
    }));
    cursor += value[0];
    active = active.filter(({ end }) => end > cursor);
  } while (active.length || i < events.length || cursor < harmoniesEnd);

  // A tag sits on the note reached by the technique (ร(h)): the arc starts on the note before it.
  const nextNote = new Map(sheet.notes.map((n, i) => [n, sheet.notes[i + 1]]));
  const previousNote = new Map(sheet.notes.map((n, i) => [n, sheet.notes[i - 1]]));
  const arcFrom = new Map(sheet.notes.flatMap((n, i) => {
    if (n.tag !== 'h' && n.tag !== 'p') return [];
    const earlier = sheet.notes.slice(0, i).filter(({ start_ms }) => start_ms < n.start_ms);
    // The finger lands on the string that was just played, which need not be the last note written.
    const from = earlier.findLast(({ start_ms, string }) => string === n.string && start_ms === earlier.at(-1)!.start_ms) ?? sheet.notes[i - 1];
    return from ? [[from, n] as const] : [];
  }));
  const arc = { h: 'hammer-on', p: 'pull-off' } as const;

  const measureXml = measures
    .map((mNotes, mIdx) => {
      const attrs =
        mIdx === 0
          ? `<attributes>
        <divisions>${divisions}</divisions>
        <key><fifths>${keyFifths[key]}</fifths><mode>${mode}</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>TAB</sign><line>${Math.ceil(stringsCount / 2)}</line></clef>
        <staff-details>
          <staff-lines>${stringsCount}</staff-lines>
          ${staffTuning}${opts.capo ? `<capo>${opts.capo}</capo>` : ''}
        </staff-details>
      </attributes>
      <sound tempo="${bpm}"/>`
          : '';

      const noteNodes = mNotes
        .map(({ at, note: n, value: [duration, type, dotted], first, last, chord }) => {
          const rhythm = `<type>${type}</type>${dotted ? '<dot/>' : ''}`;
          const symbols = chord ? '' : harmonies.filter(({ start }) => start >= at && start < at + duration).map(({ step, accidental, suffix, start }) =>
            `<harmony><root><root-step>${step}</root-step>${accidental ? `<root-alter>${accidental === '#' ? 1 : -1}</root-alter>` : ''}</root><kind text="${
              escapeXml(suffix)}">${/^m(?!aj)/.test(suffix) ? 'minor' : 'major'}</kind>${start > at ? `<offset>${start - at}</offset>` : ''}</harmony>`).join('');
          if (!n) return `${symbols}<note><rest/><duration>${duration}</duration>${rhythm}</note>`;
          const techParts: string[] = [];
          const ornParts: string[] = [];
          const marks: string[] = [];
          const next = nextNote.get(n);
          if (first && previousNote.get(n)?.slide) marks.push('<slide type="stop" number="1"/>');
          if (first && n.slide && next) marks.push('<slide type="start" number="1"/>');
          if (first && n.accent) marks.push('<articulations><accent/></articulations>');

          if (first && (n.tag === 'h' || n.tag === 'p')) {
            techParts.push(`<${arc[n.tag]} type="stop" number="1"/>`);
            marks.push('<slur type="stop" number="1"/>');
          }
          const to = arcFrom.get(n)?.tag;
          if (last && (to === 'h' || to === 'p')) {
            techParts.push(`<${arc[to]} type="start" number="1">${to.toUpperCase()}</${arc[to]}>`);
            marks.push('<slur type="start" number="1"/>');
          }
          if (n.tag === '~' && first) ornParts.push('<wavy-line type="start" number="1"/>');
          if (n.tremolo) ornParts.push('<tremolo type="single">3</tremolo>');
          if (n.tag === '~' && last) ornParts.push('<wavy-line type="stop" number="1"/>');

          // No fret (a pitch between phin scale frets) = no string/fret, so the TAB never shows a wrong position.
          if (n.string !== null && n.fret !== null) techParts.push(`<string>${n.string}</string>`, `<fret>${n.fret}</fret>`);
          const ties = [!first && 'stop', !last && 'start'].filter(Boolean);
          const notations = `<notations>${ties.map((tie) => `<tied type="${tie}"/>`).join('')}${marks.join('')}${
            ornParts.length ? `<ornaments>${ornParts.join('')}</ornaments>` : ''
          }${techParts.length ? `<technical>${techParts.join('')}</technical>` : ''}</notations>`;

          return `${symbols}<note>${chord ? '<chord/>' : ''}
        <pitch>${pitchXml(n.midi, '', keyFifths[key] < 0)}</pitch>
        <duration>${duration}</duration>
        ${ties.map((tie) => `<tie type="${tie}"/>`).join('')}
        ${rhythm}
        ${notations}
        ${first ? `<lyric number="1"><text>${escapeXml(formatThaiOctave(n.syllable, n.octave))}</text></lyric>` : ''}
      </note>`;
        })
        .join('\n      ');

      return `    <measure number="${mIdx + 1}">
      ${attrs}
      ${noteNodes}
    </measure>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${title}</work-title></work>
  <identification>${composer}${lyrics}</identification>
  <part-list>
    <score-part id="P1"><part-name>${partName}</part-name>
      <score-instrument id="P1-I1"><instrument-name>${partName === 'Guitar' ? 'Acoustic Guitar' : partName}</instrument-name></score-instrument>
      <midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>26</midi-program></midi-instrument>
    </score-part>
  </part-list>
  <part id="P1">
${measureXml}
  </part>
</score-partwise>
`;
}
