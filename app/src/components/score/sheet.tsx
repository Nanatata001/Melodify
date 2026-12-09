/**
 * Score sheet: 4-beat bars wrapped into rows (1 per row on phones, up to 4 on wide screens).
 * Each note is one Pressable: Thai syllable with octave dots, fret number on its string line,
 * "?"/"!" flag top-right.
 * Technique marks (docs/plans/SYNC-HP-PLAN.md Q7–Q11):
 * - H/P: an arc from the previous note on the same string to the tagged note, with H or P at the
 *   apex. Sure or confirmed by the player: solid (H primary, P blue). AI guess: dashed amber "H?".
 *   Across bars/rows: half an arc out of the first note and half an arc into the second.
 *   The arcs are an SVG overlay with no touch handling; the target note's label reads them out.
 * - S slide: a straight line from the previous note on the same string to the tagged note, "S" above.
 * - > accent: small chevron above the note. Tuplet: bracket with the count under a beat of 3/5/6/7 notes.
 * - ~ vibrato (experimental, can be turned off in the account tab): light grey wave above the note.
 * Bars and notes are memoised; during playback only the notes whose "playing" flag flips
 * re-render (they subscribe to the playhead store themselves).
 */
import { createContext, memo, useContext, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Text as SvgText } from 'react-native-svg';

import { Icon } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { fretLabel, openStrings, needsCheck, noteName, oct, outOfScale, sylOf, TAG_TH, type Note } from '@/lib/music';
import { useHead, type HeadStore, type Loop } from '@/lib/player';
import { SIMULTANEOUS_MS } from '@/lib/strings';
import { useStore } from '@/state/store';
import { MIN_NOTE_W } from '@/theme/layout';
import { F, LIGHT_C, R, S, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles, type Colors } from '@/theme/use-theme';

import { barMinWidthFromBeats, barsPerRow, CLUSTER_FOLLOWER_WEIGHT, slidePath, tupletBracketPath, tupletSpans, type TupletSpan } from './sheet-layout';

export type SheetMode = 'view' | 'practice' | 'edit';

const SYL_H = 52;
const STR_H = 20;
const GUTTER_W = 22;
/** Phin has 3 strings; the section screen passes the instrument's count (guitar 6). */
const DEFAULT_STRINGS = 3;

type SheetStyles = ReturnType<typeof makeStyles>;

type SheetMetrics = {
  strings: number;
  tabOnly: boolean;
  fontScale: number;
  isCompact: boolean;
  sylH: number;
  strH: number;
  C: Colors;
  styles: SheetStyles;
};

const defaultStyles = StyleSheet.create(makeStyles(LIGHT_C));

const MetricsContext = createContext<SheetMetrics>({
  strings: DEFAULT_STRINGS,
  tabOnly: false,
  fontScale: 1,
  isCompact: true,
  sylH: SYL_H,
  strH: STR_H,
  C: LIGHT_C,
  styles: defaultStyles,
});

const topOffsetFor = (tabOnly: boolean, sylH: number, fontScale: number) =>
  tabOnly ? Math.round(24 * fontScale) : sylH;
const cellHeightFor = (strings: number, sylH: number, strH: number) =>
  sylH + strH * strings + 6;
const fretTopFor = (s: number, tabOnly: boolean, sylH: number, strH: number, fontScale: number) =>
  topOffsetFor(tabOnly, sylH, fontScale) + (s - 1) * strH + 1;

type Cell = { beat: number; notes: Note[]; covered: boolean; tremoloCovered: boolean };

/** Where a note sits inside its bar: bar index and x as a fraction of the bar's beat area. */
type Place = { bar: number; x: number };

/** One arc piece drawn in a bar. x values are fractions of the bar width. */
export type ArcPiece = {
  key: string;
  kind: 'full' | 'out' | 'in';
  x1: number;
  x2: number;
  s: number;
  tag: 'h' | 'p';
  guess: boolean;
  /** draw the H/P label on this piece */
  label: boolean;
  /** optional legato group identifier for compact label merging */
  legatoGroupId?: number;
};

/** One slide line drawn in a bar. x values are fractions of the bar width; x1 null = short lead-in. */
export type SlidePiece = {
  key: string;
  x1: number | null;
  x2: number;
  s: number;
  up: boolean;
  guess: boolean;
};

/** Note → the note played just before it (for H/P arcs and labels). */
type Legato = Map<number, Note | null>;

export type SheetProps = {
  notes: Note[];
  bars: number;
  /** strings per instrument (INSTR[instrument].strings) */
  strings?: number;
  tabOnly?: boolean;
  head: HeadStore;
  mode: SheetMode;
  selId: number | null;
  loop: Loop;
  onNotePress: (n: Note) => void;
  onAddAt: (beat: number) => void;
  onBarLoop: (bar: number) => void;
  /** y/height of each bar inside the sheet, for follow-scrolling */
  onBarLayout?: (bar: number, y: number, h: number) => void;
};

/** AI guessed the mark and the player has not confirmed it. */
const isGuess = (n: Note) => n.tagBy !== 'user' && !!n.tagUnsure;
const isVibGuess = (n: Note) => n.tagBy !== 'user' && !!n.vibUnsure;
const isTremoloGuess = (n: Note) => n.tremoloBy !== 'user' && !!n.tremoloUnsure;
/** Follower note inside a compact 2–4 note single-pluck legato cluster. */
const isClusterFollower = (n: Note) => n.legatoCluster === true && (n.tag === 'h' || n.tag === 'p');
/** Flex weight of one note column inside a beat (0.55× for legato cluster followers, 1.0× otherwise). */
const columnWeight = (column: readonly Note[]) =>
  column.length > 0 && column.every(isClusterFollower) ? CLUSTER_FOLLOWER_WEIGHT : 1;
