/**
 * Melody Studio v1.3 — Note Inspector & Editor Panel
 *
 * Allows editing MIDI pitch, string, fret, duration, H/P/~ legato, Slide, Accent, Tremolo,
 * duplicating, or deleting the selected note while preserving all chord items in the project.
 * `variant="compact"` is the peek for a phone bottom sheet ('row' = in a single line, for a phone on its side);
 * `review` walks AI-unsure notes.
 */
import { useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { pitchName, scoreDurations } from './score-model';
import { unsureStrings } from './strings';
import { insertNoteAfter, isRecorded, mergeTremoloRun, recordScoreEdit, timeEditorItems, withNoteLength, withTimes, type NoteItem } from './editor-items';
import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { fretForSemitones, PHIN_FRET_STEPS, semitonesForFret, SOLF } from '@/lib/music';
import { type BridgeSheet, mod12, resolveTuning } from '@/lib/v13/score-bridge';
import { updateActiveV13Project } from '@/state/v13-store';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { CompositionItem, StudioProject } from '@/types/v13';

export interface ScoreEditorPanelProps {
  project: StudioProject;
  sheet: BridgeSheet;
  selectedNoteIndex: number | null;
  onChangeSelected: (id: string | null) => void;
  onRemove: (id: string) => void;
  /** Called after a merge changed the score, so the screen can offer Undo. */
  onMerged?: () => void;
  /** 'compact' = one header line + one action row (phone bottom sheet); 'row' = the same in one line that scrolls sideways. */
  variant?: 'full' | 'compact' | 'row';
  /** Renders a close button when given. */
  onClose?: () => void;
  /** Guided review of flagged notes; `index` is 0-based. */
  review?: { index: number; total: number; onNext: () => void };
}

const MIN_MIDI = 36;
const MAX_MIDI = 96;
const NUDGE_MS = 20;
/** Scale degrees of ด ร ม ฟ ซ ล ท above ด. */
const SYLLABLE_DEGREES = [0, 2, 4, 5, 7, 9, 11] as const;

function newNoteId() {
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** The pitch with pitch class `pc` nearest `midi` (within ±6 semitones), kept in the editor's range. */
export function nearestPitchForPc(midi: number, pc: number) {
  const up = mod12(pc - midi);
  const next = midi + (up > 6 ? up - 12 : up);
  return next < MIN_MIDI ? next + 12 : next > MAX_MIDI ? next - 12 : next;
}

/**
 * Swap the note at `order[at]` with its time neighbour `order[at + dir]` (`order` = item indices
 * in play order). Timed notes also trade time slots so the pair still spans the same time.
 */
export function moveNoteItem(items: CompositionItem[], order: readonly number[], at: number, dir: -1 | 1) {
  const self = order[at];
  const other = order[at + dir];
  if (self === undefined || other === undefined) return items;
  const [first, second] = dir < 0 ? [other, self] : [self, other];
  const a = items[first];
  const b = items[second];
  // Struck together: they have no places to trade.
  if (a.type !== 'chord' && b.type !== 'chord' && a.startMs != null && a.startMs === b.startMs) return items;
  const next = [...items];
  next[first] = b;
  next[second] = a;
  if (a.type !== 'chord' && b.type !== 'chord'
    && a.startMs != null && a.endMs != null && b.startMs != null && b.endMs != null) {
    const bEnd = a.startMs + (b.endMs - b.startMs);
    const aStart = bEnd + Math.max(0, b.startMs - a.endMs);
    next[first] = { ...b, startMs: a.startMs, endMs: bEnd };
    next[second] = { ...a, startMs: aStart, endMs: aStart + (a.endMs - a.startMs) };
  }
  for (const index of [first, second]) {
    const item = next[index];
    if (item.type === 'note') next[index] = { ...item, userEdited: true };
  }
  return next;
}

/** Shift a timed note by `ms`, never before 0. Untimed notes are returned unchanged. */
export function nudgeNoteItem(note: NoteItem, ms: number): NoteItem {
  if (note.startMs == null) return note;
  const shift = Math.max(-note.startMs, ms);
  return { ...note, userEdited: true, startMs: note.startMs + shift, endMs: note.endMs == null ? undefined : note.endMs + shift };
}

/** Edits for the selected note, shared by the panel and the score page's keyboard shortcuts. */
export function useNoteMutations(project: StudioProject, selectedNoteIndex: number | null, sheet: BridgeSheet) {
  const noteIndices = useMemo(() => timeEditorItems(project.compositionItems, project.bpm)
    .filter(({ item }) => item.type === 'note')
    .sort((a, b) => a.item.startMs - b.item.startMs || a.index - b.index)
    .map(({ index }) => index), [project.compositionItems, project.bpm]);
  const at = selectedNoteIndex ?? -1;
  const rawIdx = noteIndices[at] ?? -1;
  const activeStringIdx = (sheet.notes[at]?.string ?? 1) - 1;

  // Any edit through here also clears the AI's `unsure` flag: the user has looked at the note.
  const mutate = (patch: Partial<NoteItem>, op = 'update') => {
    if (rawIdx < 0) return;
    updateActiveV13Project((p) => {
      const cur = p.compositionItems[rawIdx];
      if (cur?.type !== 'note') return p;
      const next = patch.dur === undefined ? [...p.compositionItems] : withNoteLength(p, rawIdx, patch.dur);
      const updated: NoteItem = { ...(next[rawIdx] as NoteItem), ...patch, userEdited: true };
      delete updated.unsure;
      if (patch.stringIdx !== undefined || patch.fret !== undefined) {
        updated.fingerLocked = true;
      }
      if (patch.midi !== undefined || patch.stringIdx !== undefined || patch.fret !== undefined) {
        const tInfo = resolveTuning(p.instrument, p.tuning, p.capo);
        const sIdx = updated.stringIdx ?? activeStringIdx;
        const sOpen = tInfo.open[sIdx + 1];
        if (patch.fret !== undefined && typeof sOpen === 'number') {
          updated.stringIdx = sIdx;
          updated.midi = sOpen + semitonesForFret(patch.fret, p.instrument !== 'guitar');
        } else if (typeof sOpen === 'number' && (updated.fingerLocked || updated.stringIdx !== undefined)) {
          const f = fretForSemitones(updated.midi - sOpen, p.instrument !== 'guitar');
          const playable = Number.isInteger(f) && f >= 0 && f <= tInfo.maxFret;
          if (!playable && patch.stringIdx !== undefined) return p;
          updated.fret = playable ? f : undefined;
          // The new pitch is not on the locked string: let the fingering find another one.
          if (!playable) updated.stringIdx = updated.fingerLocked = undefined;
        } else {
          updated.fret = undefined;
        }
      }
      next[rawIdx] = updated;
      if (updated.midi !== cur.midi) {
        v13AudioEngine.playNote(updated.midi, p.instrument, 0.4);
      }
      return recordScoreEdit(p, next, { op, index: at, detail: JSON.stringify(patch) });
    });
  };

  const confirm = () => mutate({}, 'confirm');

  const setSyllable = (pc: number) => {
    const cur = project.compositionItems[rawIdx];
    if (cur?.type === 'note') mutate({ midi: nearestPitchForPc(cur.midi, pc) });
  };

  const move = (dir: -1 | 1) => {
    if (rawIdx < 0) return;
    updateActiveV13Project((p) => {
      // Next to a note with a time, one without would keep its place instead of trading it.
      const items = p.compositionItems.some((item) => item.type !== 'chord' && item.startMs != null)
        ? withTimes(p.compositionItems, p.bpm) : p.compositionItems;
      const next = moveNoteItem(items, noteIndices, at, dir);
      return next === items ? p : recordScoreEdit(p, next, { op: 'move', index: at, detail: String(dir) });
    });
  };

  const nudge = (ms: number) => {
    if (rawIdx < 0) return;
    updateActiveV13Project((p) => {
      const cur = p.compositionItems[rawIdx];
      if (cur?.type !== 'note' || cur.startMs == null) return p;
      const next = [...p.compositionItems];
      next[rawIdx] = nudgeNoteItem(cur, ms);
      return recordScoreEdit(p, next, { op: 'nudge', index: at, detail: String(ms) });
    });
  };

  return { noteIndices, sheet, rawIdx, activeStringIdx, mutate, confirm, move, setSyllable, nudge };
}

export function ScoreEditorPanel({
  project,
  sheet,
  selectedNoteIndex,
  onChangeSelected,
  onRemove,
  onMerged,
  variant = 'full',
  onClose,
  review,
}: ScoreEditorPanelProps) {
  const { t } = useI18n();
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const { noteIndices, rawIdx, activeStringIdx, mutate: mutateNote, confirm, move, setSyllable, nudge } =
    useNoteMutations(project, selectedNoteIndex, sheet);

  const tuningInfo = resolveTuning(project.instrument, project.tuning, project.capo);
  const closeButton = onClose ? (
    <GlassButton variant="ghost" size="md" label="✕" accessibilityLabel={t('edClose', 'ปิดแผงแก้โน้ต')} onPress={onClose} />
  ) : null;

  const addFirstNote = () => {
    const starterMidi = tuningInfo.open[1] ?? 64;
    const beatMs = Math.round(60000 / Math.max(40, project.bpm || 112));
    const firstNote: NoteItem = {
      id: newNoteId(),
      type: 'note',
      userEdited: true,
      midi: starterMidi,
      dur: 1,
      stringIdx: 0,
      fret: 0,
      tag: null,
      startMs: 0,
      endMs: beatMs,
    };
    updateActiveV13Project((p) => recordScoreEdit(p, [...p.compositionItems, firstNote], { op: 'insert', index: 0 }));
    onChangeSelected(firstNote.id);
    v13AudioEngine.playNote(starterMidi, project.instrument, 0.4);
  };

  if (noteIndices.length === 0) {
    return (
      <GlassCard padding="md" style={styles.emptyCard}>
        <Text style={[styles.hint, { color: T.text2 }]}>
          {t('emptyScore')}
        </Text>
        <GlassButton
          variant="primary"
          size="md"
          label={t('addFirstNote')}
          onPress={addFirstNote}
        />
        {closeButton}
      </GlassCard>
    );
  }

  if (selectedNoteIndex === null || selectedNoteIndex < 0 || selectedNoteIndex >= noteIndices.length) {
    return (
      <GlassCard padding="md" style={styles.emptyCard}>
        <Text style={[styles.hint, { color: T.text2 }]}>
          {t('chooseScoreNote')}
        </Text>
        {closeButton}
      </GlassCard>
    );
  }

  const note = project.compositionItems[rawIdx] as NoteItem;
  const mappedNote = sheet.notes[selectedNoteIndex];
  const thaiLabel = mappedNote.thai;
  const maxStrings = project.instrument === 'guitar' ? 6 : 3;
  const openMidi = tuningInfo.open[activeStringIdx + 1];
  const phin = project.instrument !== 'guitar'; // the others are written on the phin neck too
  // The pitch decides the fret; a phin pitch between scale frets shows the fret below it and counts as out of range.
  const semis = typeof openMidi === 'number' ? note.midi - openMidi : (note.fret ?? 0);
  const exactFret = fretForSemitones(semis, phin);
  const currentFret = Number.isFinite(exactFret) ? exactFret : PHIN_FRET_STEPS.filter((s) => s <= semis).length - 1;
  const isOutOfRange = !Number.isFinite(exactFret) || currentFret < 0 || currentFret > tuningInfo.maxFret;
  const compact = variant !== 'full';
  const btnSize = compact ? 'md' : 'sm';
  const syllableDegree = mod12(note.midi - sheet.doMidi);
  const timed = note.startMs != null;

  const goTo = (noteIndex: number) => {
    const target = project.compositionItems[noteIndices[noteIndex]];
    if (target?.type !== 'note') return;
    onChangeSelected(target.id);
    v13AudioEngine.playNote(target.midi, project.instrument, 0.4);
  };

  const moveNote = (dir: -1 | 1) => {
    move(dir);
    onChangeSelected(note.id);
  };

  const mergeTremolo = () => {
    const next = mergeTremoloRun(project.compositionItems, project.bpm, rawIdx);
    if (next === project.compositionItems) return; // nothing to merge: keep Undo history clean
    updateActiveV13Project((p) => recordScoreEdit(p, next, { op: 'mergeTremolo', index: selectedNoteIndex }));
    onMerged?.();
  };

  const insertAfter = () => {
    const id = newNoteId();
    updateActiveV13Project((p) => recordScoreEdit(
      p,
      insertNoteAfter(p.compositionItems, p.bpm, rawIdx, id, isRecorded(p)),
      { op: 'insert', index: selectedNoteIndex + 1 },
    ));
    onChangeSelected(id);
  };

  const reason = note.unsure ? t(unsureStrings[note.unsure]) : null;

  const confirmButton = note.unsure ? (
    <GlassButton
      variant="primary"
      size={btnSize}
      label={review ? t('edConfirmNext', 'ยืนยัน → ถัดไป') : t('edConfirm', 'ยืนยันว่าถูก')}
      onPress={() => {
        confirm();
        review?.onNext();
      }}
    />
  ) : review ? (
    <GlassButton
      variant="secondary"
      size={btnSize}
      label={`${t('edReviewNext', 'จุดถัดไป')} (${review.index + 1}/${review.total})`}
      onPress={review.onNext}
    />
  ) : null;

  const headerText = `${thaiLabel} · ${pitchName(note.midi)} · ${t('stringNumber', { number: activeStringIdx + 1 })} · ${t('fretNumber', { number: currentFret })}`;
  const reasonBadge = reason ? <GlassBadge label={reason} tone="warn" /> : null;
  const rangeBadge = isOutOfRange ? (
    <GlassBadge
      label={
        phin && !Number.isFinite(exactFret) && currentFret >= 0 && currentFret < tuningInfo.maxFret
          ? t('noPhinFret')
          : currentFret < 0
          ? t('fretBelow', { fret: currentFret })
          : t('fretAbove', { max: tuningInfo.maxFret, fret: currentFret })
      }
      tone="warn"
    />
  ) : null;

  if (compact) {
    const title = (
      <>
        <Text style={[styles.noteTitle, { color: T.text }]} numberOfLines={1} accessibilityLiveRegion="polite">
          {headerText}
        </Text>
        {reasonBadge ?? rangeBadge}
      </>
    );
    const actions = (
      <>
        {confirmButton}
        <GlassButton variant="ghost" size="md" label="‹" accessibilityLabel={t('prevNote')} disabled={selectedNoteIndex === 0} onPress={() => goTo(selectedNoteIndex - 1)} />
        <GlassButton variant="ghost" size="md" label="›" accessibilityLabel={t('nextNote')} disabled={selectedNoteIndex >= noteIndices.length - 1} onPress={() => goTo(selectedNoteIndex + 1)} />
        <GlassButton variant="ghost" size="md" label="♭" accessibilityLabel={t('semitoneDown')} onPress={() => mutateNote({ midi: Math.max(MIN_MIDI, note.midi - 1) })} />
        <GlassButton variant="ghost" size="md" label="♯" accessibilityLabel={t('semitoneUp')} onPress={() => mutateNote({ midi: Math.min(MAX_MIDI, note.midi + 1) })} />
        <GlassButton variant="secondary" size="md" label={t('listen')} onPress={() => v13AudioEngine.playNote(note.midi, project.instrument, 0.45)} />
        <GlassPill label={t('tremolo')} active={Boolean(note.tremolo)} onPress={() => mutateNote({ tremolo: !note.tremolo })} style={styles.touch} />
        <GlassButton variant="danger" size="md" label={t('btnDelete')} onPress={() => onRemove(note.id)} />
      </>
    );
    return variant === 'row' ? (
      <View style={styles.line} accessibilityLabel={t('edPanel', 'แผงแก้โน้ต')}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.line}>{title}{actions}</ScrollView>
        {closeButton}
      </View>
    ) : (
      <GlassCard padding="sm" tone="accent" style={styles.card} accessibilityLabel={t('edPanel', 'แผงแก้โน้ต')}>
        <View style={styles.topRow}>
          <View style={[styles.titleGroup, styles.flex]}>{title}</View>
          {closeButton}
        </View>
        <View style={styles.actions}>{actions}</View>
      </GlassCard>
    );
  }

  return (
    <GlassCard padding="md" tone="accent" style={styles.card} accessibilityLabel={t('edPanel', 'แผงแก้โน้ต')}>
      <View style={styles.topRow}>
        <View style={styles.titleGroup}>
          <GlassBadge label={t('noteNumber', { number: selectedNoteIndex + 1 })} tone="accent" />
          <Text style={[styles.noteTitle, { color: T.text }]}>{headerText}</Text>
          {reasonBadge}
          {rangeBadge}
        </View>
        <View style={styles.actions}>
          <GlassButton
            variant="secondary"
            size="sm"
            label={t('listen')}
            onPress={() => v13AudioEngine.playNote(note.midi, project.instrument, 0.45)}
          />
          <GlassButton variant="ghost" size="sm" label={t('prevNote')} disabled={selectedNoteIndex === 0} onPress={() => goTo(selectedNoteIndex - 1)} />
          <GlassButton variant="ghost" size="sm" label={t('nextNote')} disabled={selectedNoteIndex >= noteIndices.length - 1} onPress={() => goTo(selectedNoteIndex + 1)} />
          <GlassButton variant="secondary" size="sm" label={t('insertAfter')} onPress={insertAfter} />
          <GlassButton variant="danger" size="sm" label={t('btnDelete')} onPress={() => onRemove(note.id)} />
          {closeButton}
        </View>
      </View>

      {confirmButton ? <View style={styles.controlRow}>{confirmButton}</View> : null}

      {/* Thai syllables: keep the octave nearest the current pitch */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('edSyllable', 'ตัวโน้ต')}</Text>
        {SYLLABLE_DEGREES.map((degree) => (
          <GlassPill
            key={`syl-${degree}`}
            label={SOLF[degree]}
            active={syllableDegree === degree}
            onPress={() => setSyllable(mod12(sheet.doMidi + degree))}
          />
        ))}
      </View>

      {/* Pitch */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('pitch')}</Text>
        <GlassButton variant="ghost" size="sm" label={t('semitoneDown')} onPress={() => mutateNote({ midi: Math.max(MIN_MIDI, note.midi - 1) })} />
        <GlassButton variant="ghost" size="sm" label={t('semitoneUp')} onPress={() => mutateNote({ midi: Math.min(MAX_MIDI, note.midi + 1) })} />
        <GlassButton variant="ghost" size="sm" label={t('octaveDown')} onPress={() => mutateNote({ midi: Math.max(MIN_MIDI, note.midi - 12) })} />
        <GlassButton variant="ghost" size="sm" label={t('octaveUp')} onPress={() => mutateNote({ midi: Math.min(MAX_MIDI, note.midi + 12) })} />
      </View>

      {/* Duration */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('edDuration', 'ความยาว')}</Text>
        {scoreDurations.map(([dur, key]) => (
          <GlassPill key={`d-${dur}`} label={t(key)} active={note.dur === dur} onPress={() => mutateNote({ dur })} />
        ))}
      </View>

      {/* String selector */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('stringLabel')}</Text>
        {Array.from({ length: maxStrings }).map((_, idx) => {
          const fret = fretForSemitones(note.midi - tuningInfo.open[idx + 1], phin);
          return (
            <GlassPill
              key={`s-${idx}`}
              label={t('stringNumber', { number: idx + 1 })}
              active={activeStringIdx === idx}
              disabled={!(fret >= 0 && fret <= tuningInfo.maxFret)}
              onPress={() => mutateNote({ stringIdx: idx })}
            />
          );
        })}
      </View>

      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('fretNumber', { number: currentFret })}</Text>
        <GlassButton variant="ghost" size="sm" label="−1" disabled={currentFret <= 0} onPress={() => mutateNote({ fret: Math.min(tuningInfo.maxFret, currentFret - 1) })} />
        <GlassButton variant="ghost" size="sm" label="+1" disabled={currentFret >= tuningInfo.maxFret} onPress={() => mutateNote({ fret: Math.max(0, currentFret + 1) })} />
      </View>

      {/* Order & timing */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('edMove', 'ลำดับ')}</Text>
        <GlassButton variant="ghost" size="sm" label={t('edMoveEarlier', 'ย้ายไปก่อน')} disabled={selectedNoteIndex === 0} onPress={() => moveNote(-1)} />
        <GlassButton variant="ghost" size="sm" label={t('edMoveLater', 'ย้ายไปหลัง')} disabled={selectedNoteIndex >= noteIndices.length - 1} onPress={() => moveNote(1)} />
        {timed ? (
          <>
            <GlassButton variant="ghost" size="sm" label={`−${NUDGE_MS} ms`} accessibilityLabel={t('edNudgeEarlier', 'เลื่อนเร็วขึ้น 20 มิลลิวินาที')} disabled={note.startMs === 0} onPress={() => nudge(-NUDGE_MS)} />
            <GlassButton variant="ghost" size="sm" label={`+${NUDGE_MS} ms`} accessibilityLabel={t('edNudgeLater', 'เลื่อนช้าลง 20 มิลลิวินาที')} onPress={() => nudge(NUDGE_MS)} />
          </>
        ) : null}
      </View>

      {/* Techniques */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('technique')}</Text>
        <GlassPill label="H" active={note.tag === 'h'} onPress={() => mutateNote({ tag: note.tag === 'h' ? null : 'h' })} />
        <GlassPill label="P" active={note.tag === 'p'} onPress={() => mutateNote({ tag: note.tag === 'p' ? null : 'p' })} />
        <GlassPill label="~" active={note.tag === '~'} onPress={() => mutateNote({ tag: note.tag === '~' ? null : '~' })} />
        <GlassPill label={t('slide')} active={Boolean(note.slide)} onPress={() => mutateNote({ slide: !note.slide })} />
        <GlassPill label={`${t('accent')} >`} active={Boolean(note.accent)} onPress={() => mutateNote({ accent: !note.accent })} />
        <GlassPill label={t('tremolo')} active={Boolean(note.tremolo)} onPress={() => mutateNote({ tremolo: !note.tremolo })} />
        <GlassPill label={t('scoreMergeTremolo', 'รวมเป็นกรอปิ๊ก')} onPress={mergeTremolo} />
      </View>
      {Platform.OS === 'web' ? <Text style={[styles.hint, { color: T.text2 }]}>{t('editorKeysHint')}</Text> : null}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: V13_SPACE.sm,
  },
  emptyCard: {
    alignItems: 'center',
    gap: V13_SPACE.sm,
  },
  hint: {
    fontFamily: F.regular,
    fontSize: 13,
    textAlign: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: V13_SPACE.xs,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: V13_SPACE.xs,
  },
  flex: {
    flex: 1,
  },
  noteTitle: {
    fontSize: 16,
    fontFamily: F.bold,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontFamily: F.semibold,
    minWidth: 56,
  },
  touch: {
    minHeight: 44,
  },
});
