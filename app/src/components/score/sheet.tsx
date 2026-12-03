/**
 * Score sheet: 4-beat bars wrapped into rows (1 per row on phones, up to 4 on wide screens).
 * Each note is one Pressable: Thai syllable with octave dots, fret number on its string line,
 * "?"/"!" flag top-right.
 * Technique marks (docs/plans/SYNC-HP-PLAN.md Q7–Q11):
 * - H/P: an arc from the previous note on the same string to the tagged note, with H or P at the
 *   apex. Sure or confirmed by the player: solid (H primary, P blue). AI guess: dashed amber "H?".
 *   Across bars/rows: half an arc out of the first note and half an arc into the second.
 *   The arcs are an SVG overlay with no touch handling; the target note's label reads them out.
 * - ~ vibrato (experimental, can be turned off in the account tab): light grey wave above the note.
 * Bars and notes are memoised; during playback only the notes whose "playing" flag flips
 * re-render (they subscribe to the playhead store themselves).
 */
import { createContext, memo, useContext, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Text as SvgText } from 'react-native-svg';

import { Icon } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import { fretLabel, openStrings, needsCheck, noteName, oct, outOfScale, sylOf, TAG_TH, type Note } from '@/lib/music';
import { useHead, type HeadStore, type Loop } from '@/lib/player';
import { SIMULTANEOUS_MS } from '@/lib/strings';
import { useStore } from '@/state/store';
import { C, F, R, S, TOUCH } from '@/theme/tokens';

export type SheetMode = 'view' | 'practice' | 'edit';

const SYL_H = 52;
const STR_H = 20;
/** Phin has 3 strings; the section screen passes the instrument's count (guitar 6). */
const DEFAULT_STRINGS = 3;
const cellHeight = (strings: number) => SYL_H + STR_H * strings + 6;
/** String count for the cells below; provided by ScoreSheet so cells need no prop threading. */
const StringsContext = createContext(DEFAULT_STRINGS);
const TabOnlyContext = createContext(false);
const topOffset = (tabOnly: boolean) => tabOnly ? 24 : SYL_H;

type Cell = { beat: number; notes: Note[]; covered: boolean };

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