/** Shared legato cluster group id of a column, or null if not part of a grouped cluster. */
const columnClusterGroup = (column: readonly Note[]): number | null => {
  const first = column[0];
  return first?.legatoCluster === true && first.legatoGroupId != null ? first.legatoGroupId : null;
};

type BeatLayout = {
  hold: number;
  columns: Note[][];
  weights: number[];
  innerSum: number;
  totalWeight: number;
};

function computeBeatLayout(c: Cell, tabOnly: boolean): BeatLayout {
  const hold = c.notes.length === 0 || c.notes[0].beat > c.beat + 1e-6 ? 1 : 0;
  const columns = noteColumns(c.notes, tabOnly);
  const weights = columns.map(columnWeight);
  const innerSum = hold + weights.reduce((sum, w) => sum + w, 0);
  const totalWeight = Math.max(1, innerSum);
  return { hold, columns, weights, innerSum, totalWeight };
}

function buildCells(notes: Note[], bars: number): Cell[][] {
  const out: Cell[][] = [];
  for (let b = 0; b < bars; b++) {
    const row: Cell[] = [];
    for (let k = 0; k < 4; k++) {
      const beat = b * 4 + k;
      const sustaining = notes.filter((n) => n.beat < beat - 1e-6 && n.beat + n.dur > beat + 1e-6);
      row.push({
        beat,
        notes: notes.filter((n) => n.beat >= beat - 1e-6 && n.beat < beat + 1 - 1e-6),
        covered: sustaining.length > 0,
        tremoloCovered: sustaining.some((n) => Boolean(n.tremolo)),
      });
    }
    out.push(row);
  }
  return out;
}

/** Same onset as the column's first note: within SIMULTANEOUS_MS (web tabsheet.ts), or the same beat for notes without real times. */
export function sameOnset(note: Note, first: Note): boolean {
  if (note.startMs !== undefined && first.startMs !== undefined) return note.startMs - first.startMs <= SIMULTANEOUS_MS;
  return note.beat === first.beat;
}

/** Notes plucked together share a tab column if each has its own string (stacked on their string lines). */
export function noteColumns(notes: Note[], tabOnly: boolean): Note[][] {
  const columns: Note[][] = [];
  for (const note of notes) {
    const last = columns.at(-1);
    if (tabOnly && last && note.s > 0 && sameOnset(note, last[0]) &&
      last.every((other) => other.s > 0 && other.s !== note.s)) {
      last.push(note);
    } else columns.push([note]);
  }
  return columns;
}

/** The cell layout is proportional flex per beat, so each note's centre can be computed instead of measured. */
function placeNotes(cellsByBar: Cell[][], tabOnly: boolean): Map<number, Place> {
  const at = new Map<number, Place>();
  cellsByBar.forEach((cells, bar) => {
    const layouts = cells.map((c) => computeBeatLayout(c, tabOnly));
    const total = layouts.reduce((sum, l) => sum + l.totalWeight, 0) || 1;
    let offset = 0;
    layouts.forEach((layout) => {
      const { hold, columns, weights, innerSum, totalWeight } = layout;
      const scale = innerSum > 0 ? totalWeight / innerSum : 1;
      let innerOffset = hold;
      columns.forEach((column, j) => {
        const w = weights[j];
        const center = offset + (innerOffset + w / 2) * scale;
        column.forEach((n) => at.set(n.id, { bar, x: center / total }));
        innerOffset += w;
      });
      offset += totalWeight;
    });
  });
  return at;
}

/**
 * A hammer-on / pull-off always sounds from the note played immediately before it, so the arc
 * links consecutive notes in time (notes starting together are not "before" each other).
 */
function buildLegato(notes: Note[]): Legato {
  const sorted = [...notes].sort((a, b) => a.beat - b.beat || (a.startMs ?? 0) - (b.startMs ?? 0));
  const out: Legato = new Map();
  let prevStart: Note | null = null; // last note of the previous onset group
  let groupBeat = Number.NaN;
  let group: Note | null = null;
  for (const n of sorted) {
    // NaN-safe: the first note always starts a group
    if (!(Math.abs(n.beat - groupBeat) <= 1e-6)) {
      prevStart = group;
      groupBeat = n.beat;
    }
    if (n.tag) out.set(n.id, prevStart);
    group = n;
  }
  return out;
}

function buildArcs(notes: Note[], legato: Legato, at: Map<number, Place>, bars: number, strings: number): ArcPiece[][] {
  const per: ArcPiece[][] = Array.from({ length: bars }, () => []);
  for (const n of notes) {
    if (!n.tag || n.tag === 's') continue;
    const to = at.get(n.id);
    if (!to) continue;
    const prev = legato.get(n.id) ?? null;
    const from = prev ? at.get(prev.id) : undefined;
    const base = { s: Math.max(1, Math.min(n.s, strings)), tag: n.tag, guess: isGuess(n), legatoGroupId: n.legatoGroupId };
    if (from && from.bar === to.bar) {
      per[to.bar].push({ key: `${n.id}`, kind: 'full', x1: from.x, x2: to.x, label: true, ...base });
    } else {
      if (from) per[from.bar].push({ key: `${n.id}o`, kind: 'out', x1: from.x, x2: 1, label: false, ...base });
      per[to.bar].push({ key: `${n.id}i`, kind: 'in', x1: 0, x2: to.x, label: true, ...base });
    }
  }
  return per;
}

