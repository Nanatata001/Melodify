/**
 * Melody Studio v1.3 — Note Inspector & Editor Panel
 *
 * Allows editing MIDI pitch, string, fret, duration, H/P/~ legato, Slide, Accent, Tremolo,
 * duplicating, or deleting the selected note while preserving all chord items in the project.
 */
import { StyleSheet, Text, View } from 'react-native';

import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { doMidiForKey, noteToThai, resolveTuning } from '@/lib/v13/score-bridge';
import { updateActiveV13Project } from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { CompositionItem, StudioProject } from '@/types/v13';

export interface ScoreEditorPanelProps {
  project: StudioProject;
  selectedNoteIndex: number | null;
  onChangeSelected: (idx: number | null) => void;
}

type NoteItem = Extract<CompositionItem, { type: 'note' }>;

export function ScoreEditorPanel({
  project,
  selectedNoteIndex,
  onChangeSelected,
}: ScoreEditorPanelProps) {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const noteIndices: number[] = [];
  project.compositionItems.forEach((it, idx) => {
    if (it.type === 'note') noteIndices.push(idx);
  });

  const tuningInfo = resolveTuning(project.instrument, project.tuning);

  const addFirstNote = () => {
    const starterMidi = tuningInfo.open[1] ?? 64;
    const beatMs = Math.round(60000 / Math.max(40, project.bpm || 112));
    const firstNote: NoteItem = {
      id: `n_${Date.now().toString(36)}`,
      type: 'note',
      midi: starterMidi,
      dur: 1,
      stringIdx: 0,
      fret: 0,
      tag: null,
      startMs: 0,
      endMs: beatMs,
    };
    updateActiveV13Project((p) => ({
      ...p,
      compositionItems: [...p.compositionItems, firstNote],
    }));
    onChangeSelected(0);
    v13AudioEngine.playNote(starterMidi, project.instrument, 0.4);
  };

  if (noteIndices.length === 0) {
    return (
      <GlassCard padding="md" style={styles.emptyCard}>
        <Text style={[styles.hint, { color: T.text2 }]}>
          ยังไม่มีโน้ตในเพลงนี้ กดปุ่มด้านล่างเพื่อเริ่มต้นเพิ่มโน้ตแรก
        </Text>
        <GlassButton
          variant="primary"
          size="md"
          label="+ เพิ่มโน้ตแรก"
          onPress={addFirstNote}
        />
      </GlassCard>
    );
  }

  if (selectedNoteIndex === null || selectedNoteIndex < 0 || selectedNoteIndex >= noteIndices.length) {
    return (
      <GlassCard padding="md">
        <Text style={[styles.hint, { color: T.text2 }]}>
          แตะที่เลขเฟรตบนแท็บสากล หรือแตะช่องในตารางโน้ตไทย 8 ห้อง เพื่อฟังเสียงและแก้ไขโน้ต
        </Text>
      </GlassCard>
    );
  }

  const rawIdx = noteIndices[selectedNoteIndex];
  const note = project.compositionItems[rawIdx] as NoteItem;
  const doMidi = doMidiForKey(project.musicalKey) ?? 60;
  const thaiLabel = noteToThai(note.midi, doMidi, 'thai');
  const maxStrings = project.instrument === 'guitar' ? 6 : 3;
  const activeStringIdx = note.stringIdx ?? 0;
  const openMidi = tuningInfo.open[activeStringIdx + 1];
  const currentFret =
    typeof note.fret === 'number'
      ? note.fret
      : typeof openMidi === 'number'
        ? note.midi - openMidi
        : 0;
  const isOutOfRange = currentFret < 0 || currentFret > tuningInfo.maxFret;

  const mutateNote = (patch: Partial<NoteItem>) => {
    updateActiveV13Project((p) => {
      const next = [...p.compositionItems];
      const cur = next[rawIdx];
      if (cur && cur.type === 'note') {
        const updated: NoteItem = { ...cur, ...patch };
        if ((patch.midi !== undefined || patch.stringIdx !== undefined) && patch.fret === undefined) {
          const tInfo = resolveTuning(p.instrument, p.tuning);
          const sIdx = updated.stringIdx ?? 0;
          const sOpen = tInfo.open[sIdx + 1];
          if (typeof sOpen === 'number') {
            updated.fret = updated.midi - sOpen;
          } else {
            updated.fret = undefined;
          }
        }
        next[rawIdx] = updated;
        if (patch.midi !== undefined) {
          v13AudioEngine.playNote(updated.midi, p.instrument, 0.4);
        }
      }
      return { ...p, compositionItems: next };
    });
  };

  const deleteNote = () => {
    updateActiveV13Project((p) => ({
      ...p,
      compositionItems: p.compositionItems.filter((_, i) => i !== rawIdx),
    }));
    onChangeSelected(null);
  };

  const insertAfter = () => {
    const newNote: NoteItem = {
      id: `n_${Date.now().toString(36)}`,
      type: 'note',
      midi: note.midi,
      dur: note.dur,
      stringIdx: note.stringIdx,
      fret: note.fret,
      tag: null,
    };
    updateActiveV13Project((p) => {
      const next = [...p.compositionItems];
      next.splice(rawIdx + 1, 0, newNote);
      return { ...p, compositionItems: next };
    });
    onChangeSelected(selectedNoteIndex + 1);
  };

  return (
    <GlassCard padding="md" tone="accent" style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.titleGroup}>
          <GlassBadge label={`โน้ต #${selectedNoteIndex + 1}`} tone="accent" />
          <Text style={[styles.noteTitle, { color: T.text }]}>
            {`${thaiLabel} (MIDI ${note.midi} · เฟรต ${currentFret})`}
          </Text>
          {isOutOfRange ? (
            <GlassBadge
              label={
                currentFret < 0
                  ? `ต่ำกว่าสายเปล่า (${currentFret})`
                  : `เกินเฟรต ${tuningInfo.maxFret} (${currentFret})`
              }
              tone="warn"
            />
          ) : null}
        </View>
        <View style={styles.actions}>
          <GlassButton
            variant="secondary"
            size="sm"
            label="ฟัง"
            onPress={() => v13AudioEngine.playNote(note.midi, project.instrument, 0.45)}
          />
          <GlassButton variant="secondary" size="sm" label="+ แทรก" onPress={insertAfter} />
          <GlassButton variant="danger" size="sm" label="ลบ" onPress={deleteNote} />
        </View>
      </View>

      {/* Pitch & Duration */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>ระดับเสียง</Text>
        <GlassButton variant="ghost" size="sm" label="-1" onPress={() => mutateNote({ midi: Math.max(36, note.midi - 1) })} />
        <GlassButton variant="ghost" size="sm" label="+1" onPress={() => mutateNote({ midi: Math.min(96, note.midi + 1) })} />
        <GlassButton variant="ghost" size="sm" label="-12" onPress={() => mutateNote({ midi: Math.max(36, note.midi - 12) })} />
        <GlassButton variant="ghost" size="sm" label="+12" onPress={() => mutateNote({ midi: Math.min(96, note.midi + 12) })} />
      </View>

      {/* String selector */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>สาย</Text>
        {Array.from({ length: maxStrings }).map((_, idx) => (
          <GlassPill
            key={`s-${idx}`}
            label={`สาย ${idx + 1}`}
            active={(note.stringIdx ?? 0) === idx}
            onPress={() => mutateNote({ stringIdx: idx })}
          />
        ))}
      </View>

      {/* Techniques */}
      <View style={styles.controlRow}>
        <Text style={[styles.label, { color: T.text2 }]}>เทคนิค</Text>
        <GlassPill label="H" active={note.tag === 'h'} onPress={() => mutateNote({ tag: note.tag === 'h' ? null : 'h' })} />
        <GlassPill label="P" active={note.tag === 'p'} onPress={() => mutateNote({ tag: note.tag === 'p' ? null : 'p' })} />
        <GlassPill label="~" active={note.tag === '~'} onPress={() => mutateNote({ tag: note.tag === '~' ? null : '~' })} />
        <GlassPill label="Slide" active={Boolean(note.slide)} onPress={() => mutateNote({ slide: !note.slide })} />
        <GlassPill label="Accent >" active={Boolean(note.accent)} onPress={() => mutateNote({ accent: !note.accent })} />
        <GlassPill label="กรอพิณ" active={Boolean(note.tremolo)} onPress={() => mutateNote({ tremolo: !note.tremolo })} />
      </View>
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
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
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
    fontWeight: '600',
    minWidth: 56,
  },
});