function buildCells(notes: Note[], bars: number): Cell[][] {
  const out: Cell[][] = [];
  for (let b = 0; b < bars; b++) {
    const row: Cell[] = [];
    for (let k = 0; k < 4; k++) {
      const beat = b * 4 + k;
      row.push({
        beat,
        notes: notes.filter((n) => n.beat >= beat - 1e-6 && n.beat < beat + 1 - 1e-6),
        covered: notes.some((n) => n.beat < beat - 1e-6 && n.beat + n.dur > beat + 1e-6),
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

/** The cell layout is plain flex, so each note's centre can be computed instead of measured. */
function placeNotes(cellsByBar: Cell[][], tabOnly: boolean): Map<number, Place> {
  const at = new Map<number, Place>();
  cellsByBar.forEach((cells, bar) => {
    cells.forEach((c, k) => {
      const hold = c.notes.length === 0 || c.notes[0].beat > c.beat + 1e-6 ? 1 : 0;
      const columns = noteColumns(c.notes, tabOnly);
      const count = columns.length + hold;
      columns.forEach((column, j) => column.forEach((n) => at.set(n.id, { bar, x: (k + (j + hold + 0.5) / count) / 4 })));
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
    if (!n.tag) continue;
    const to = at.get(n.id);
    if (!to) continue;
    const prev = legato.get(n.id) ?? null;
    const from = prev ? at.get(prev.id) : undefined;
    const base = { s: Math.max(1, Math.min(n.s, strings)), tag: n.tag, guess: isGuess(n) };
    if (from && from.bar === to.bar) {
      per[to.bar].push({ key: `${n.id}`, kind: 'full', x1: from.x, x2: to.x, label: true, ...base });
    } else {
      if (from) per[from.bar].push({ key: `${n.id}o`, kind: 'out', x1: from.x, x2: 1, label: false, ...base });
      per[to.bar].push({ key: `${n.id}i`, kind: 'in', x1: 0, x2: to.x, label: true, ...base });
    }
  }
  return per;
}

export function ScoreSheet({ notes, bars, strings = DEFAULT_STRINGS, tabOnly = false, head, mode, selId, loop, onNotePress, onAddAt, onBarLoop, onBarLayout }: SheetProps) {
  const [width, setWidth] = useState(0);
  const showVib = useStore((s) => s.showVib);
  // A bar needs ~320px so a half-beat note stays ~40px wide (thumb-sized): 1 bar per row on phones.
  const perRow = Math.max(1, Math.min(4, Math.floor(width / 320)));

  const cellsByBar = useMemo(() => buildCells(notes, bars), [notes, bars]);
  const legato = useMemo(() => buildLegato(notes), [notes]);
  const arcsByBar = useMemo(() => buildArcs(notes, legato, placeNotes(cellsByBar, tabOnly), bars, strings), [notes, legato, cellsByBar, bars, strings, tabOnly]);

  return (
    <StringsContext.Provider value={strings}><TabOnlyContext.Provider value={tabOnly}>
      <View
        style={styles.sheet}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessibilityLabel={`แผ่นโน้ต ${bars} ห้อง`}>
        {cellsByBar.map((cells, b) => {
          const inLoop = loop.on && b * 4 >= loop.a - 1e-6 && (b + 1) * 4 <= loop.b + 1e-6;
          const sel = selId != null && cells.some((c) => c.notes.some((n) => n.id === selId)) ? selId : null;
          return (
            <BarView key={b} index={b} cells={cells} arcs={arcsByBar[b]} legato={legato} showVib={showVib} widthPct={100 / perRow}
              inLoop={inLoop} selId={sel} mode={mode}
              head={head} onNotePress={onNotePress} onAddAt={onAddAt} onBarLoop={onBarLoop} onBarLayout={onBarLayout} />
          );
        })}
      </View>
    </TabOnlyContext.Provider></StringsContext.Provider>
  );
}

type BarProps = {
  index: number;
  cells: Cell[];
  arcs: ArcPiece[];
  legato: Legato;
  showVib: boolean;
  widthPct: number;
  inLoop: boolean;
  selId: number | null;
  mode: SheetMode;
  head: HeadStore;
  onNotePress: (n: Note) => void;
  onAddAt: (beat: number) => void;
  onBarLoop: (bar: number) => void;
  onBarLayout?: (bar: number, y: number, h: number) => void;
};

const BarView = memo(function BarView({ index, cells, arcs, legato, showVib, widthPct, inLoop, selId, mode, head, onNotePress, onAddAt, onBarLoop, onBarLayout }: BarProps) {
  const [w, setW] = useState(0);
  const strings = useContext(StringsContext);
  const tabOnly = useContext(TabOnlyContext);
  return (
    <View
      style={[styles.bar, { width: `${widthPct}%` }]}
      onLayout={onBarLayout ? (e) => onBarLayout(index, e.nativeEvent.layout.y, e.nativeEvent.layout.height) : undefined}>
      <View style={styles.barHead}>
        <T v="num" style={styles.barNo}>{index + 1}</T>
        {mode === 'practice' ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`วนห้อง ${index + 1}`} accessibilityState={{ selected: inLoop }}
            onPress={() => onBarLoop(index)} hitSlop={8}
            style={({ pressed }) => [styles.barLoop, inLoop && { backgroundColor: C.mintSoft }, pressed && { opacity: 0.6 }]}>
            <Icon name="repeat" size={16} color={inLoop ? C.mintInk : C.muted} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {tabOnly ? <View style={{ width: 22, paddingTop: topOffset(true) }}>
          {Array.from({ length: strings }, (_, index) => {
            const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
            const name = names[((openStrings(false)[index + 1] % 12) + 12) % 12];
            return <T key={index} style={{ height: STR_H, fontSize: 11, color: C.muted }}>{index === 0 ? name.toLowerCase() : name}</T>;
          })}
        </View> : null}
      <View style={[styles.beats, { flex: 1 }, inLoop && { backgroundColor: C.mintSoft }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        <View pointerEvents="none" style={[styles.lines, { height: STR_H * strings, top: topOffset(tabOnly) }]}>
          {Array.from({ length: strings }, (_, s) => <View key={s} style={[styles.line, { top: STR_H * s + STR_H / 2 }]} />)}
        </View>
        {cells.map((c, k) => (
          <View key={c.beat} style={styles.beat}>
            {c.notes.length === 0 || c.notes[0].beat > c.beat + 1e-6 ? (
              <HoldCell beat={c.beat} bar={index} k={k} covered={c.covered} edit={mode === 'edit'} onAddAt={onAddAt} />
            ) : null}
            {noteColumns(c.notes, tabOnly).map((column) => (
              <View key={column[0].id} style={{ flex: 1, minWidth: 0 }}>
                {column.map((n) => (
                  <NoteCell key={n.id} note={n} stacked={column.length > 1}
                    from={legato.get(n.id) ?? null} showVib={showVib} bar={index} k={k}
                    selected={n.id === selId} head={head} onPress={onNotePress} />
                ))}
              </View>
            ))}
          </View>
        ))}
        {w > 0 && arcs.length ? <ArcLayer arcs={arcs} width={w} /> : null}
      </View>
      </View>
    </View>
  );
});

/** Top of the fret box on string `s` inside the beat area. */
const fretTop = (s: number, tabOnly: boolean) => topOffset(tabOnly) + (s - 1) * STR_H + 1;
const RISE = 18;

function ArcLayer({ arcs, width }: { arcs: ArcPiece[]; width: number }) {
  const strings = useContext(StringsContext);
  const tabOnly = useContext(TabOnlyContext);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} aria-hidden importantForAccessibility="no-hide-descendants">
      <Svg width={width} height={cellHeight(strings) - SYL_H + topOffset(tabOnly)} pointerEvents="none">
        {arcs.map((a) => {
          const y = fretTop(a.s, tabOnly);
          const color = a.guess ? C.amberInk : a.tag === 'h' ? C.primary : C.blue;
          const dash = a.guess ? '4 3' : undefined;
          let d: string;
          if (a.kind === 'full') {
            const x1 = a.x1 * width + 7;
            const x2 = Math.max(x1 + 4, a.x2 * width - 7);
            const mx = (x1 + x2) / 2;
            d = `M ${x1} ${y} Q ${mx} ${y - RISE} ${x2} ${y}`;
          } else if (a.kind === 'out') {
            // first half of the arc: up and out to the right edge of the bar
            const x1 = a.x1 * width + 7;
            const x2 = width + 1;
            d = `M ${x1} ${y} Q ${x1 + (x2 - x1) * 0.6} ${y - RISE} ${x2} ${y - RISE / 2}`;
          } else {
            // second half: in from the left edge, down onto the note
            const x1 = -1;
            const x2 = Math.max(6, a.x2 * width - 7);
            d = `M ${x1} ${y - RISE / 2} Q ${x1 + (x2 - x1) * 0.4} ${y - RISE} ${x2} ${y}`;
          }
          return (
            <Path key={a.key} d={d} stroke={color} strokeWidth={2} strokeDasharray={dash} fill="none" strokeLinecap="round" />
          );
        })}
        {arcs.filter((a) => a.label).map((a) => {
          const y = fretTop(a.s, tabOnly);
          const color = a.guess ? C.amberInk : a.tag === 'h' ? C.primary : C.blue;
          const x = a.kind === 'full'
            ? (a.x1 * width + 7 + Math.max(a.x1 * width + 11, a.x2 * width - 7)) / 2
            : Math.max(8, (Math.max(6, a.x2 * width - 7) - 1) / 2);
          return (
            <SvgText key={`${a.key}t`} x={x} y={y - RISE / 2 - 4} fill={color} fontSize={11} fontWeight="700" textAnchor="middle">
              {`${a.tag.toUpperCase()}${a.guess ? '?' : ''}`}
            </SvgText>
          );
        })}
      </Svg>
    </View>
  );
}

function HoldCell({ beat, bar, k, covered, edit, onAddAt }: { beat: number; bar: number; k: number; covered: boolean; edit: boolean; onAddAt: (b: number) => void }) {
  const strings = useContext(StringsContext);
  const tabOnly = useContext(TabOnlyContext);
  const cellMin = { minHeight: Math.max(TOUCH, cellHeight(strings) - SYL_H + topOffset(tabOnly)) };
  if (!edit) {
    return (
      <View style={[styles.cell, cellMin]} aria-hidden>
        {!tabOnly ? <View style={styles.sylBox}><T style={[styles.syl, { color: C.lineInput }]}>{covered ? '–' : '·'}</T></View> : null}
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`เพิ่มโน้ตที่ห้อง ${bar + 1} จังหวะ ${k + 1}`} onPress={() => onAddAt(beat)}
      style={({ pressed }) => [styles.cell, cellMin, pressed && { backgroundColor: C.surface2 }]}>
      <View style={[styles.sylBox, tabOnly && { height: STR_H, marginTop: topOffset(true) + STR_H * 2 }]}>
        <View style={styles.addDot}><Icon name="plus" size={16} color={C.primaryInk} /></View>
      </View>
    </Pressable>
  );
}

/** Light grey wave above a note with vibrato; dashed when the AI only guessed. */
function VibWave({ guess, top }: { guess: boolean; top?: number }) {
  return (
    <View pointerEvents="none" style={[styles.vib, top !== undefined && { top }]} aria-hidden>
      <Svg width={22} height={8}>
        <Path d="M1 4 Q 3.5 0 6 4 T 11 4 T 16 4 T 21 4" stroke={C.lineStrong} strokeWidth={1.8} fill="none"
          strokeDasharray={guess ? '3 2' : undefined} strokeLinecap="round" />
      </Svg>
    </View>
  );
}

type NoteCellProps = {
  note: Note; stacked?: boolean; from: Note | null; showVib: boolean; bar: number; k: number; selected: boolean; head: HeadStore; onPress: (n: Note) => void;
};

/** Screen-reader text for the marks: "ตีขึ้นจาก ล", "ดึงลงจาก ด", "สั่นสาย" (+ "AI เดา"). */
function marksLabel(n: Note, from: Note | null, showVib: boolean, tabOnly: boolean): string {
  const out: string[] = [];
  if (n.tag) out.push(`${TAG_TH[n.tag]}${from ? `จาก ${tabOnly ? `สาย ${from.s} ช่อง ${fretLabel(from.midi, from.s)}` : sylOf(from.midi)}` : ''}${isGuess(n) ? ' AI เดา' : ''}`);
  if (n.vib && showVib) out.push(`สั่นสาย${isVibGuess(n) ? ' AI เดา' : ''}`);
  return out.join(' ');
}

const NoteCell = memo(function NoteCell({ note: n, stacked, from, showVib, bar, k, selected, head, onPress }: NoteCellProps) {
  const strings = useContext(StringsContext);
  const tabOnly = useContext(TabOnlyContext);
  const cellMin = { minHeight: Math.max(TOUCH, cellHeight(strings) - SYL_H + topOffset(tabOnly)) };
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
  const bg = playing ? C.mintSoft : selected ? C.primarySoft : check ? C.amberSoft : 'transparent';
  const fretBg = bg === 'transparent' ? C.surface : bg;
  const ink = playing ? C.mintInk : C.ink;
  const technique = tabOnly ? n.guitarTechnique : undefined;
  const fretText = `${fret}${technique === 'slide' ? '/' : technique === 'bend' ? 'b' : ''}`;
  const dots = Math.min(2, Math.abs(o));

  if (stacked) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => onPress(n)}
        style={[styles.fret, { alignSelf: 'center', top: fretTop(n.s, true) - 1, backgroundColor: fretBg }, selected && styles.cellSel]}>
        <T style={styles.fretTxt}>{fretText}{n.unsure ? '?' : ''}</T>
        {n.vib && showVib ? <VibWave guess={isVibGuess(n)} top={-8} /> : null}
      </Pressable>
    );
  }

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => onPress(n)}
      style={[styles.cell, cellMin, { backgroundColor: bg }, selected && styles.cellSel]}>
      {n.vib && showVib ? <VibWave guess={isVibGuess(n)} top={tabOnly ? topOffset(true) + (Math.max(1, Math.min(n.s, strings)) - 1) * STR_H - 9 : undefined} /> : null}
      {n.unsure ? (
        <View style={[styles.flag, { backgroundColor: C.amberSoft }]}><T style={[styles.flagTxt, { color: C.amberInk }]}>?</T></View>
      ) : out ? (
        <View style={[styles.flag, { backgroundColor: C.roseSoft }]}><T style={[styles.flagTxt, { color: C.roseInk }]}>!</T></View>
      ) : null}
      {!tabOnly ? <View style={styles.sylBox}>
        <View style={styles.dots}>{o > 0 ? Array.from({ length: dots }, (_, i) => <View key={i} style={[styles.dot, { backgroundColor: ink }]} />) : null}</View>
        <T style={[styles.syl, { color: ink }, playing && styles.sylPlaying]}>{sylOf(n.midi)}</T>
        <View style={styles.dots}>{o < 0 ? Array.from({ length: dots }, (_, i) => <View key={i} style={[styles.dot, { backgroundColor: ink }]} />) : null}</View>
      </View> : <View style={{ height: topOffset(true) }} />}
      <View style={[styles.strings, { height: STR_H * strings }]}>
        <View style={[styles.fret, { top: (Math.max(1, Math.min(n.s, strings)) - 1) * STR_H, backgroundColor: fretBg }]}>
          <T style={styles.fretTxt}>{fretText}</T>
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  sheet: {
    flexDirection: 'row', flexWrap: 'wrap', rowGap: S.md, paddingVertical: S.md, paddingHorizontal: S.sm,
    backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line,
  },
  bar: { paddingHorizontal: 2, borderLeftWidth: 2, borderLeftColor: C.lineStrong },
  barHead: { flexDirection: 'row', alignItems: 'center', height: 26, gap: S.xs, paddingHorizontal: S.xs },
  barNo: { fontSize: 12, color: C.muted },
  barLoop: { marginLeft: 'auto', minWidth: 32, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  beats: { flexDirection: 'row', borderRadius: R.sm },
  lines: { position: 'absolute', left: 0, right: 0, top: SYL_H },
  line: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: C.lineStrong },
  beat: { flex: 1, flexDirection: 'row', minWidth: 0 },
  cell: { flex: 1, minWidth: 0, borderRadius: R.sm, alignItems: 'center', paddingBottom: 6 },
  cellSel: { borderWidth: 2, borderColor: C.primary },
  sylBox: { height: SYL_H, alignItems: 'center', justifyContent: 'center' },
  syl: { fontFamily: F.semibold, fontSize: 22, lineHeight: 30 },
  sylPlaying: { transform: [{ scale: 1.12 }] },
  dots: { height: 6, flexDirection: 'row', gap: 2, alignItems: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3 },
  addDot: { width: 28, height: 28, borderRadius: R.pill, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.lineStrong, alignItems: 'center', justifyContent: 'center' },
  strings: { alignSelf: 'stretch', alignItems: 'center' },
  fret: { position: 'absolute', height: STR_H, paddingHorizontal: 3, borderRadius: 5, justifyContent: 'center' },
  fretTxt: { fontFamily: F.num, fontSize: 13, lineHeight: 16, color: C.ink },
  vib: { position: 'absolute', top: 1, alignSelf: 'center', zIndex: 1 },
  flag: { position: 'absolute', top: 2, right: 0, zIndex: 1, width: 15, height: 15, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  flagTxt: { fontFamily: F.numBold, fontSize: 10, lineHeight: 13 },
});
