/**
 * Melody Studio v1.3 — Frosted Glass Cassette Tape Deck Widget
 *
 * Ported from web/src/v13/cassette-deck.ts:
 * - Displays active tape title, BPM, instrument, and dual cassette reels
 * - Disables tape switching when projects.length <= 1 (prevents empty-switch bug)
 * - Controls Studio playback and master volume (allowing mute = 0)
 */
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
  selectV13Project,
  useV13Store,
} from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_RADIUS, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';

export function CassetteDeck() {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const projects = useV13Store((s) => s.projects);
  const project = useV13Store((s) => getActiveV13Project(s));
  const transport = useV13Store((s) => s.transport);

  if (!project) return null;

  const currentIdx = projects.findIndex((p) => p.id === project.id);
  const canSwitchTape = projects.length > 1;

  const switchTape = (delta: -1 | 1) => {
    if (!canSwitchTape) return;
    const nextIdx = (currentIdx + delta + projects.length) % projects.length;
    selectV13Project(projects[nextIdx].id);
  };

  const toggleStudioPlay = async () => {
    if (transport.playing) {
      v13AudioEngine.stop();
      patchV13Transport({ playing: false });
      return;
    }
    const playableUri =
      project.layers.flatMap((l) => (l.muted ? [] : l.clips)).find((c) => c.uri)?.uri ??
      project.sourceAudioUri;

    if (!playableUri) return;
    patchV13Transport({ playing: true });
    await v13AudioEngine.play({
      uri: playableUri,
      startSec: transport.currentTimeSec,
      speed: transport.speed,
      masterVol: transport.masterVol,
      loopOn: transport.loopOn,
      loopA: transport.loopA,
      loopB: transport.loopB,
      onEnded: () => patchV13Transport({ playing: false }),
    });
  };

  const toggleMuteMaster = () => {
    const nextVol = transport.masterVol > 0 ? 0 : 0.82;
    v13AudioEngine.setMasterVolume(nextVol);
    patchV13Transport({ masterVol: nextVol });
  };

  return (
    <GlassCard elevated padding="md" style={styles.deck}>
      <View style={styles.cassetteFace}>
        <View style={styles.tapeHeader}>
          <GlassBadge label={`TAPE ${currentIdx + 1}/${projects.length}`} tone="accent" />
          <Text numberOfLines={1} style={[styles.tapeTitle, { color: T.text }]}>
            {project.title}
          </Text>
          <GlassBadge label={project.bpm > 0 ? `${project.bpm} BPM` : 'Free-Time'} tone="neutral" />
        </View>

        <View style={[styles.reelWindow, { backgroundColor: T.bgDeep, borderColor: T.border }]}>
          <View style={[styles.reel, { borderColor: transport.playing ? T.accent : T.borderStrong }]}>
            <View style={[styles.reelHub, { backgroundColor: T.accent }]} />
          </View>
          <Text style={[styles.clockText, { color: T.accent }]}>
            {`${transport.currentTimeSec.toFixed(1)}s · ${transport.speed.toFixed(2)}×`}
          </Text>
          <View style={[styles.reel, { borderColor: transport.playing ? T.accent : T.borderStrong }]}>
            <View style={[styles.reelHub, { backgroundColor: T.accent }]} />
          </View>
        </View>
      </View>

      <View style={styles.controlsRow}>
        <GlassButton
          variant="primary"
          size="sm"
          label={transport.playing ? 'หยุด' : 'เล่นสตูดิโอ'}
          onPress={() => void toggleStudioPlay()}
        />
        <GlassButton
          variant="ghost"
          size="sm"
          label="รีเซ็ต"
          onPress={() => {
            v13AudioEngine.stop();
            patchV13Transport({ playing: false, currentTimeSec: 0 });
          }}
        />
        <GlassPill
          label={transport.masterVol === 0 ? 'ปิดเสียง (0%)' : `เสียง ${Math.round(transport.masterVol * 100)}%`}
          active={transport.masterVol === 0}
          onPress={toggleMuteMaster}
        />
        {canSwitchTape ? (
          <View style={styles.tapeSwitch}>
            <GlassButton variant="secondary" size="sm" label="◀ เทปก่อน" onPress={() => switchTape(-1)} />
            <GlassButton variant="secondary" size="sm" label="เทปถัดไป ▶" onPress={() => switchTape(1)} />
          </View>
        ) : null}
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  deck: {
    gap: V13_SPACE.sm,
  },
  cassetteFace: {
    gap: V13_SPACE.xs,
  },
  tapeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: V13_SPACE.xs,
  },
  tapeTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  reelWindow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: V13_SPACE.sm,
    borderRadius: V13_RADIUS.md,
    borderWidth: 1,
  },
  reel: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reelHub: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  clockText: {
    fontSize: 14,
    fontWeight: '700',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  tapeSwitch: {
    flexDirection: 'row',
    gap: 6,
    marginLeft: 'auto',
  },
});
