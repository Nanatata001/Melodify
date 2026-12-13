/**
 * Melody Studio v1.3 — Studio Workspace Tab (app/src/app/(tabs)/studio.tsx)
 *
 * Combines:
 * - Frosted Glass Cassette Tape Deck
 * - Reference Video Dock (expo-video synced to playhead)
 * - Multi-Layer Waveform Timeline (Mute/Solo/Delete layer, move clip, trim/stretch, A-B loop)
 * - Audio / Video Import via expo-document-picker + In-Place Clip Transcription Modal
 */
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Screen } from '@/components/ui/primitives';
import { GlassBadge, GlassButton, GlassCard } from '@/components/v13/glass/primitives';
import { CassetteDeck } from '@/components/v13/studio/cassette-deck';
import { StudioTimeline } from '@/components/v13/studio/studio-timeline';
import { TranscribeClipModal } from '@/components/v13/studio/transcribe-clip-modal';
import { VideoDock } from '@/components/v13/studio/video-dock';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { persistV13Media } from '@/lib/v13/storage';
import {
  addV13Clip,
  addV13Layer,
  getActiveV13Project,
  redoV13,
  undoV13,
  updateActiveV13Project,
  useV13Store,
} from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { StudioClip } from '@/types/v13';

export default function StudioScreen() {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const { width: windowWidth } = useWindowDimensions();
  const isNarrow = windowWidth < 640;

  const project = useV13Store((s) => getActiveV13Project(s));
  const selectedLayerId = useV13Store((s) => s.ui.selectedLayerId);
  const canUndo = useV13Store((s) => s.undoStack.length > 0);
  const canRedo = useV13Store((s) => s.redoStack.length > 0);

  const [transcribeClip, setTranscribeClip] = useState<StudioClip | null>(null);
  const [transcribeModalSeq, setTranscribeModalSeq] = useState(0);
  const [rollbackLayerId, setRollbackLayerId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const openTranscribeModal = (clip: StudioClip | null, layerIdForRollback: string | null) => {
    setRollbackLayerId(layerIdForRollback);
    setTranscribeModalSeq((n) => n + 1);
    setTranscribeClip(clip);
  };

  if (!project) {
    return (
      <Screen hasNav widthPreset="list">
        <GlassCard padding="xl">
          <Text style={{ color: T.text }}>ยังไม่มีโปรเจกต์ที่เลือก กรุณาเลือกจากหน้าหลัก</Text>
        </GlassCard>
      </Screen>
    );
  }

  const pickAudioIntoStudio = async (andTranscribe: boolean) => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/*', 'video/*'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      const mediaId = `med_${Date.now().toString(36)}`;
      const storedUri = await persistV13Media(mediaId, asset.uri, asset.name);
      const { peaks, duration } = await v13AudioEngine.decodePeaks(storedUri, 64);

      let targetLayerId = selectedLayerId ?? project.layers[0]?.id ?? null;
      let createdLayerId: string | null = null;
      if (!targetLayerId || andTranscribe) {
        const created = addV13Layer({ name: asset.name.replace(/\.[^.]+$/, '') });
        if (created) {
          targetLayerId = created.id;
          createdLayerId = created.id;
        }
      }
      if (!targetLayerId) return;

      const clip = addV13Clip(targetLayerId, {
        name: asset.name,
        startSec: 0,
        duration: duration > 0 ? duration : 20,
        trimStart: 0,
        gain: 1,
        stretchRate: 1,
        fadeIn: false,
        fadeOut: false,
        mediaId,
        uri: storedUri,
        peaks,
        synthNotes: null,
      });

      updateActiveV13Project(
        (p) => ({
          ...p,
          sourceAudioUri: p.sourceAudioUri ?? storedUri,
          refVideo: asset.mimeType?.startsWith('video/')
            ? { type: 'local', mediaId, title: asset.name, uri: storedUri }
            : p.refVideo,
        }),
        { recordUndo: false },
      );

      if (andTranscribe) {
        openTranscribeModal(clip, createdLayerId);
      } else {
        setNotice(`เพิ่มคลิป "${asset.name}" ลงไทม์ไลน์แล้ว`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'นำเข้าไฟล์ไม่สำเร็จ');
    }
  };

  return (
    <Screen hasNav widthPreset="list">
      {/* Studio Action Bar */}
      <GlassCard padding="md" style={styles.topBar}>
        <View style={styles.topRow}>
          <Text style={[styles.heading, { color: T.text }]}>Melody Studio</Text>
          <View style={[styles.topActions, isNarrow && styles.topActionsNarrow]}>
            <GlassButton
              variant="primary"
              size="sm"
              label="+ นำเข้าเสียง & ถอดโน้ต"
              onPress={() => void pickAudioIntoStudio(true)}
            />
            <GlassButton
              variant="secondary"
              size="sm"
              label="+ เพิ่มคลิปเสียง/วิดีโอ"
              onPress={() => void pickAudioIntoStudio(false)}
            />
            <GlassButton variant="ghost" size="sm" label="ย้อนกลับ" disabled={!canUndo} onPress={undoV13} />
            <GlassButton variant="ghost" size="sm" label="ทำซ้ำ" disabled={!canRedo} onPress={redoV13} />
          </View>
        </View>
        {notice ? <GlassBadge label={notice} tone="ok" /> : null}
      </GlassCard>

      {/* Cassette Tape Deck */}
      <CassetteDeck />

      {/* Reference Video Dock */}
      <VideoDock refVideo={project.refVideo} hidden={project.videoHidden} />

      {/* Multi-Layer Timeline */}
      <StudioTimeline
        project={project}
        onRequestTranscribeClip={(clip) => {
          openTranscribeModal(clip, null);
        }}
      />

      {/* In-Place Clip Transcription Modal */}
      <TranscribeClipModal
        key={transcribeModalSeq}
        visible={Boolean(transcribeClip)}
        clip={transcribeClip}
        rollbackLayerId={rollbackLayerId}
        onClose={() => {
          setTranscribeClip(null);
          setRollbackLayerId(null);
        }}
        onCompleted={() => {
          setNotice('ถอดโน้ตสำเร็จ! อัปเดตหน้าโน้ตแล้ว');
          router.navigate('/score' as never);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  topBar: {
    width: '100%',
    maxWidth: '100%',
    gap: V13_SPACE.xs,
  },
  topRow: {
    width: '100%',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    flexShrink: 1,
    gap: V13_SPACE.xs,
  },
  heading: {
    fontSize: 18,
    fontWeight: '800',
  },
  topActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    maxWidth: '100%',
    flexShrink: 1,
    gap: 6,
  },
  topActionsNarrow: {
    width: '100%',
  },
});
