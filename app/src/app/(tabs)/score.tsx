/**
 * Melody Studio v1.3 — Score Workspace Tab (app/src/app/(tabs)/score.tsx)
 *
 * Top-down hierarchy matching the user's approved v1.3 layout:
 * 1. Header bar (editable title, Guitar Pro vs TAB+Thai toggle, Undo/Redo, Tab Guide)
 * 2. Default Real Audio Playback Bar (speed 0.5x..1.25x, Offset ms, A-B Loop, source switch)
 * 3. Section 1 (Top): Standard Guitar Pro TAB Engraving (crisp white paper / black ink)
 * 4. Section 2: Standard 8-Room Thai Solfège Table (clickable cells + playhead sync)
 * 5. Section 3: Note Inspector (edit pitch/string/techniques while preserving chords)
 * 6. Section 4: Compact Note-Chip Strip (maxHeight: 132)
 */
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Screen } from '@/components/ui/primitives';
import {
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { ScoreEditorPanel } from '@/components/v13/score/score-editor-panel';
import { ScorePlaybackBar } from '@/components/v13/score/score-playback-bar';
import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { TabGuideModal } from '@/components/v13/score/tab-guide-modal';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import {
  getActiveV13Project,
  patchV13Ui,
  redoV13,
  undoV13,
  updateActiveV13Project,
  useV13Store,
} from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_RADIUS, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';

export default function ScoreScreen() {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const project = useV13Store((s) => getActiveV13Project(s));
  const transport = useV13Store((s) => s.transport);
  const ui = useV13Store((s) => s.ui);
  const canUndo = useV13Store((s) => s.undoStack.length > 0);
  const canRedo = useV13Store((s) => s.redoStack.length > 0);

  const [selectedNoteIdx, setSelectedNoteIdx] = useState<number | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const sheet = useMemo(() => {
    if (!project) return null;
    return compositionItemsToSheet(project.compositionItems, {
      bpm: project.bpm,
      instrument: project.instrument,
      tuning: project.tuning,
      strings: project.strings,
      musicalKey: project.musicalKey,
    });
  }, [project]);

  if (!project || !sheet) {
    return (
      <Screen hasNav widthPreset="list">
        <GlassCard padding="xl">
          <Text style={{ color: T.text }}>ยังไม่มีโปรเจกต์ที่เลือก กรุณาเลือกหรือสร้างโปรเจกต์จากหน้าหลัก</Text>
        </GlassCard>
      </Screen>
    );
  }

  const stringsCount = project.strings ?? (project.instrument === 'guitar' ? 6 : 3);

  const handleSelectNote = (noteIdx: number | null) => {
    setSelectedNoteIdx(noteIdx);
    if (noteIdx !== null) {
      const target = sheet.notes[noteIdx];
      if (target) {
        v13AudioEngine.playNote(target.midi, project.instrument, 0.4);
      }
    }
  };

  const handleAddFirstNote = () => {
    const tuningInfo = resolveTuning(project.instrument, project.tuning);
    const starterMidi = tuningInfo.open[1] ?? 64;
    const beatMs = Math.round(60000 / Math.max(40, project.bpm || 112));
    updateActiveV13Project((p) => ({
      ...p,
      compositionItems: [
        ...p.compositionItems,
        {
          id: `n_${Date.now().toString(36)}`,
          type: 'note',
          midi: starterMidi,
          dur: 1,
          stringIdx: 0,
          fret: 0,
          tag: null,
          startMs: 0,
          endMs: beatMs,
        },
      ],
    }));
    setSelectedNoteIdx(0);
    v13AudioEngine.playNote(starterMidi, project.instrument, 0.4);
  };

  return (
    <Screen hasNav widthPreset="list">
      {/* Header & Controls */}
      <GlassCard padding="md" style={styles.headerCard}>
        <View style={styles.titleRow}>
          <TextInput
            value={project.title}
            onChangeText={(text) =>
              updateActiveV13Project((p) => ({ ...p, title: text }), { recordUndo: false })
            }
            placeholder="ชื่อเพลง / ลายพิณ"
            placeholderTextColor={T.text3}
            style={[
              styles.titleInput,
              { color: T.text, borderColor: T.border, backgroundColor: T.glass2 },
            ]}
          />
          <View style={styles.headerButtons}>
            <GlassButton variant="ghost" size="sm" label="ย้อนกลับ" disabled={!canUndo} onPress={undoV13} />
            <GlassButton variant="ghost" size="sm" label="ทำซ้ำ" disabled={!canRedo} onPress={redoV13} />
            <GlassButton variant="secondary" size="sm" label="คู่มืออ่านแท็บ" onPress={() => setGuideOpen(true)} />
          </View>
        </View>

        <View style={styles.toggleRow}>
          <GlassPill
            label="แท็บสากลล้วน (Guitar Pro)"
            active={ui.tabDisplayMode === 'tab_only'}
            onPress={() => patchV13Ui({ tabDisplayMode: 'tab_only' })}
          />
          <GlassPill
            label="แท็บ + โน้ตไทย"
            active={ui.tabDisplayMode === 'tab_thai'}
            onPress={() => patchV13Ui({ tabDisplayMode: 'tab_thai' })}
          />
          <GlassPill
            label={ui.scoreMode === 'paper' ? 'โหมดหน้ากระดาษ A4' : 'โหมดแก้ไข'}
            active={ui.scoreMode === 'paper'}
            onPress={() =>
              patchV13Ui({ scoreMode: ui.scoreMode === 'paper' ? 'edit' : 'paper' })
            }
          />
        </View>
      </GlassCard>

      {/* Default Real Audio Playback Bar */}
      <ScorePlaybackBar />

      {/* Section 1 (Top): Standard Guitar Pro TAB Engraving */}
      <TabEngraving
        sheet={sheet}
        items={project.compositionItems}
        stringsCount={stringsCount}
        displayMode={ui.tabDisplayMode}
        currentTimeSec={transport.currentTimeSec}
        offsetMs={transport.offsetMs}
        selectedNoteIndex={selectedNoteIdx}
        onSelectNote={handleSelectNote}
      />

      {/* Section 2: Standard 8-Room Thai Notation Table */}
      <Thai8RoomTable
        sheet={sheet}
        currentTimeSec={transport.currentTimeSec}
        offsetMs={transport.offsetMs}
        selectedNoteIndex={selectedNoteIdx}
        onPressCell={(noteIdx) => handleSelectNote(noteIdx)}
      />

      {/* Section 3: Note Inspector (shown in edit mode) */}
      {ui.scoreMode === 'edit' ? (
        <ScoreEditorPanel
          project={project}
          selectedNoteIndex={selectedNoteIdx}
          onChangeSelected={setSelectedNoteIdx}
        />
      ) : null}

      {/* Section 4: Compact Note-Chip Strip (maxHeight: 132 so it never pushes TAB off screen) */}
      <GlassCard padding="sm">
        <Text style={[styles.chipHeading, { color: T.text2 }]}>
          {`ลำดับโน้ตทั้งหมด (${sheet.notes.length} ตัว)`}
        </Text>
        <ScrollView style={styles.chipScroll} contentContainerStyle={styles.chipWrap}>
          {sheet.notes.length === 0 ? (
            <GlassButton
              variant="primary"
              size="sm"
              label="+ เพิ่มโน้ตแรก"
              onPress={handleAddFirstNote}
            />
          ) : (
            sheet.notes.map((n) => (
              <GlassPill
                key={`chip-${n.index}`}
                label={`${n.thai} (${n.fret ?? 0})`}
                active={selectedNoteIdx === n.index}
                onPress={() => handleSelectNote(n.index)}
              />
            ))
          )}
        </ScrollView>
      </GlassCard>

      <TabGuideModal
        visible={guideOpen}
        onClose={() => setGuideOpen(false)}
        stringsCount={stringsCount}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerCard: {
    gap: V13_SPACE.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: V13_SPACE.sm,
  },
  titleInput: {
    flex: 1,
    minWidth: 180,
    minHeight: 44,
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: V13_SPACE.md,
    paddingVertical: V13_SPACE.sm,
    borderRadius: V13_RADIUS.sm,
    borderWidth: 1,
  },
  headerButtons: {
    flexDirection: 'row',
    gap: 6,
  },
  toggleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chipHeading: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  chipScroll: {
    maxHeight: 132,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
});