/** Slide (tag 's'): a straight line from the previous note on the same string; lead-in when there is none in this bar. */
function buildSlides(notes: Note[], legato: Legato, at: Map<number, Place>, bars: number, strings: number): SlidePiece[][] {
  const per: SlidePiece[][] = Array.from({ length: bars }, () => []);
  for (const n of notes) {
    if (n.tag !== 's') continue;
    const to = at.get(n.id);
    if (!to) continue;
    const prev = legato.get(n.id) ?? null;
    const from = prev && prev.s === n.s ? at.get(prev.id) : undefined;
    per[to.bar].push({
      key: `${n.id}s`, x1: from && from.bar === to.bar ? from.x : null, x2: to.x,
      s: Math.max(1, Math.min(n.s, strings)), up: prev ? n.midi >= prev.midi : true, guess: isGuess(n),
    });
  }
  return per;
}

export function ScoreSheet({ notes, bars, strings = DEFAULT_STRINGS, tabOnly = false, head, mode, selId, loop, onNotePress, onAddAt, onBarLoop, onBarLayout }: SheetProps) {
  const [width, setWidth] = useState(0);
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { fontScale, isCompact } = useLayout();
  const showVib = useStore((s) => s.showVib);
  const sylH = Math.round(SYL_H * fontScale);
  const strH = Math.round(STR_H * fontScale);
  const gutter = tabOnly ? GUTTER_W : 0;

  const cellsByBar = useMemo(() => buildCells(notes, bars), [notes, bars]);
  const legato = useMemo(() => buildLegato(notes), [notes]);
  const arcsByBar = useMemo(() => buildArcs(notes, legato, placeNotes(cellsByBar, tabOnly), bars, strings), [notes, legato, cellsByBar, bars, strings, tabOnly]);

  const slidesByBar = useMemo(() => buildSlides(notes, legato, placeNotes(cellsByBar, tabOnly), bars, strings), [notes, legato, cellsByBar, bars, strings, tabOnly]);

  const beatsMinWidths = useMemo(() => cellsByBar.map((cells) => {
    const beatWeights = cells.map((c) => computeBeatLayout(c, tabOnly).totalWeight);
    return barMinWidthFromBeats(beatWeights, MIN_NOTE_W, 0);
  }), [cellsByBar, tabOnly]);

  const minBarWidths = useMemo(
    // Each bar also consumes 4px horizontal padding and a 2px left border.
    () => beatsMinWidths.map((w) => w + gutter + 6),
    [beatsMinWidths, gutter],
  );

  const innerWidth = width > 0 ? Math.max(0, width - S.sm * 2 - 2) : 0;
  const perRow = barsPerRow(innerWidth, minBarWidths);

  const metrics = useMemo<SheetMetrics>(
    () => ({ strings, tabOnly, fontScale, isCompact, sylH, strH, C, styles }),
    [strings, tabOnly, fontScale, isCompact, sylH, strH, C, styles],
  );

  return (
    <MetricsContext.Provider value={metrics}>
      <View
        style={styles.sheet}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessibilityLabel={`แผ่นโน้ต ${bars} ห้อง`}>
        {cellsByBar.map((cells, b) => {
          const inLoop = loop.on && b * 4 >= loop.a - 1e-6 && (b + 1) * 4 <= loop.b + 1e-6;
          const sel = selId != null && cells.some((c) => c.notes.some((n) => n.id === selId)) ? selId : null;
          return (
            <BarView key={b} index={b} cells={cells} arcs={arcsByBar[b]} slides={slidesByBar[b]} legato={legato} showVib={showVib} widthPct={100 / perRow}
              beatsMin={beatsMinWidths[b]} inLoop={inLoop} selId={sel} mode={mode}
              head={head} onNotePress={onNotePress} onAddAt={onAddAt} onBarLoop={onBarLoop} onBarLayout={onBarLayout} />
          );
        })}
      </View>
    </MetricsContext.Provider>
  );
}

type BarProps = {
  index: number;
  cells: Cell[];
  arcs: ArcPiece[];
  slides: SlidePiece[];
  legato: Legato;
  showVib: boolean;
  widthPct: number;
  beatsMin: number;
  inLoop: boolean;
  selId: number | null;
  mode: SheetMode;
  head: HeadStore;
  onNotePress: (n: Note) => void;
  onAddAt: (beat: number) => void;
  onBarLoop: (bar: number) => void;
  onBarLayout?: (bar: number, y: number, h: number) => void;
};

