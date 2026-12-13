/**
 * Melody Studio v1.3 — Default Real Audio Playback Bar for Score View
 *
 * Includes:
 * - Play / Pause + Stop
 * - Speed selector (0.5x .. 1.25x)
 * - Offset (ms) stepper (-200..+200 ms) for intro-silence playhead sync
 * - A-B Loop toggle & range adjustment
 * - Audio source switch: ต้นฉบับ (original) / เสียงแยก (separated) / สังเคราะห์ (synth)
 */
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import {
  getActiveV13Project,
  patchV13Transport,
  useV13Store,
} from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { AudioSourceMode } from '@/types/v13';

const SPEEDS = [0.5, 0.75, 1.0, 1.25] as const;

const SOURCE_LABELS: { id: AudioSourceMode; label: string }[] = [
  { id: 'original', label: 'เสียงต้นฉบับ' },
  { id: 'separated', label: 'เสียงแยกพิณ' },
  { id: 'synth', label: 'เสียงสังเคราะห์' },
];

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export function ScorePlaybackBar() {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const transport = useV13Store((s) => s.transport);
  const project = useV13Store((s) => getActiveV13Project(s));

  useEffect(() => {
    return v13AudioEngine.onTimeUpdate((sec) => {
      patchV13Transport({ currentTimeSec: sec });
    });
  }, []);

  const resolvedUri =
    transport.audioSource === 'separated'
      ? project?.separatedAudioUri ?? project?.sourceAudioUri ?? null
      : transport.audioSource === 'original'
        ? project?.sourceAudioUri ?? project?.layers[0]?.clips[0]?.uri ?? null
        : null;

  const togglePlay = async () => {
    if (transport.playing) {
      v13AudioEngine.stop();
      patchV13Transport({ playing: false });
      return;
    }

    if (resolvedUri) {
      patchV13Transport({ playing: true });
      await v13AudioEngine.play({
        uri: resolvedUri,
        startSec: transport.loopOn ? transport.loopA : transport.currentTimeSec,
        speed: transport.speed,
        masterVol: transport.masterVol,
        loopOn: transport.loopOn,
        loopA: transport.loopA,
        loopB: transport.loopB,
        onEnded: () => patchV13Transport({ playing: false }),
      });
    } else if (project && project.compositionItems.length > 0) {
      // Audition notes sequentially with built-in Phin/Guitar synth
      const firstNote = project.compositionItems.find((it) => it.type === 'note');
      if (firstNote && firstNote.type === 'note') {
        v13AudioEngine.playNote(firstNote.midi, project.instrument, 0.5);
      }
      patchV13Transport({ playing: false });
    }
  };

  const stopPlayback = () => {
    v13AudioEngine.stop();
    patchV13Transport({ playing: false, currentTimeSec: 0 });
  };

  const adjustOffset = (deltaMs: number) => {
    const next = Math.max(-500, Math.min(500, transport.offsetMs + deltaMs));
    patchV13Transport({ offsetMs: next });
  };

  const toggleLoop = () => {
    const nextOn = !transport.loopOn;
    v13AudioEngine.setLoop(nextOn, transport.loopA, transport.loopB);
    patchV13Transport({ loopOn: nextOn });
  };

  return (
    <GlassCard padding="md" style={styles.bar}>
      {/* Row 1: Primary Transport + Clock + Source */}
      <View style={styles.row}>
        <GlassButton
          variant="primary"
          size="sm"
          label={transport.playing ? 'หยุดชั่วคราว' : 'เล่นเสียงจริง'}
          onPress={() => void togglePlay()}
        />
        <GlassButton variant="ghost" size="sm" label="รีเซ็ต" onPress={stopPlayback} />
        <GlassBadge label={formatClock(transport.currentTimeSec)} tone="accent" />

        <View style={styles.pillGroup}>
          {SOURCE_LABELS.map((src) => (
            <GlassPill
              key={src.id}
              label={src.label}
              active={transport.audioSource === src.id}
              onPress={() => patchV13Transport({ audioSource: src.id })}
            />
          ))}
        </View>
      </View>

      {/* Row 2: Speed (0.5x..1.25x) + Offset (ms) + A-B Loop */}
      <View style={styles.row}>
        <View style={styles.group}>
          <Text style={[styles.label, { color: T.text2 }]}>ความเร็ว</Text>
          {SPEEDS.map((sp) => (
            <GlassPill
              key={sp}
              label={`${sp}×`}
              active={Math.abs(transport.speed - sp) < 0.01}
              onPress={() => {
                v13AudioEngine.setSpeed(sp);
                patchV13Transport({ speed: sp });
              }}
            />
          ))}
        </View>

        <View style={styles.group}>
          <Text style={[styles.label, { color: T.text2 }]}>ซิงค์ Offset</Text>
          <GlassButton variant="ghost" size="sm" label="-20ms" onPress={() => adjustOffset(-20)} />
          <GlassBadge
            label={`${transport.offsetMs >= 0 ? '+' : ''}${transport.offsetMs} ms`}
            tone={transport.offsetMs === 0 ? 'neutral' : 'warn'}
          />
          <GlassButton variant="ghost" size="sm" label="+20ms" onPress={() => adjustOffset(20)} />
        </View>

        <View style={styles.group}>
          <GlassPill
            label={transport.loopOn ? `วน A–B (${transport.loopA}s–${transport.loopB}s)` : 'วนท่อน A–B'}
            active={transport.loopOn}
            onPress={toggleLoop}
          />
          {transport.loopOn ? (
            <>
              <GlassButton
                variant="ghost"
                size="sm"
                label="ตั้ง A"
                onPress={() => {
                  const a = Math.floor(transport.currentTimeSec);
                  v13AudioEngine.setLoop(true, a, Math.max(a + 2, transport.loopB));
                  patchV13Transport({ loopA: a, loopB: Math.max(a + 2, transport.loopB) });
                }}
              />
              <GlassButton
                variant="ghost"
                size="sm"
                label="ตั้ง B"
                onPress={() => {
                  const b = Math.max(transport.loopA + 1, Math.ceil(transport.currentTimeSec || transport.loopA + 4));
                  v13AudioEngine.setLoop(true, transport.loopA, b);
                  patchV13Transport({ loopB: b });
                }}
              />
            </>
          ) : null}
        </View>
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: V13_SPACE.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: V13_SPACE.xs,
  },
  pillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginLeft: 'auto',
  },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginRight: V13_SPACE.sm,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
});
