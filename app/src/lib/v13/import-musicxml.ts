import { keyFifths } from '@/lib/v13/export-musicxml';
import { resolveTuning } from '@/lib/v13/score-bridge';
import type { CompositionItem, StudioProject } from '@/types/v13';

type Element = { name: string; attributes: string; text: string; children: Element[] };

function invalid(): never {
  throw new Error('Invalid or unsupported MusicXML');
}

function decodeXml(text: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);|&/gi, (_, code: string | undefined) => {
    if (!code) return invalid();
    if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16));
    if (code.startsWith('#')) return String.fromCodePoint(Number(code.slice(1)));
    return entities[code] ?? invalid();
  });
}

// shortcut: plain score-partwise XML with one part and one voice (chords and ties are fine), use a cross-platform XML library for broader import.
function readXml(xml: string): Element {
  const document: Element = { name: '', attributes: '', text: '', children: [] };
  const stack = [document];
  // The external MusicXML DTD is optional metadata. Internal declarations never enter the parser.
  const tokens = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE\s+score-partwise\b[^<>\[\]]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy;
  let match: RegExpExecArray | null;
  let end = 0;
  while ((match = tokens.exec(xml))) {
    end = tokens.lastIndex;
    const [, cdata, closing, name, attributes, selfClosing, text] = match;
    const parent = stack[stack.length - 1];
    if (closing) {
      if (parent.name !== closing) invalid();
      stack.pop();
    } else if (name) {
      const element: Element = { name, attributes, text: '', children: [] };
      parent.children.push(element);
      if (!selfClosing) stack.push(element);
    } else if (cdata !== undefined || text !== undefined) {
      parent.text += cdata ?? decodeXml(text);
    }
  }
  const [root] = document.children;
  if (end !== xml.length || stack.length !== 1 || document.text.trim()
      || document.children.length !== 1 || root.name !== 'score-partwise') invalid();
  return root;
}

