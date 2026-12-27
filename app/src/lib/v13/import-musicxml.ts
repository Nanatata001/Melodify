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

// shortcut: plain score-partwise XML with one monophonic part, use a cross-platform XML library for broader import.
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

export function importMusicXml(xml: string): Partial<StudioProject> {
  const root = readXml(xml);
  const parts = children(root, 'part');
  if (parts.length !== 1) invalid();
  const measures = children(parts[0], 'measure');
  const partName = value(child(child(root, 'part-list'), 'score-part'), 'part-name');
  const compositionItems: CompositionItem[] = [];
  let divisions = 1;
  let bpm: number | undefined;
  let staffDetails: Element | undefined;
  const key = child(child(measures[0], 'attributes'), 'key');
  const mode = value(key, 'mode') ?? 'major';
  const musicalKey = (Object.keys(keyFifths) as (keyof typeof keyFifths)[]).find((id) =>
    keyFifths[id] === Number(value(key, 'fifths')) &&
    (id === 'phin_pentatonic' ? mode === 'none' : id.endsWith('_' + mode)));
  const lyrics = children(child(child(root, 'identification'), 'miscellaneous'), 'miscellaneous-field')
    .find((field) => attribute(field, 'name') === 'melodify-lyrics')?.text;
  let isTab = false;
  let tied = false;

  for (const measure of measures) {
    for (const entry of measure.children) {
      if (entry.name === 'attributes') {
        divisions = Number(value(entry, 'divisions') ?? divisions);
        if (!Number.isSafeInteger(divisions) || divisions <= 0) invalid();
        isTab ||= value(child(entry, 'clef'), 'sign') === 'TAB';
        staffDetails ??= child(entry, 'staff-details');
      }
      const sound = entry.name === 'sound' ? entry : child(entry, 'sound');
      const tempo = sound && attribute(sound, 'tempo');
      if (tempo !== undefined) {
        const parsed = Number(tempo);
        if (!Number.isFinite(parsed) || parsed <= 0 || (bpm !== undefined && bpm !== parsed)
            || (bpm === undefined && compositionItems.length > 0)) invalid();
        bpm = parsed;
      }
      if (entry.name === 'backup') invalid();
      if (entry.name !== 'note' && entry.name !== 'forward') continue;
      if (child(entry, 'chord') || child(entry, 'grace')) invalid();
      const duration = Number(value(entry, 'duration'));
      if (!Number.isFinite(duration) || duration <= 0) invalid();
      const dur = duration / divisions;
      const id = 'xml_' + compositionItems.length;
      const previous = compositionItems.at(-1);
      if (entry.name === 'forward' || child(entry, 'rest')) {
        if (tied) invalid();
        if (previous?.type === 'rest') previous.dur += dur;
        else compositionItems.push({ id, type: 'rest', dur });
        continue;
      }

      const midi = pitch(child(entry, 'pitch'));
      const notations = child(entry, 'notations');
      const technical = child(notations, 'technical');
      const string = Number(value(technical, 'string'));
      const fret = Number(value(technical, 'fret'));
      const ties = [...children(entry, 'tie'), ...children(notations, 'tied')];
      const starts = ties.some((tie) => attribute(tie, 'type') === 'start');
      const stops = ties.some((tie) => attribute(tie, 'type') === 'stop');
      if (tied || stops) {
        if (!tied || !stops || previous?.type !== 'note' || previous.midi !== midi) invalid();
        previous.dur += dur;
      } else {
        compositionItems.push({
          id, type: 'note', midi, dur,
          tag: children(technical, 'hammer-on').some((e) => attribute(e, 'type') === 'stop') ? 'h'
            : children(technical, 'pull-off').some((e) => attribute(e, 'type') === 'stop') ? 'p'
            : child(child(notations, 'ornaments'), 'wavy-line') ? '~' : null,
          accent: !!child(child(notations, 'articulations'), 'accent'),
          slide: children(notations, 'slide').some((e) => attribute(e, 'type') === 'start'),
          ...(Number.isInteger(string) && string >= 1 && string <= 6 ? { stringIdx: string - 1 } : {}),
          ...(Number.isSafeInteger(fret) && fret >= 0 ? { fret } : {}),
        });
      }
      tied = starts;
    }
  }
  if (!compositionItems.length || tied) invalid();

  const lines = Number(value(staffDetails, 'staff-lines'));
  const instrument = /guitar/i.test(partName ?? '') || (isTab && lines > 3) ? 'guitar' : 'phin';
  const strings = isTab && Number.isInteger(lines) && lines >= 3 && lines <= 6 ? lines : instrument === 'guitar' ? 6 : 3;
  const capo = Number(value(staffDetails, 'capo') ?? 0);
  if (!Number.isInteger(capo) || capo < 0 || capo > (instrument === 'guitar' ? 7 : 0)) invalid();
  const tunings = children(staffDetails, 'staff-tuning');
  const choices = instrument === 'guitar' ? ['standard', 'drop_d', 'eb', 'phin'] : ['Am', 'Gm', 'Em'];
  const tuning = choices.find((id) => {
    const { open } = resolveTuning(instrument, id);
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
    instrument,
    strings,
    tuning,
    ...(capo ? { capo } : {}),
    compositionItems,
  };
}
