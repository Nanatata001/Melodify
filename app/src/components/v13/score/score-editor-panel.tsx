/**
 * Melody Studio v1.3 — Note Inspector & Editor Panel
 *
 * Allows editing MIDI pitch, string, fret, duration, H/P/~ legato, Slide, Accent, Tremolo,
 * duplicating, or deleting the selected note while preserving all chord items in the project.
 */
import { useMemo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { pitchName } from './score-model';
import { insertNoteAfter, mergeTremoloRun, recordScoreEdit, timeEditorItems, type NoteItem } from './editor-items';
import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { fretForSemitones, PHIN_FRET_STEPS, semitonesForFret } from '@/lib/music';
import { compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import { updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { StudioProject } from '@/types/v13';

export interface ScoreEditorPanelProps {
  project: StudioProject;
  selectedNoteIndex: number | null;
  onChangeSelected: (id: string | null) => void;
  onRemove: (id: string) => void;
  /** Called after a merge changed the score, so the screen can offer Undo. */
  onMerged?: () => void;
}

function newNoteId() {
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function ScoreEditorPanel({
  project,
  selectedNoteIndex,
  onChangeSelected,
  onRemove,
  onMerged,
}: ScoreEditorPanelProps) {
  const { t } = useI18n();
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const noteIndices = useMemo(() => timeEditorItems(project.compositionItems, project.bpm)
    .filter(({ item }) => item.type === 'note')
    .sort((a, b) => a.item.startMs - b.item.startMs || a.index - b.index)
    .map(({ index }) => index), [project.compositionItems, project.bpm]);
  const fingeringPref = useV13Store((s) => s.ui.fingeringPref);
  const sheet = useMemo(() => compositionItemsToSheet(project.compositionItems, {
    bpm: project.bpm,
    instrument: project.instrument,
    tuning: project.tuning,
    strings: project.strings,
    musicalKey: project.musicalKey,
    fingeringPref,
  }), [project, fingeringPref]);

  const tuningInfo = resolveTuning(project.instrument, project.tuning);

  const addFirstNote = () => {
    const starterMidi = tuningInfo.open[1] ?? 64;
    const beatMs = Math.round(60000 / Math.max(40, project.bpm || 112));
    const firstNote: NoteItem = {
      id: newNoteId(),
      type: 'note',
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
      </GlassCard>
    );
  }

  if (selectedNoteIndex === null || selectedNoteIndex < 0 || selectedNoteIndex >= noteIndices.length) {
    return (
      <GlassCard padding="md">
        <Text style={[styles.hint, { color: T.text2 }]}>
          {t('chooseScoreNote')}
        </Text>
      </GlassCard>
    );
  }

  const rawIdx = noteIndices[selectedNoteIndex];
  const note = project.compositionItems[rawIdx] as NoteItem;
  const mappedNote = sheet.notes[selectedNoteIndex];
  const thaiLabel = mappedNote.thai;
  const maxStrings = project.instrument === 'guitar' ? 6 : 3;
  const activeStringIdx = (mappedNote.string ?? 1) - 1;
  const openMidi = tuningInfo.open[activeStringIdx + 1];
  const phin = project.instrument === 'phin';
  // The pitch decides the fret; a phin pitch between scale frets shows the fret below it and counts as out of range.
  const semis = typeof openMidi === 'number' ? note.midi - openMidi : (note.fret ?? 0);
  const exactFret = fretForSemitones(semis, phin);
  const currentFret = Number.isFinite(exactFret) ? exactFret : PHIN_FRET_STEPS.filter((s) => s <= semis).length - 1;
  const isOutOfRange = !Number.isFinite(exactFret) || currentFret < 0 || currentFret > tuningInfo.maxFret;

  const goTo = (noteIndex: number) => {
    const target = project.compositionItems[noteIndices[noteIndex]];
    if (target?.type !== 'note') return;
    onChangeSelected(target.id);
    v13AudioEngine.playNote(target.midi, project.instrument, 0.4);
  };

  const mutateNote = (patch: Partial<NoteItem>) => {
    updateActiveV13Project((p) => {
      const next = [...p.compositionItems];
      const cur = next[rawIdx];
      if (cur && cur.type === 'note') {
        const updated: NoteItem = { ...cur, ...patch };
        if (patch.stringIdx !== undefined || patch.fret !== undefined) {
          updated.fingerLocked = true;
        }
        if (patch.midi !== undefined || patch.stringIdx !== undefined || patch.fret !== undefined) {
          const tInfo = resolveTuning(p.instrument, p.tuning);
          const sIdx = updated.stringIdx ?? activeStringIdx;
          const sOpen = tInfo.open[sIdx + 1];
          if (patch.fret !== undefined && typeof sOpen === 'number') {
            updated.stringIdx = sIdx;
            updated.midi = sOpen + semitonesForFret(patch.fret, p.instrument === 'phin');
          } else if (typeof sOpen === 'number' && (updated.fingerLocked || updated.stringIdx !== undefined)) {
            const f = fretForSemitones(updated.midi - sOpen, p.instrument === 'phin');
            updated.fret = Number.isFinite(f) ? f : undefined;
          } else if (patch.fret === undefined) {
            updated.fret = undefined;
          }
        }
        next[rawIdx] = updated;
        if (updated.midi !== cur.midi) {
          v13AudioEngine.playNote(updated.midi, p.instrument, 0.4);
        }
      }
      return recordScoreEdit(p, next, { op: 'update', index: selectedNoteIndex, detail: JSON.stringify(patch) });
    });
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
      insertNoteAfter(p.compositionItems, p.bpm, rawIdx, id),
      { op: 'insert', index: selectedNoteIndex + 1 },
    ));
    onChangeSelected(id);
  };

  return (
    <GlassCard padding="md" tone="accent" style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.titleGroup}>
          <GlassBadge label={t('noteNumber', { number: selectedNoteIndex + 1 })} tone="accent" />
          <Text style={[styles.noteTitle, { color: T.text }]}>
            {`${thaiLabel} · ${pitchName(note.midi)} · ${t('stringNumber', { number: activeStringIdx + 1 })} · ${t('fretNumber', { number: currentFret })}`}
          </Text>
          {isOutOfRange ? (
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
          ) : null}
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
        </View>
      </View>

      {/* Pitch & Duration */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('pitch')}</Text>
        <GlassButton variant="ghost" size="sm" label={t('semitoneDown')} onPress={() => mutateNote({ midi: Math.max(36, note.midi - 1) })} />
        <GlassButton variant="ghost" size="sm" label={t('semitoneUp')} onPress={() => mutateNote({ midi: Math.min(96, note.midi + 1) })} />
        <GlassButton variant="ghost" size="sm" label={t('octaveDown')} onPress={() => mutateNote({ midi: Math.max(36, note.midi - 12) })} />
        <GlassButton variant="ghost" size="sm" label={t('octaveUp')} onPress={() => mutateNote({ midi: Math.min(96, note.midi + 12) })} />
      </View>

      {/* String selector */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('stringLabel')}</Text>
        {Array.from({ length: maxStrings }).map((_, idx) => (
          <GlassPill
            key={`s-${idx}`}
            label={t('stringNumber', { number: idx + 1 })}
            active={activeStringIdx === idx}
            onPress={() => mutateNote({ stringIdx: idx })}
          />
        ))}
      </View>

      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>{t('fretNumber', { number: currentFret })}</Text>
        <GlassButton variant="ghost" size="sm" label="−1" disabled={currentFret <= 0} onPress={() => mutateNote({ fret: Math.min(tuningInfo.maxFret, currentFret - 1) })} />
        <GlassButton variant="ghost" size="sm" label="+1" disabled={currentFret >= tuningInfo.maxFret} onPress={() => mutateNote({ fret: Math.max(0, currentFret + 1) })} />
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
        <GlassPill label={t('scoreMergeTremolo', 'รวมเป็นกรอปิ๊ก')} active={false} onPress={mergeTremolo} />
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
    gap: V13_SPACE.xs,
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
});