const child = (node: Element | undefined, name: string) => node?.children.find((element) => element.name === name);
const children = (node: Element | undefined, name: string) => node?.children.filter((element) => element.name === name) ?? [];
const value = (node: Element | undefined, name: string) => child(node, name)?.text.trim();
const attribute = (node: Element, name: string) => {
  for (const [, key, doubleQuoted, singleQuoted] of node.attributes.matchAll(/\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (key === name) return decodeXml(doubleQuoted ?? singleQuoted);
  }
  return undefined;
};
const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function pitch(node: Element | undefined, prefix = ''): number {
  const step = steps[value(node, prefix + 'step') ?? ''];
  const octave = Number(value(node, prefix + 'octave') || NaN);
  const alter = Number(value(node, prefix + 'alter') ?? 0);
  const midi = (octave + 1) * 12 + step + alter;
  if (!Number.isInteger(octave) || !Number.isInteger(alter) || !Number.isInteger(midi) || midi < 0 || midi > 127) invalid();
  return midi;
}

/** `onUnsure` is called when the file says something the score cannot show, so the notes need a look. */
export function importMusicXml(xml: string, onUnsure?: () => void): Partial<StudioProject> {
  const root = readXml(xml);
  const parts = children(root, 'part');
  if (parts.length !== 1) invalid();
  const measures = children(parts[0], 'measure');
  const partName = value(child(child(root, 'part-list'), 'score-part'), 'part-name');
  // Times are in beats.
  type Timed = { item: Exclude<CompositionItem, { type: 'chord' }>; start: number; end: number };
  const timed: Timed[] = [];
  const symbols: { name: string; start: number; barEnd: number }[] = [];
  /** Notes tied on to the next note. */
  let held: Timed[] = [];
  let at = 0;
  let onset = 0;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  let divisions = 1;
  let transpose = 0;
  let bpm: number | undefined;
  let printed = false;
  let staffDetails: Element | undefined;
  const key = child(child(measures[0], 'attributes'), 'key');
  const mode = value(key, 'mode') ?? 'major';
  const sameKeys = (Object.keys(keyFifths) as (keyof typeof keyFifths)[]).filter((id) => keyFifths[id] === Number(value(key, 'fifths')));
  const exactKey = sameKeys.find((id) => (id === 'phin_pentatonic' ? mode === 'none' : id.endsWith('_' + mode)));
  // E minor has no entry of its own: G major has the same notes.
  const musicalKey = exactKey ?? (key && (sameKeys[0] ?? 'C_major'));
  const lyrics = children(child(child(root, 'identification'), 'miscellaneous'), 'miscellaneous-field')
    .find((field) => attribute(field, 'name') === 'melodify-lyrics')?.text;
  let isTab = false;
  let unsure = !!key && !exactKey;
  let fullBars = true;

  for (const measure of measures) {
    for (const entry of measure.children) {
      if (entry.name === 'attributes') {
        divisions = Number(value(entry, 'divisions') ?? divisions);
        if (!Number.isSafeInteger(divisions) || divisions <= 0) invalid();
        isTab ||= value(child(entry, 'clef'), 'sign') === 'TAB';
        staffDetails ??= child(entry, 'staff-details');
        const time = child(entry, 'time');
        if (time && Number(value(time, 'beats')) / Number(value(time, 'beat-type')) !== 1) { unsure = true; fullBars = false; }
        const changed = child(entry, 'key');
        if (changed && value(changed, 'fifths') !== value(key, 'fifths')) unsure = true;
        const moved = child(entry, 'transpose');
        if (moved) transpose = Number(value(moved, 'chromatic') ?? 0) + 12 * Number(value(moved, 'octave-change') ?? 0);
        if (!Number.isInteger(transpose)) invalid();
      }
      if (entry.name === 'barline' && (child(entry, 'repeat') || child(entry, 'ending'))) unsure = true;
      const sound = entry.name === 'sound' ? entry : child(entry, 'sound');
      const said = children(entry, 'direction-type');
      if (said.some((type) => child(type, 'segno') || child(type, 'coda') || /\bD\.? ?[CS]\b/.test(child(type, 'words')?.text ?? ''))
        || (sound && ['dacapo', 'dalsegno', 'tocoda', 'fine'].some((jump) => attribute(sound, jump) !== undefined))) unsure = true;
      const metronome = said.map((type) => child(type, 'metronome')).find(Boolean);
      const written = Number(value(metronome, 'per-minute')) * ({ half: 2, quarter: 1, eighth: 0.5 }[value(metronome, 'beat-unit') ?? ''] ?? NaN)
        * (child(metronome, 'beat-unit-dot') ? 1.5 : 1);
      const tempo = sound && attribute(sound, 'tempo');
      if (tempo === undefined && metronome) {
        // Only the printed mark: the first one is the tempo, a later one cannot be followed.
        if (bpm === undefined && !timed.length && written > 0) { bpm = written; printed = true; }
        else if (bpm !== written) unsure = true;
      }
      if (tempo !== undefined) {
        const parsed = Number(tempo);
        if (!Number.isFinite(parsed) || parsed <= 0 || (bpm !== undefined && bpm !== parsed && !(printed && !timed.length))
            || (bpm === undefined && timed.length > 0)) invalid();
        bpm = parsed;
      }
      if (entry.name === 'harmony') {
        const root = child(entry, 'root');
        const step = value(root, 'root-step') ?? '';
        const kind = child(entry, 'kind');
        const start = at + Number(value(entry, 'offset') ?? 0) / divisions;
        if (!(step in steps) || !(start >= 0)) continue;
        const accidental = { '1': '#', '-1': 'b' }[value(root, 'root-alter') ?? ''] ?? '';
        const suffix = (kind && attribute(kind, 'text')) ?? (kind?.text.trim().startsWith('minor') ? 'm' : '');
        symbols.push({ name: (step + accidental + suffix).slice(0, 12), start, barEnd: 0 });
      }
      if (entry.name === 'backup') invalid();
      if (entry.name !== 'note' && entry.name !== 'forward') continue;
      if (child(entry, 'grace')) invalid();
      const duration = Number(value(entry, 'duration'));
      if (!Number.isFinite(duration) || duration <= 0) invalid();
      const dur = duration / divisions;
      const id = 'xml_' + timed.length;
      if (!child(entry, 'chord')) {
        onset = at;
        at += dur;
        if (held.some(({ end }) => !same(end, onset))) invalid(); // a tie that leads nowhere
      }
      const end = onset + dur;
      if (entry.name === 'forward' || child(entry, 'rest')) {
        if (held.length) invalid();
        const previous = timed.at(-1);
        if (previous?.item.type === 'rest') {
          previous.item.dur += dur;
          previous.end = end;
        } else timed.push({ item: { id, type: 'rest', dur }, start: onset, end });
        continue;
      }

      const midi = pitch(child(entry, 'pitch')) + transpose;
      if (midi < 0 || midi > 127) invalid();
      const notations = child(entry, 'notations');
      const technical = child(notations, 'technical');
      const string = Number(value(technical, 'string'));
      const fret = Number(value(technical, 'fret'));
      const ties = [...children(entry, 'tie'), ...children(notations, 'tied')];
      const starts = ties.some((tie) => attribute(tie, 'type') === 'start');
      const stops = ties.some((tie) => attribute(tie, 'type') === 'stop');
      const candidates = held.filter(({ item, end: until }) => stops && item.type === 'note' && item.midi === midi && same(until, onset));
      let note = candidates.find(({ item }) => item.type === 'note' && item.stringIdx === string - 1) ?? candidates[0];
      if (note) {
        note.item.dur += dur;
        note.end = end;
      } else {
        if (stops) invalid();
        note = { start: onset, end, item: {
          id, type: 'note', midi, dur,
          tag: children(technical, 'hammer-on').some((e) => attribute(e, 'type') === 'stop') ? 'h'
            : children(technical, 'pull-off').some((e) => attribute(e, 'type') === 'stop') ? 'p'
            : child(child(notations, 'ornaments'), 'wavy-line') ? '~' : null,
          accent: !!child(child(notations, 'articulations'), 'accent'),
          ...(child(child(notations, 'ornaments'), 'tremolo') && { tremolo: true }),
          slide: children(notations, 'slide').some((e) => attribute(e, 'type') === 'start'),
          ...(Number.isInteger(string) && string >= 1 && string <= 6 ? { stringIdx: string - 1 } : {}),
          ...(Number.isSafeInteger(fret) && fret >= 0 ? { fret } : {}),
        } };
        timed.push(note);
      }
      held = held.filter((other) => other !== note);
      if (starts) held.push(note);
    }
    for (const symbol of symbols) symbol.barEnd ||= at;
    if (measure === measures[0] && measures.length > 1 && at > 0 && at < 4 && fullBars) {
      // A pickup bar ends where the first full bar starts, so the silence goes in front of it.
      const lead = 4 - at;
      for (const entry of timed) { entry.start += lead; entry.end += lead; }
      for (const symbol of symbols) { symbol.start += lead; symbol.barEnd += lead; }
      timed.unshift({ item: { id: 'xml_pickup', type: 'rest', dur: lead }, start: 0, end: lead });
      at = 4;
    }
  }
  if (!(timed.length || symbols.length) || held.length) invalid();
  const finalSlide = children(child(child(root, 'identification'), 'miscellaneous'), 'miscellaneous-field')
    .some((field) => attribute(field, 'name') === 'melodify-final-slide' && field.text === 'true');
  const last = timed.findLast(({ item }) => item.type === 'note')?.item;
  if (finalSlide && last?.type === 'note') last.slide = true;
  if (unsure) onUnsure?.();

  // Where a chord written before item i would start: when the longest note so far ends.
  const cursors = [0];
  for (const { end } of timed) cursors.push(Math.max(cursors[cursors.length - 1], end));
  if (timed.some(({ start }, i) => start < cursors[i] - 1e-6)) {
    // Notes over each other need their real times; one after another, their lengths say it all.
    const beatMs = 60000 / (bpm ?? 108);
    for (const { item, start, end } of timed) Object.assign(item, { startMs: start * beatMs, endMs: end * beatMs });
  }
  // A chord symbol holds until the next one, the last to the end of its bar.
  const chords = symbols.sort((a, b) => a.start - b.start).filter(({ start }, i) => !(i && same(start, symbols[i - 1].start)));
  const before: CompositionItem[][] = cursors.map(() => []);
  let place = 0;
  chords.forEach(({ name, start, barEnd }, i) => {
    const index = cursors.filter((cursor) => cursor < start + 1e-6).length - 1;
    // While a note sounds there is no such place: the chord follows the one before it, and their lengths add up.
    // shortcut: a first chord in the middle of a note moves to the start of that note, give chord items a time to keep it.
    if (!i || same(cursors[index], start)) place = index;
    before[place].push({ id: 'xml_chord_' + i, type: 'chord', chord: name, dur: Math.max(0.25, (chords[i + 1]?.start ?? barEnd) - start) });
  });
  const compositionItems = before.flatMap((names, i) => [...names, ...timed.slice(i, i + 1).map(({ item }) => item)]);

  const lines = Number(value(staffDetails, 'staff-lines'));
  const named = (['khaen', 'piano', 'ranat'] as const).find((name) => name === partName?.trim().toLowerCase());
  const fretted = /guitar/i.test(partName ?? '') || (isTab && lines > 3) ? 'guitar' : 'phin';
  const strings = isTab && Number.isInteger(lines) && lines >= 3 && lines <= 6 ? lines : fretted === 'guitar' ? 6 : 3;
  const capo = Number(value(staffDetails, 'capo') ?? 0);
  if (!Number.isInteger(capo) || capo < 0 || capo > (fretted === 'guitar' ? 7 : 0)) invalid();
  const tunings = children(staffDetails, 'staff-tuning');
  const choices = fretted === 'guitar' ? ['standard', 'drop_d', 'eb', 'phin'] : ['Am', 'Gm', 'Em'];
  const tuning = choices.find((id) => {
    const { open } = resolveTuning(fretted, id);
    return tunings.length === strings && tunings.every((line) =>
      open[strings + 1 - Number(attribute(line, 'line'))] === pitch(line, 'tuning-'));
  }) ?? choices[0];
  return {
    title: value(child(root, 'work'), 'work-title') || value(root, 'movement-title'),
    composer: children(child(root, 'identification'), 'creator')
      .find((creator) => attribute(creator, 'type') === 'composer')?.text.trim() ?? '',
    ...(musicalKey && { musicalKey }),
    ...(lyrics && { lyrics }),
    bpm: bpm ?? 108,
    instrument: named ?? fretted,
    strings,
    tuning,
    ...(capo ? { capo } : {}),
    compositionItems,
  };
}
