/**
 * Melody Studio v1.3 — Pure TypeScript MusicXML Exporter (React Native + Web)
 *
 * Guarantees valid MusicXML 4.0 structure for MuseScore / Guitar Pro / Sibelius:
 * - Paired `type="start"` and `type="stop"` tags for <hammer-on>, <pull-off>, and <wavy-line>.
 * - Clean <clef><sign>TAB</sign><line>5</line></clef> matching <staff-type>tab</staff-type>.
 * - Thai solfege <lyric> attached to every note.
 */
import type { BridgeSheet } from '@/lib/v13/score-bridge';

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

function midiToPitchXml(midi: number): string {
  const m = Math.round(midi);
  const [step, alter] = STEP_NAMES[((m % 12) + 12) % 12];
  const octave = Math.floor(m / 12) - 1;
  return `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`;
}

export function exportSheetToMusicXml(
  sheet: BridgeSheet,
  opts: { title?: string; composer?: string; stringsCount?: number } = {},
): string {
  const title = escapeXml(opts.title || 'Melodify Score');
  const composer = escapeXml(opts.composer || 'Melodify Studio v1.3');
  const stringsCount = Math.max(3, Math.min(6, opts.stringsCount ?? 3));
  const bpm = sheet.bpm && sheet.bpm > 0 ? Math.round(sheet.bpm) : 112;
  const msPerQuarter = 60000 / bpm;
  const divisions = 4; // 16th-note resolution

  // Group notes into 4-beat measures (8 notes/measure fallback)
  const notesPerBar = 8;
  const measures: (typeof sheet.notes)[] = [];
  for (let i = 0; i < Math.max(1, sheet.notes.length); i += notesPerBar) {
    measures.push(sheet.notes.slice(i, i + notesPerBar));
  }

  let openTag: 'h' | 'p' | '~' | null = null;

  const measureXml = measures
    .map((mNotes, mIdx) => {
      const attrs =
        mIdx === 0
          ? `<attributes>
        <divisions>${divisions}</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>TAB</sign><line>5</line></clef>
        <staff-details>
          <staff-type>tab</staff-type>
          <staff-lines>${stringsCount}</staff-lines>
        </staff-details>
      </attributes>
      <direction placement="above"><sound tempo="${bpm}"/></direction>`
          : '';

      const noteNodes = mNotes
        .map((n, localIdx) => {
          const durDivs = Math.max(1, Math.round(((n.end_ms - n.start_ms) / msPerQuarter) * divisions));
          const typeName = durDivs >= 8 ? 'half' : durDivs >= 4 ? 'quarter' : durDivs >= 2 ? 'eighth' : '16th';
          const strNum = Math.max(1, Math.min(stringsCount, n.string ?? 1));
          const fretNum = Math.max(0, n.fret ?? 0);

          const techParts: string[] = [
            `<string>${strNum}</string>`,
            `<fret>${fretNum}</fret>`,
          ];
          const ornParts: string[] = [];

          // Close any previously opened spanner cleanly on this note
          if (openTag === 'h') {
            techParts.push('<hammer-on type="stop" number="1"/>');
            openTag = null;
          } else if (openTag === 'p') {
            techParts.push('<pull-off type="stop" number="1"/>');
            openTag = null;
          } else if (openTag === '~') {
            ornParts.push('<wavy-line type="stop" number="1"/>');
            openTag = null;
          }

          const isLastNoteOverall = mIdx === measures.length - 1 && localIdx === mNotes.length - 1;
          if (n.tag === 'h') {
            techParts.push('<hammer-on type="start" number="1">H</hammer-on>');
            if (isLastNoteOverall) techParts.push('<hammer-on type="stop" number="1"/>');
            else openTag = 'h';
          } else if (n.tag === 'p') {
            techParts.push('<pull-off type="start" number="1">P</pull-off>');
            if (isLastNoteOverall) techParts.push('<pull-off type="stop" number="1"/>');
            else openTag = 'p';
          } else if (n.tag === '~') {
            ornParts.push('<wavy-line type="start" number="1"/>');
            if (isLastNoteOverall) ornParts.push('<wavy-line type="stop" number="1"/>');
            else openTag = '~';
          }

          const notations = `<notations><technical>${techParts.join('')}</technical>${
            ornParts.length ? `<ornaments>${ornParts.join('')}</ornaments>` : ''
          }</notations>`;

          return `<note>
        ${midiToPitchXml(n.midi)}
        <duration>${durDivs}</duration>
        <type>${typeName}</type>
        ${notations}
        <lyric number="1"><text>${escapeXml(n.thai)}</text></lyric>
      </note>`;
        })
        .join('\n      ');

      return `    <measure number="${mIdx + 1}">
      ${attrs}
      ${noteNodes || '<note><rest/><duration>16</duration><type>whole</type></note>'}
    </measure>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${title}</work-title></work>
  <identification><creator type="composer">${composer}</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>${stringsCount === 6 ? 'Guitar' : 'Phin'}</part-name></score-part>
  </part-list>
  <part id="P1">
${measureXml}
  </part>
</score-partwise>
`;
}
