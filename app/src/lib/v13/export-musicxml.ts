/**
 * Melody Studio v1.3 — Pure TypeScript MusicXML Exporter (React Native + Web)
 *
 * Guarantees valid MusicXML 4.0 structure for MuseScore / Guitar Pro / Sibelius:
 * - <hammer-on>/<pull-off> (+ <slur>) start on the note before the tagged one and stop on it; <wavy-line> spans the tagged note.
 * - TAB clef and tuning reflect the instrument's strings.
 * - Thai solfege <lyric> attached to every note.
 */
import { formatThaiOctave, resolveTuning, type BridgeSheet } from '@/lib/v13/score-bridge';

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

function pitchXml(midi: number, prefix = ''): string {
  const m = Math.round(midi);
  const [step, alter] = STEP_NAMES[((m % 12) + 12) % 12];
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
  opts: { title?: string; composer?: string; stringsCount?: number } = {},
): string {
  const title = escapeXml(opts.title || 'Melodify Score');
  const composer = escapeXml(opts.composer || 'Melodify Studio v1.3');
  const stringsCount = Math.max(3, Math.min(6, Math.round(opts.stringsCount ?? (sheet.tuning === 'standard' ? 6 : 3))));
  const instrument = stringsCount > 3 || sheet.tuning === 'standard' ? 'guitar' : 'phin';
  const tuning = resolveTuning(instrument, sheet.tuning);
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
    note: Note | null;
    value: (typeof NOTE_VALUES)[number];
    first: boolean;
    last: boolean;
  };
  const measures: Fragment[][] = [[]];
  let cursor = 0;

  const pack = (note: Note | null, duration: number) => {
    let remaining = duration;
    while (remaining > 0) {
      const measureIndex = Math.floor(cursor / measureCapacity);
      const available = measureCapacity - (cursor % measureCapacity);
      const value = NOTE_VALUES.find(([length]) => length <= Math.min(available, remaining))!;
      const [length] = value;
      (measures[measureIndex] ??= []).push({
        note,
        value,
        first: duration === remaining,
        last: length === remaining,
      });
      cursor += length;
      remaining -= length;
    }
  };
  for (const note of sheet.notes) {
    const onset = Math.round(note.start_ms * divisions / msPerQuarter);
    const end = Math.round(note.end_ms * divisions / msPerQuarter);
    if (!Number.isFinite(onset) || !Number.isFinite(end)) continue;
    pack(null, onset - cursor);
    pack(note, Math.max(1, end - onset));
  }
  if (cursor === 0) pack(null, measureCapacity);

  // A tag sits on the note reached by the technique (ร(h)): the arc starts on the note before it.
  const nextNote = new Map(sheet.notes.map((n, i) => [n, sheet.notes[i + 1]]));
  const arc = { h: 'hammer-on', p: 'pull-off' } as const;

  const measureXml = measures
    .map((mNotes, mIdx) => {
      const attrs =
        mIdx === 0
          ? `<attributes>
        <divisions>${divisions}</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>TAB</sign><line>${Math.ceil(stringsCount / 2)}</line></clef>
        <staff-details>
          <staff-lines>${stringsCount}</staff-lines>
          ${staffTuning}
        </staff-details>
      </attributes>
      <sound tempo="${bpm}"/>`
          : '';

      const noteNodes = mNotes
        .map(({ note: n, value: [duration, type, dotted], first, last }) => {
          const rhythm = `<type>${type}</type>${dotted ? '<dot/>' : ''}`;
          if (!n) return `<note><rest/><duration>${duration}</duration>${rhythm}</note>`;
          const techParts: string[] = [];
          const ornParts: string[] = [];
          const slurs: string[] = [];
          const next = nextNote.get(n);

          if (first && (n.tag === 'h' || n.tag === 'p')) {
            techParts.push(`<${arc[n.tag]} type="stop" number="1"/>`);
            slurs.push('<slur type="stop" number="1"/>');
          }
          if (last && (next?.tag === 'h' || next?.tag === 'p')) {
            techParts.push(`<${arc[next.tag]} type="start" number="1">${next.tag.toUpperCase()}</${arc[next.tag]}>`);
            slurs.push('<slur type="start" number="1"/>');
          }
          if (n.tag === '~' && first) ornParts.push('<wavy-line type="start" number="1"/>');
          if (n.tag === '~' && last) ornParts.push('<wavy-line type="stop" number="1"/>');

          // No fret (a pitch between phin scale frets) = no string/fret, so the TAB never shows a wrong position.
          if (n.string !== null && n.fret !== null) techParts.push(`<string>${n.string}</string>`, `<fret>${n.fret}</fret>`);
          const ties = [!first && 'stop', !last && 'start'].filter(Boolean);
          const notations = `<notations>${ties.map((tie) => `<tied type="${tie}"/>`).join('')}${slurs.join('')}${
            ornParts.length ? `<ornaments>${ornParts.join('')}</ornaments>` : ''
          }${techParts.length ? `<technical>${techParts.join('')}</technical>` : ''}</notations>`;

          return `<note>
        <pitch>${pitchXml(n.midi)}</pitch>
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
  <identification><creator type="composer">${composer}</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>${instrument === 'guitar' ? 'Guitar' : 'Phin'}</part-name>
      <score-instrument id="P1-I1"><instrument-name>${instrument === 'guitar' ? 'Acoustic Guitar' : 'Phin'}</instrument-name></score-instrument>
      <midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>26</midi-program></midi-instrument>
    </score-part>
  </part-list>
  <part id="P1">
${measureXml}
  </part>
</score-partwise>
`;
}
