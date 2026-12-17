/**
 * Melody Studio v1.3 — Pure TypeScript MusicXML Exporter (React Native + Web)
 *
 * Guarantees valid MusicXML 4.0 structure for MuseScore / Guitar Pro / Sibelius:
 * - Paired `type="start"` and `type="stop"` tags for <hammer-on>, <pull-off>, and <wavy-line>.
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

  let openTag: 'h' | 'p' | '~' | null = null;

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
          const strNum = Math.max(1, Math.min(stringsCount, n.string ?? 1));
          const fretNum = Math.max(0, n.fret ?? 0);

          const techParts: string[] = [];
          const ornParts: string[] = [];

          // Close any previously opened spanner cleanly on this note
          if (first && openTag === 'h') {
            techParts.push('<hammer-on type="stop" number="1"/>');
            openTag = null;
          } else if (first && openTag === 'p') {
            techParts.push('<pull-off type="stop" number="1"/>');
            openTag = null;
          } else if (first && openTag === '~') {
            ornParts.push('<wavy-line type="stop" number="1"/>');
            openTag = null;
          }

          const isLastNoteOverall = n === sheet.notes.at(-1);
          if (first && n.tag === 'h') {
            techParts.push('<hammer-on type="start" number="1">H</hammer-on>');
            if (isLastNoteOverall) techParts.push('<hammer-on type="stop" number="1"/>');
            else openTag = 'h';
          } else if (first && n.tag === 'p') {
            techParts.push('<pull-off type="start" number="1">P</pull-off>');
            if (isLastNoteOverall) techParts.push('<pull-off type="stop" number="1"/>');
            else openTag = 'p';
          } else if (first && n.tag === '~') {
            ornParts.push('<wavy-line type="start" number="1"/>');
            if (isLastNoteOverall) ornParts.push('<wavy-line type="stop" number="1"/>');
            else openTag = '~';
          }

          techParts.push(`<string>${strNum}</string>`, `<fret>${fretNum}</fret>`);
          const ties = [!first && 'stop', !last && 'start'].filter(Boolean);
          const notations = `<notations>${ties.map((tie) => `<tied type="${tie}"/>`).join('')}${
            ornParts.length ? `<ornaments>${ornParts.join('')}</ornaments>` : ''
          }<technical>${techParts.join('')}</technical></notations>`;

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
    <score-part id="P1"><part-name>${instrument === 'guitar' ? 'Guitar' : 'Phin'}</part-name></score-part>
  </part-list>
  <part id="P1">
${measureXml}
  </part>
</score-partwise>
`;
}