const BarView = memo(function BarView({ index, cells, arcs, slides, legato, showVib, widthPct, inLoop, selId, mode, head, onNotePress, onAddAt, onBarLoop, onBarLayout }: BarProps) {
  const [w, setW] = useState(0);
  const { strings, tabOnly, fontScale, isCompact, sylH, strH, C, styles } = useContext(MetricsContext);
  const topOff = topOffsetFor(tabOnly, sylH, fontScale);
  const tabTopOff = topOffsetFor(true, sylH, fontScale);

  const beatLayouts = useMemo(() => cells.map((c) => computeBeatLayout(c, tabOnly)), [cells, tabOnly]);
  const totalSlots = useMemo(() => beatLayouts.reduce((sum, l) => sum + l.totalWeight, 0) || 4, [beatLayouts]);
  const tuplets = useMemo(() => tupletSpans(beatLayouts.map((l) => ({
    hold: l.hold, weights: l.weights, plain: !l.columns.some((col) => col.some((n) => n.legatoCluster === true)),
  }))), [beatLayouts]);
  const slotW = w > 0 ? w / totalSlots : MIN_NOTE_W;
  const noteScale = w > 0 ? Math.min(1, Math.max(0.56, slotW / MIN_NOTE_W)) : 1;

  const beatsContent = (
    <View
      style={[styles.beats, { flex: 1 }, inLoop && { backgroundColor: C.mintSoft }]}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <View pointerEvents="none" style={[styles.lines, { height: strH * strings, top: topOff }]}>
        {Array.from({ length: strings }, (_, s) => <View key={s} style={[styles.line, { top: strH * s + strH / 2 }]} />)}
      </View>
      {cells.map((c, k) => {
        const layout = beatLayouts[k];
        return (
          <View key={c.beat} style={[styles.beat, { flex: layout.totalWeight }]}>
            {layout.hold > 0 ? (
              <HoldCell beat={c.beat} bar={index} k={k} covered={c.covered} tremoloCovered={c.tremoloCovered} edit={mode === 'edit'} noteScale={noteScale} onAddAt={onAddAt} />
            ) : null}
            {layout.columns.map((column, j) => {
              const colWeight = layout.weights[j];
              const gid = columnClusterGroup(column);
              const prevCol = j > 0
                ? layout.columns[j - 1]
                : (layout.hold === 0 && k > 0 ? beatLayouts[k - 1].columns.at(-1) : undefined);
              const nextCol = j < layout.columns.length - 1
                ? layout.columns[j + 1]
                : (k < beatLayouts.length - 1 && beatLayouts[k + 1].hold === 0 ? beatLayouts[k + 1].columns[0] : undefined);
              const joinedLeft = gid != null && prevCol != null && columnClusterGroup(prevCol) === gid;
              const joinedRight = gid != null && nextCol != null && columnClusterGroup(nextCol) === gid;
              const inCluster = gid != null || column.some((n) => n.legatoCluster === true);
              const clusterFollower = colWeight < 1;
              return (
                <View key={column[0].id} style={{ flex: colWeight, minWidth: 0 }}>
                  {column.map((n) => (
                    <NoteCell key={n.id} note={n} stacked={column.length > 1}
                      from={legato.get(n.id) ?? null} showVib={showVib} bar={index} k={k}
                      selected={n.id === selId} noteScale={noteScale} head={head} onPress={onNotePress}
                      inCluster={inCluster} clusterFollower={clusterFollower} joinedLeft={joinedLeft} joinedRight={joinedRight} />
                  ))}
                </View>
              );
            })}
          </View>
        );
      })}
      {w > 0 && (arcs.length || slides.length || tuplets.length) ? <ArcLayer arcs={arcs} slides={slides} tuplets={tuplets} width={w} /> : null}
    </View>
  );

  return (
    <View
      nativeID={`score-bar-${index}`}
      style={[styles.bar, { width: `${widthPct}%` }]}
      onLayout={onBarLayout ? (e) => onBarLayout(index, e.nativeEvent.layout.y, e.nativeEvent.layout.height) : undefined}>
      <View style={[styles.barHead, { minHeight: Math.round(26 * fontScale) }]}>
        <T v="num" style={styles.barNo}>{index + 1}</T>
        {mode === 'practice' ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`วนห้อง ${index + 1}`} accessibilityState={{ selected: inLoop }}
            onPress={() => onBarLoop(index)} hitSlop={8}
            style={({ pressed }) => [styles.barLoop, isCompact && styles.barLoopCompact, inLoop && { backgroundColor: C.mintSoft }, pressed && { opacity: 0.6 }]}>
            <Icon name="repeat" size={16} color={inLoop ? C.mintInk : C.muted} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {tabOnly ? <View style={{ width: GUTTER_W, paddingTop: tabTopOff }}>
          {Array.from({ length: strings }, (_, sIdx) => {
            const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
            const name = names[((openStrings(false)[sIdx + 1] % 12) + 12) % 12];
            return <T key={sIdx} style={{ height: strH, fontSize: 12, color: C.muted }}>{sIdx === 0 ? name.toLowerCase() : name}</T>;
          })}
        </View> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          {beatsContent}
        </View>
      </View>
    </View>
  );
});

const RISE = 18;
const TIGHT_ARC_PX = 18;

type PreparedArc = {
  arc: ArcPiece;
  y: number;
  color: string;
  dash?: string;
  d: string;
  cx: number;
  rise: number;
  tight: boolean;
  text: string;
};

function ArcLayer({ arcs, slides, tuplets, width }: { arcs: ArcPiece[]; slides: SlidePiece[]; tuplets: TupletSpan[]; width: number }) {
  const { strings, tabOnly, fontScale, sylH, strH, C } = useContext(MetricsContext);
  const topOff = topOffsetFor(tabOnly, sylH, fontScale);

  const prepared: PreparedArc[] = arcs.map((a) => {
    const y = fretTopFor(a.s, tabOnly, sylH, strH, fontScale);
    const color = a.guess ? C.amberInk : a.tag === 'h' ? C.primary : C.blue;
    const dash = a.guess ? '4 3' : undefined;
    const text = `${a.tag.toUpperCase()}${a.guess ? '?' : ''}`;
    if (a.kind === 'full') {
      const rawX1 = a.x1 * width;
      const rawX2 = a.x2 * width;
      const rawDx = Math.abs(rawX2 - rawX1);
      const tight = rawDx < TIGHT_ARC_PX;
      const inset = tight ? Math.min(3, rawDx * 0.18) : 7;
      const x1 = rawX1 + inset;
      const x2 = Math.max(x1 + 4, rawX2 - inset);
      const mx = (x1 + x2) / 2;
      const rise = tight ? Math.max(10, Math.min(RISE, rawDx * 0.75 + 4)) : RISE;
      return {
        arc: a, y, color, dash, rise, tight, text, cx: mx,
        d: `M ${x1} ${y} Q ${mx} ${y - rise} ${x2} ${y}`,
      };
    }
    if (a.kind === 'out') {
      // first half of the arc: up and out to the right edge of the bar
      const x1 = a.x1 * width + 7;
      const x2 = width + 1;
      return {
        arc: a, y, color, dash, rise: RISE, tight: false, text, cx: (x1 + x2) / 2,
        d: `M ${x1} ${y} Q ${x1 + (x2 - x1) * 0.6} ${y - RISE} ${x2} ${y - RISE / 2}`,
      };
    }
    // second half: in from the left edge, down onto the note
    const x1 = -1;
    const x2 = Math.max(6, a.x2 * width - 7);
    return {
      arc: a, y, color, dash, rise: RISE, tight: false, text, cx: Math.max(8, (x2 - 1) / 2),
      d: `M ${x1} ${y - RISE / 2} Q ${x1 + (x2 - x1) * 0.4} ${y - RISE} ${x2} ${y}`,
    };
  });

  // Merge adjacent labels inside tight legato chains so consecutive H/P labels never collide.
  const labeled = prepared.filter((p) => p.arc.label).sort((a, b) => a.arc.s - b.arc.s || a.cx - b.cx);
  const labelGroups: PreparedArc[][] = [];
  for (const item of labeled) {
    const group = labelGroups.at(-1);
    const prev = group?.at(-1);
    const sameString = prev && prev.arc.s === item.arc.s;
    const dx = prev ? item.cx - prev.cx : Number.POSITIVE_INFINITY;
    const sameLegato = prev != null && item.arc.legatoGroupId != null && item.arc.legatoGroupId === prev.arc.legatoGroupId;
    const shouldMerge = sameString && (
      (sameLegato && (prev.tight || item.tight || dx < 22))
      || ((prev.tight || item.tight) && dx < 22)
      || dx < 16
    );
    if (shouldMerge && group) group.push(item);
    else labelGroups.push([item]);
  }

  const lastLabelByString = new Map<number, { x: number; y: number }>();
  const renderedLabels = labelGroups.map((group) => {
    const first = group[0];
    const last = group[group.length - 1];
    const rawX = group.length === 1 ? first.cx : (first.cx + last.cx) / 2;
    const x = Math.max(8, Math.min(Math.max(8, width - 8), rawX));
    const maxRise = Math.max(...group.map((g) => g.rise));
    let labelY = first.y - maxRise / 2 - (group.length > 1 ? 5 : 4);
    const prevPos = lastLabelByString.get(first.arc.s);
    if (prevPos && Math.abs(x - prevPos.x) < 18 && Math.abs(labelY - prevPos.y) < 10) {
      labelY -= 9;
    }
    labelY = Math.max(10, labelY);
    lastLabelByString.set(first.arc.s, { x, y: labelY });
    const text = group.length === 1 ? first.text : group.map((g) => g.text).join('·');
    const fontSize = group.length > 1 || first.tight ? 10 : 12;
    const color = group.length === 1
      ? first.color
      : group.every((g) => g.arc.guess)
        ? C.amberInk
        : group.every((g) => g.arc.tag === 'p' && !g.arc.guess)
          ? C.blue
          : C.primary;
    return { key: `${first.arc.key}t`, x, y: labelY, text, fontSize, color };
  });

  const svgH = cellHeightFor(strings, sylH, strH) - sylH + topOff;
  const slideLines = slides.map((sl) => {
    const cy = fretTopFor(sl.s, tabOnly, sylH, strH, fontScale) + strH / 2 - 1;
    const x2 = sl.x2 * width;
    return {
      key: sl.key, color: sl.guess ? C.amberInk : C.ink, dash: sl.guess ? '4 3' : undefined,
      d: slidePath(sl.x1 === null ? null : sl.x1 * width, x2, cy, sl.up),
      lx: x2 - 12, ly: Math.max(10, cy - strH / 2 - 2), text: sl.guess ? 'S?' : 'S',
    };
  });

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} aria-hidden importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={svgH} pointerEvents="none">
        {slideLines.map((sl) => (
          <Path key={sl.key} d={sl.d} stroke={sl.color} strokeWidth={2} strokeDasharray={sl.dash} fill="none" strokeLinecap="round" />
        ))}
        {slideLines.map((sl) => (
          <SvgText key={`${sl.key}t`} x={sl.lx} y={sl.ly} fill={sl.color} fontSize={10} fontWeight="700" textAnchor="middle">{sl.text}</SvgText>
        ))}
        {tuplets.map((t) => {
          const d = tupletBracketPath(t.x1 * width + 2, t.x2 * width - 2, svgH - 5);
          return d ? (
            <Path key={`tb${t.beat}`} d={d} stroke={C.muted} strokeWidth={1.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          ) : null;
        })}
        {tuplets.map((t) => (
          <SvgText key={`tn${t.beat}`} x={((t.x1 + t.x2) / 2) * width} y={svgH - 2} fill={C.muted} fontSize={9} fontWeight="700" textAnchor="middle">{t.count}</SvgText>
        ))}
        {prepared.map((p) => (
          <Path key={p.arc.key} d={p.d} stroke={p.color} strokeWidth={2} strokeDasharray={p.dash} fill="none" strokeLinecap="round" />
        ))}
        {renderedLabels.map((lbl) => (
          <SvgText key={lbl.key} x={lbl.x} y={lbl.y} fill={lbl.color} fontSize={lbl.fontSize} fontWeight="700" textAnchor="middle">
            {lbl.text}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}

function HoldCell({ beat, bar, k, covered, tremoloCovered, edit, noteScale, onAddAt }: { beat: number; bar: number; k: number; covered: boolean; tremoloCovered: boolean; edit: boolean; noteScale: number; onAddAt: (b: number) => void }) {
  const { strings, tabOnly, fontScale, sylH, strH, C, styles } = useContext(MetricsContext);
  const topOff = topOffsetFor(tabOnly, sylH, fontScale);
  const tabTopOff = topOffsetFor(true, sylH, fontScale);
  const cellMin = { minHeight: Math.max(TOUCH, cellHeightFor(strings, sylH, strH) - sylH + topOff) };
  const sylSize = Math.max(11, Math.round(20 * noteScale));
  if (!edit) {
    return (
      <View style={[styles.cell, cellMin]} aria-hidden>
        {!tabOnly ? (
          <View style={[styles.sylBox, { height: sylH }]}>
            <T style={[styles.syl, { fontSize: sylSize, lineHeight: Math.round(sylSize * 1.25), color: tremoloCovered ? C.muted : C.lineInput }]}>
              {tremoloCovered ? '≈' : covered ? '–' : '·'}
            </T>
          </View>
        ) : tremoloCovered ? (
          <View style={[styles.sylBox, { height: tabTopOff }]}>
            <T style={[styles.syl, { fontSize: Math.max(11, Math.round(14 * noteScale)), lineHeight: Math.round(tabTopOff * 0.9), color: C.muted }]}>≈</T>
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`เพิ่มโน้ตที่ห้อง ${bar + 1} จังหวะ ${k + 1}`} onPress={() => onAddAt(beat)}
      style={({ pressed }) => [styles.cell, cellMin, pressed && { backgroundColor: C.surface2 }]}>
      <View style={[styles.sylBox, { height: sylH }, tabOnly && { height: strH, marginTop: topOffsetFor(true, sylH, fontScale) + strH * 2 }]}>
        <View style={styles.addDot}><Icon name="plus" size={16} color={C.primaryInk} /></View>
      </View>
    </Pressable>
  );
}

/** Light grey wave above a note with vibrato; dashed when the AI only guessed. */
function VibWave({ guess, top }: { guess: boolean; top?: number }) {
  const { C, styles } = useContext(MetricsContext);
  return (
    <View pointerEvents="none" style={[styles.vib, top !== undefined && { top }]} aria-hidden>
      <Svg width={22} height={8}>
        <Path d="M1 4 Q 3.5 0 6 4 T 11 4 T 16 4 T 21 4" stroke={C.lineStrong} strokeWidth={1.8} fill="none"
          strokeDasharray={guess ? '3 2' : undefined} strokeLinecap="round" />
      </Svg>
    </View>
  );
}

/** Three diagonal slashes (///) marking rapid tremolo picking ("กรอปิ๊ก"). */
function TremoloMark({ unsure, playing, scale, top }: { unsure?: boolean; playing: boolean; scale: number; top?: number }) {
  const { C, styles } = useContext(MetricsContext);
  const stroke = playing ? C.playInk : unsure ? C.amberInk : C.ink;
  const w = Math.max(12, Math.round(18 * scale));
  const h = Math.max(7, Math.round(9 * scale));
  return (
    <View pointerEvents="none" style={[styles.tremolo, top !== undefined && { top }]} aria-hidden>
      <Svg width={w} height={h} viewBox="0 0 18 9">
        <Path
          d="M2.2 7.8 L5.4 1.2 M7.4 7.8 L10.6 1.2 M12.6 7.8 L15.8 1.2"
          stroke={stroke}
          strokeWidth={1.7}
          fill="none"
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

/** Small ">" accent above the note, kept to the left so it never sits on the vibrato/tremolo mark. */
function AccentMark({ playing, scale, top, left }: { playing: boolean; scale: number; top?: number; left?: number }) {
  const { C, styles } = useContext(MetricsContext);
  const w = Math.max(7, Math.round(10 * scale));
  return (
    <View pointerEvents="none" style={[styles.accent, top !== undefined && { top }, left !== undefined && { left }]} aria-hidden>
      <Svg width={w} height={w} viewBox="0 0 10 10">
        <Path d="M2 1.5 L8 5 L2 8.5" stroke={playing ? C.playInk : C.ink} strokeWidth={1.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}

type NoteCellProps = {
  note: Note;
  stacked?: boolean;
  from: Note | null;
  showVib: boolean;
  bar: number;
  k: number;
  selected: boolean;
  noteScale: number;
  head: HeadStore;
  onPress: (n: Note) => void;
  inCluster?: boolean;
  clusterFollower?: boolean;
  joinedLeft?: boolean;
  joinedRight?: boolean;
};

/** Screen-reader text for the marks: "ตีขึ้นจาก ล", "ดึงลงจาก ด", "สั่นสาย", "กรอปิ๊ก" (+ "AI เดา"). */
function marksLabel(n: Note, from: Note | null, showVib: boolean, tabOnly: boolean): string {
  const out: string[] = [];
  if (n.tag) out.push(`${TAG_TH[n.tag]}${from ? `จาก ${tabOnly ? `สาย ${from.s} ช่อง ${fretLabel(from.midi, from.s)}` : sylOf(from.midi)}` : ''}${isGuess(n) ? ' AI เดา' : ''}`);
  if (n.vib && showVib) out.push(`สั่นสาย${isVibGuess(n) ? ' AI เดา' : ''}`);
  if (n.tremolo) out.push(`กรอปิ๊ก${isTremoloGuess(n) ? ' AI เดา' : ''}`);
  if (n.accent) out.push('เน้น');
  return out.join(' ');
}

const NoteCell = memo(function NoteCell({ note: n, stacked, from, showVib, bar, k, selected, noteScale, head, onPress, inCluster, clusterFollower, joinedLeft, joinedRight }: NoteCellProps) {
  const { strings, tabOnly, fontScale, sylH, strH, C, styles } = useContext(MetricsContext);
  const topOff = topOffsetFor(tabOnly, sylH, fontScale);
  const tabTopOff = topOffsetFor(true, sylH, fontScale);
  const cellMin = { minHeight: Math.max(TOUCH, cellHeightFor(strings, sylH, strH) - sylH + topOff) };
  const playing = useHead(head, (s) => s.noteId === n.id);
  const o = oct(n.midi);
  const fret = fretLabel(n.midi, n.s);
  const check = needsCheck(n);
  const out = outOfScale(n);
  const half = n.beat % 1 > 1e-6 ? ' ครึ่งหลัง' : '';
  const label = [
    tabOnly ? (fret === '–' ? 'ไม่มีตำแหน่งที่เล่นได้' : `สาย ${n.s} ช่อง ${fret}`) : fret === '–' ? `${noteName(n)} เล่นบนสายนี้ไม่ได้` : `${noteName(n)} สาย ${n.s} ช่อง ${fret}`,
    marksLabel(n, from, showVib, tabOnly),
    check ? 'ควรตรวจ' : '',
    tabOnly && n.guitarTechnique ? (n.guitarTechnique === 'slide' ? 'สไลด์' : 'ดันสาย') : '',
  ].filter(Boolean).join(' ') + `, ห้อง ${bar + 1} จังหวะ ${k + 1}${half}`;
  const bg = playing ? C.playBg : selected ? C.primarySoft : check ? C.amberSoft : 'transparent';
  const fretBg = playing ? C.playFretBg : bg === 'transparent' ? C.surface : bg;
  const fretInk = playing ? C.playFretInk : C.ink;
  const ink = playing ? C.playInk : C.ink;
  const technique = tabOnly ? n.guitarTechnique : undefined;
  const fretText = `${fret}${technique === 'slide' ? '/' : technique === 'bend' ? 'b' : ''}`;
  const dots = Math.min(2, Math.abs(o));
  const cellScale = clusterFollower ? Math.max(0.56, noteScale * 0.84) : noteScale;
  const sylSize = Math.max(12, Math.round(20 * cellScale));
  const fretSize = Math.max(10, Math.round(13 * cellScale));
  const flagBox = Math.max(12, Math.round(18 * cellScale));
  const flagSize = Math.max(9, Math.round(12 * cellScale));
  const dotSize = Math.max(3, Math.round(4 * cellScale));
  const tightFret = cellScale < 0.8 || Boolean(inCluster);
  const clampedS = Math.max(1, Math.min(n.s, strings));
  const hasVib = Boolean(n.vib && showVib);
  const tremUnsure = isTremoloGuess(n);
  const tremTop = tabOnly
    ? Math.max(2, tabTopOff + (clampedS - 1) * strH - (hasVib ? 17 : 10))
    : hasVib
      ? Math.max(10, sylH - 8)
      : 1;

  if (stacked) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => onPress(n)}
        hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
        style={[styles.fret, { height: strH, alignSelf: 'center', top: fretTopFor(n.s, true, sylH, strH, fontScale) - 1, backgroundColor: fretBg }, tightFret && { paddingHorizontal: 1 }, playing && styles.cellPlaying, selected && styles.cellSel]}>
        <T style={[styles.fretTxt, { fontSize: fretSize, lineHeight: Math.round(fretSize * 1.2), color: fretInk }, playing && styles.fretTxtPlaying]}>{fretText}{n.unsure ? '?' : ''}</T>
        {hasVib ? <VibWave guess={isVibGuess(n)} top={-8} /> : null}
        {n.tremolo ? <TremoloMark unsure={tremUnsure} playing={playing} scale={cellScale} top={hasVib ? -17 : -10} /> : null}
        {n.accent ? <AccentMark playing={playing} scale={cellScale} top={-9} left={0} /> : null}
      </Pressable>
    );
  }

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => onPress(n)}
      style={[
        styles.cell,
        cellMin,
        { backgroundColor: bg },
        joinedLeft && styles.clusterJoinLeft,
        joinedRight && styles.clusterJoinRight,
        playing && styles.cellPlaying,
        selected && styles.cellSel,
      ]}>
      {hasVib ? <VibWave guess={isVibGuess(n)} top={tabOnly ? tabTopOff + (clampedS - 1) * strH - 9 : undefined} /> : null}
      {n.tremolo ? <TremoloMark unsure={tremUnsure} playing={playing} scale={cellScale} top={tremTop} /> : null}
      {n.accent ? <AccentMark playing={playing} scale={cellScale} top={tabOnly ? Math.max(2, tabTopOff + (clampedS - 1) * strH - 10) : 1} /> : null}
      {n.unsure ? (
        <View style={[styles.flag, { width: flagBox, height: flagBox, borderRadius: flagBox / 2, backgroundColor: C.amberSoft }]}><T style={[styles.flagTxt, { fontSize: flagSize, lineHeight: flagSize + 1, color: C.amberInk }]}>?</T></View>
      ) : out ? (
        <View style={[styles.flag, { width: flagBox, height: flagBox, borderRadius: flagBox / 2, backgroundColor: C.roseSoft }]}><T style={[styles.flagTxt, { fontSize: flagSize, lineHeight: flagSize + 1, color: C.roseInk }]}>!</T></View>
      ) : null}
      {!tabOnly ? <View style={[styles.sylBox, { height: sylH }]}>
        <View style={styles.dots}>{o > 0 ? Array.from({ length: dots }, (_, i) => <View key={i} style={[styles.dot, { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: ink }]} />) : null}</View>
        <T style={[styles.syl, { fontSize: sylSize, lineHeight: Math.round(sylSize * 1.3), color: ink }, playing && styles.sylPlaying]} numberOfLines={1}>{sylOf(n.midi)}</T>
        <View style={styles.dots}>{o < 0 ? Array.from({ length: dots }, (_, i) => <View key={i} style={[styles.dot, { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: ink }]} />) : null}</View>
      </View> : <View style={{ height: tabTopOff }} />}
      <View style={[styles.strings, { height: strH * strings }]}>
        <View style={[styles.fret, { height: strH, top: (clampedS - 1) * strH, backgroundColor: fretBg }, tightFret && { paddingHorizontal: 1 }]}>
          <T style={[styles.fretTxt, { fontSize: fretSize, lineHeight: Math.round(fretSize * 1.2), color: fretInk }, playing && styles.fretTxtPlaying]} numberOfLines={1}>{fretText}</T>
        </View>
      </View>
      {inCluster && (joinedLeft || joinedRight) ? (
        <View pointerEvents="none" style={[styles.clusterBar, { left: joinedLeft ? 0 : 4, right: joinedRight ? 0 : 4 }]} aria-hidden />
      ) : null}
    </Pressable>
  );
});

function makeStyles(C: Colors) {
  return {
    sheet: {
      flexDirection: 'row' as const, flexWrap: 'wrap' as const, rowGap: S.md, paddingVertical: S.md, paddingHorizontal: S.sm,
      backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line,
    },
    bar: { paddingHorizontal: 2, borderLeftWidth: 2, borderLeftColor: C.lineStrong },
    barHead: { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 26, gap: S.xs, paddingHorizontal: S.xs },
    barNo: { fontSize: 12, color: C.muted },
    scrollHint: { fontSize: 12, color: C.muted },
    barLoop: { marginLeft: 'auto' as const, minWidth: 32, height: 26, borderRadius: 8, alignItems: 'center' as const, justifyContent: 'center' as const },
    barLoopCompact: { minWidth: TOUCH, minHeight: TOUCH },
    beats: { flexDirection: 'row' as const, borderRadius: R.sm },
    lines: { position: 'absolute' as const, left: 0, right: 0, top: SYL_H },
    line: { position: 'absolute' as const, left: 0, right: 0, height: 1, backgroundColor: C.lineStrong },
    beat: { flex: 1, flexDirection: 'row' as const, minWidth: 0 },
    cell: { flex: 1, minWidth: 0, borderRadius: R.sm, alignItems: 'center' as const, paddingBottom: 6 },
    cellPlaying: { borderWidth: 2, borderColor: C.playBorder },
    cellSel: { borderWidth: 2, borderColor: C.primary },
    clusterJoinLeft: { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 },
    clusterJoinRight: { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
    clusterBar: { position: 'absolute' as const, bottom: 1, height: 2, borderRadius: 1, backgroundColor: C.lineStrong, opacity: 0.7 },
    sylBox: { height: SYL_H, alignItems: 'center' as const, justifyContent: 'center' as const },
    syl: { fontFamily: F.semibold, fontSize: 22, lineHeight: 30 },
    sylPlaying: { fontFamily: F.bold, transform: [{ scale: 1.12 }] },
    dots: { height: 6, flexDirection: 'row' as const, gap: 2, alignItems: 'center' as const },
    dot: { width: 5, height: 5, borderRadius: 3 },
    addDot: { width: 28, height: 28, borderRadius: R.pill, borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: C.lineStrong, alignItems: 'center' as const, justifyContent: 'center' as const },
    strings: { alignSelf: 'stretch' as const, alignItems: 'center' as const },
    fret: { position: 'absolute' as const, height: STR_H, paddingHorizontal: 3, borderRadius: 5, justifyContent: 'center' as const },
    fretTxt: { fontFamily: F.num, fontSize: 13, lineHeight: 16, color: C.ink },
    fretTxtPlaying: { fontFamily: F.numBold },
    vib: { position: 'absolute' as const, top: 1, alignSelf: 'center' as const, zIndex: 1 },
    tremolo: { position: 'absolute' as const, top: 1, alignSelf: 'center' as const, zIndex: 1 },
    accent: { position: 'absolute' as const, top: 1, left: 2, zIndex: 1 },
    flag: { position: 'absolute' as const, top: 2, right: 0, zIndex: 1, width: 18, height: 18, borderRadius: 5, alignItems: 'center' as const, justifyContent: 'center' as const },
    flagTxt: { fontFamily: F.numBold, fontSize: 12, lineHeight: 15 },
  };
}
