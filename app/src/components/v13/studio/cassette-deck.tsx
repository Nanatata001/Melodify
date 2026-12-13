/**
 * Melody Studio v1.3 — Frosted Glass Cassette Tape Deck Widget
 *
 * Ported from web/src/v13/cassette-deck.ts:
 * - Displays active tape title, BPM, instrument, and dual cassette reels
 * - Disables tape switching when projects.length <= 1 (prevents empty-switch bug)
 * - Controls Studio playback and master volume (allowing mute = 0)
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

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

  const [playNotice, setPlayNotice] = useState<{ projectId: string; text: string } | null>(null);

  const webCtxRef = useRef<AudioContext | null>(null);
  const bufferCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const multiSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const multiMasterGainRef = useRef<GainNode | null>(null);
  const multiTickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopMultiTrack = useCallback(() => {
    if (multiTickRef.current) {
      clearInterval(multiTickRef.current);
      multiTickRef.current = null;
    }
    for (const src of multiSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        /* already stopped */
      }
    }
    multiSourcesRef.current = [];
    if (multiMasterGainRef.current) {
      try {
        multiMasterGainRef.current.disconnect();
      } catch {
        /* ignore */
      }
      multiMasterGainRef.current = null;
    }
  }, []);

  // Subscribe to v13AudioEngine time ticks so Cassette Deck clock and timeline needle stay live.
  useEffect(() => {
    return v13AudioEngine.onTimeUpdate((sec) => {
      patchV13Transport({ currentTimeSec: sec });
    });
  }, []);

  // Keep multi-track master gain synced with transport.masterVol.
  useEffect(() => {
    if (multiMasterGainRef.current) {
      multiMasterGainRef.current.gain.value = transport.masterVol;
    }
  }, [transport.masterVol]);

  // Stop multi-track nodes if transport stops externally (e.g. Reset or project switch).
  useEffect(() => {
    if (!transport.playing) {
      stopMultiTrack();
    }
  }, [transport.playing, stopMultiTrack]);

  // Clean up audio on unmount.
  useEffect(() => () => stopMultiTrack(), [stopMultiTrack]);

  if (!project) return null;

  const currentIdx = projects.findIndex((p) => p.id === project.id);
  const canSwitchTape = projects.length > 1;

  const switchTape = (delta: -1 | 1) => {
    if (!canSwitchTape) return;
    v13AudioEngine.stop();
    stopMultiTrack();
    patchV13Transport({ playing: false, currentTimeSec: 0 });
    const nextIdx = (currentIdx + delta + projects.length) % projects.length;
    selectV13Project(projects[nextIdx].id);
  };

  const startWebMultiTrack = async (
    clips: {
      uri: string;
      startSec: number;
      duration: number;
      trimStart: number;
      gain: number;
      stretchRate: number;
    }[],
    fromSec: number,
  ) => {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return false;
    if (!webCtxRef.current) webCtxRef.current = new Ctor();
    const ctx = webCtxRef.current;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const decoded = await Promise.all(
      clips.map(async (item) => {
        try {
          let buf = bufferCacheRef.current.get(item.uri);
          if (!buf) {
            const res = await fetch(item.uri);
            if (!res.ok) return null;
            const ab = await res.arrayBuffer();
            buf = await ctx.decodeAudioData(ab);
            bufferCacheRef.current.set(item.uri, buf);
          }
          return { ...item, buf };
        } catch {
          return null;
        }
      }),
    );

    const ready = decoded.filter((d): d is NonNullable<typeof d> => d !== null);
    if (!ready.length) return false;

    stopMultiTrack();
    const masterGain = ctx.createGain();
    masterGain.gain.value = transport.masterVol;
    masterGain.connect(ctx.destination);
    multiMasterGainRef.current = masterGain;

    const speed = transport.speed || 1;
    const baseCtxTime = ctx.currentTime;
    let maxEndSec = fromSec;

    for (const item of ready) {
      const clipEnd = item.startSec + item.duration;
      if (clipEnd > maxEndSec) maxEndSec = clipEnd;
      if (clipEnd <= fromSec) continue;

      const offsetInTimeline = Math.max(0, fromSec - item.startSec);
      const whenOffset = Math.max(0, item.startSec - fromSec) / speed;
      const stretch = Number.isFinite(item.stretchRate) && item.stretchRate > 0 ? item.stretchRate : 1;
      const bufferOffset = Math.min(
        Math.max(0, item.buf.duration - 0.05),
        (item.trimStart || 0) + offsetInTimeline * stretch,
      );
      const bufferDuration = Math.max(
        0.05,
        Math.min(item.buf.duration - bufferOffset, (item.duration - offsetInTimeline) * stretch),
      );

      const src = ctx.createBufferSource();
      src.buffer = item.buf;
      src.playbackRate.value = speed * stretch;

      const clipGain = ctx.createGain();
      clipGain.gain.value = Math.max(0, Math.min(2, item.gain));
      src.connect(clipGain);
      clipGain.connect(masterGain);

      src.start(baseCtxTime + whenOffset, bufferOffset, bufferDuration);
      multiSourcesRef.current.push(src);
    }

    patchV13Transport({ playing: true, currentTimeSec: fromSec });
    multiTickRef.current = setInterval(() => {
      const elapsed = (ctx.currentTime - baseCtxTime) * speed;
      const sec = Math.max(0, fromSec + elapsed);

      if (transport.loopOn && transport.loopB > transport.loopA && sec >= transport.loopB) {
        stopMultiTrack();
        void startWebMultiTrack(clips, transport.loopA);
        return;
      }
      if (sec >= maxEndSec) {
        stopMultiTrack();
        patchV13Transport({ playing: false });
        return;
      }
      patchV13Transport({ currentTimeSec: sec });
    }, 33);

    return true;
  };

  const toggleStudioPlay = async () => {
    if (transport.playing) {
      v13AudioEngine.stop();
      stopMultiTrack();
      patchV13Transport({ playing: false });
      return;
    }

    setPlayNotice(null);

    const anySolo = project.layers.some((l) => l.solo);
    const audibleLayers = project.layers.filter((l) => (anySolo ? l.solo && !l.muted : !l.muted));
    const audibleClips = audibleLayers.flatMap((layer) =>
      layer.clips
        .filter((c): c is typeof c & { uri: string } => Boolean(c.uri) && !c.silenced)
        .map((clip) => ({
          uri: clip.uri,
          startSec: clip.startSec,
          duration: clip.duration,
          trimStart: clip.trimStart,
          gain: (clip.gain ?? 1) * (layer.volume ?? 1),
          stretchRate: clip.stretchRate ?? 1,
        })),
    );

    const totalClips = project.layers.reduce((n, l) => n + l.clips.length, 0);

    if (audibleClips.length === 0) {
      if (totalClips === 0 && project.sourceAudioUri) {
        patchV13Transport({ playing: true });
        await v13AudioEngine.play({
          uri: project.sourceAudioUri,
          startSec: transport.currentTimeSec,
          speed: transport.speed,
          masterVol: transport.masterVol,
          loopOn: transport.loopOn,
          loopA: transport.loopA,
          loopB: transport.loopB,
          onEnded: () => patchV13Transport({ playing: false }),
        });
        return;
      }
      setPlayNotice({
        projectId: project.id,
        text:
          totalClips > 0
            ? 'ไม่มีคลิปที่เปิดเสียงอยู่ (ตรวจสอบ Mute / Solo)'
            : 'ยังไม่มีคลิปเสียงในไทม์ไลน์ กรุณานำเข้าหรือเพิ่มคลิปเสียงก่อนเล่น',
      });
      return;
    }

    const canUseSingleEngine =
      Platform.OS !== 'web' ||
      (audibleClips.length === 1 &&
        audibleClips[0].startSec === 0 &&
        audibleClips[0].stretchRate === 1 &&
        audibleClips[0].gain === 1);

    if (canUseSingleEngine) {
      patchV13Transport({ playing: true });
      await v13AudioEngine.play({
        uri: audibleClips[0].uri,
        startSec: transport.currentTimeSec,
        speed: transport.speed,
        masterVol: transport.masterVol,
        loopOn: transport.loopOn,
        loopA: transport.loopA,
        loopB: transport.loopB,
        onEnded: () => patchV13Transport({ playing: false }),
      });
      return;
    }

    const ok = await startWebMultiTrack(audibleClips, transport.currentTimeSec);
    if (!ok) {
      patchV13Transport({ playing: false });
      setPlayNotice({ projectId: project.id, text: 'ไม่สามารถโหลดไฟล์เสียงสำหรับเล่นได้' });
    }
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
            setPlayNotice(null);
            v13AudioEngine.stop();
            stopMultiTrack();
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
      {playNotice && playNotice.projectId === project.id ? (
        <GlassBadge label={playNotice.text} tone="warn" />
      ) : null}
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
