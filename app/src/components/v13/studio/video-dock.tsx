/**
 * Melody Studio v1.3 — Reference Video Dock (`expo-video`)
 *
 * Syncs play/pause/rate with Studio transport and persists `videoHidden` on the project.
 */
import { useEvent, useEventListener } from 'expo';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/v13/glass/primitives';
import { restoreAudio } from '@/lib/audio-store';
import { getV13State, patchV13Transport, updateActiveV13Project, useV13StoreLive } from '@/state/v13-store';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_RADIUS, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { RefVideo } from '@/types/v13';

export interface VideoDockProps {
  refVideo: RefVideo | null;
  hidden?: boolean;
  videoOnly?: boolean;
  /** picture height; default 190 */
  height?: number;
}

function LocalVideoPlayer({ uri, videoOnly, offset, height }: { uri: string; videoOnly: boolean; offset: number; height?: number }) {
  const { playing, speed, currentTimeSec, masterVol } = useV13StoreLive((s) => s.transport);
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    p.timeUpdateEventInterval = 0.1;
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const ready = status === 'readyToPlay';
  const target = ready ? Math.min(Math.max(0, currentTimeSec + offset), player.duration) : 0;
  const shouldPlay = ready && playing && target < player.duration;

  useEffect(() => {
    Reflect.set(player, 'playbackRate', speed);
    Reflect.set(player, 'muted', !videoOnly);
    Reflect.set(player, 'volume', masterVol);
  }, [player, speed, masterVol, videoOnly]);

  useEffect(() => {
    if (!ready) return;
    // The transport ticks during playback. Seek on a jump or meaningful drift.
    const tolerance = shouldPlay ? 0.2 : 0.01;
    if (Math.abs(player.currentTime - target) > tolerance) Reflect.set(player, 'currentTime', target);
  }, [player, ready, shouldPlay, target]);

  useEffect(() => {
    if (shouldPlay) player.play();
    else {
      player.pause();
      if (ready && videoOnly && playing) patchV13Transport({ playing: false });
    }
  }, [player, playing, ready, shouldPlay, videoOnly]);

  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const transport = getV13State().transport;
    if (!videoOnly || !transport.playing || !player.playing) return;
    const sec = currentTime - offset;
    const looped = transport.loopOn && transport.loopB > transport.loopA && sec >= transport.loopB;
    if (looped) Reflect.set(player, 'currentTime', transport.loopA + offset);
    patchV13Transport({ currentTimeSec: looped ? transport.loopA : Math.max(0, sec) });
  });
  useEventListener(player, 'playToEnd', () => {
    if (videoOnly) patchV13Transport({ playing: false, currentTimeSec: 0 });
  });
  useEventListener(player, 'statusChange', ({ status: nextStatus }) => {
    if (videoOnly && nextStatus === 'error') patchV13Transport({ playing: false });
  });

  return <VideoView player={player} style={[styles.video, height ? { height } : null]} nativeControls={false} contentFit="contain" playsInline />;
}

function LocalVideo({ video, videoOnly, color, height }: {
  video: Extract<RefVideo, { type: 'local' }>;
  videoOnly: boolean;
  color: string;
  height?: number;
}) {
  const { t } = useI18n();
  const [restoredUri, setRestoredUri] = useState<string | null | undefined>();
  const needsRestore = Platform.OS === 'web' && !video.uri;

  useEffect(() => {
    if (!needsRestore) return;
    let active = true;
    let blobUrl: string | null = null;
    void restoreAudio(video.mediaId, null).then((uri) => {
      if (!active && uri) URL.revokeObjectURL(uri);
      if (!active) return;
      blobUrl = uri;
      setRestoredUri(uri);
    });
    return () => {
      active = false;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [needsRestore, video.mediaId]);

  const uri = video.uri ?? restoredUri;
  const missing = !uri && (!needsRestore || restoredUri === null);
  const playing = useV13StoreLive((s) => s.transport.playing);
  useEffect(() => {
    if (videoOnly && missing && playing) patchV13Transport({ playing: false });
  }, [missing, playing, videoOnly]);

  if (uri) return <LocalVideoPlayer uri={uri} videoOnly={videoOnly} offset={video.startSec ?? 0} height={height} />;
  if (needsRestore && restoredUri === undefined) return null;
  return <Text style={[styles.linkText, { color }]}>{t('videoMissing')}</Text>;
}

export function VideoDock({ refVideo, hidden, videoOnly = false, height }: VideoDockProps) {
  const { t } = useI18n();
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  if (!refVideo) return null;

  const toggleHidden = () => {
    if (!hidden && videoOnly && refVideo.type === 'local') patchV13Transport({ playing: false });
    updateActiveV13Project((p) => ({ ...p, videoHidden: !p.videoHidden }), { recordUndo: false });
  };

  if (hidden) {
    return (
      <View style={styles.collapsedRow}>
        <GlassButton
          variant="ghost"
          size="sm"
          label={`${t('upOpenRefVideo')} (${refVideo.title})`}
          onPress={toggleHidden}
        />
      </View>
    );
  }

  return (
    <GlassCard padding="sm" style={styles.dock}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={[styles.title, { color: T.text }]}>
          {`${t('refVideo')}: ${refVideo.title}`}
        </Text>
        <GlassButton variant="ghost" size="sm" label={t('upHideRefVideo')} onPress={toggleHidden} />
      </View>

      {refVideo.type === 'local' ? (
        <LocalVideo
          key={refVideo.mediaId}
          video={refVideo}
          videoOnly={videoOnly}
          color={T.text2}
          height={height}
        />
      ) : (
        <View style={[styles.linkBox, { backgroundColor: T.bgDeep, borderColor: T.border }]}>
          <Text style={[styles.linkText, { color: T.text2 }]}>
            {`${refVideo.platform}: ${refVideo.url}`}
          </Text>
        </View>
      )}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  collapsedRow: {
    alignItems: 'flex-start',
  },
  dock: {
    gap: V13_SPACE.xs,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: V13_SPACE.xs,
  },
  title: {
    flex: 1,
    fontSize: 13,
    fontFamily: F.bold,
  },
  video: {
    width: '100%',
    height: 190,
    borderRadius: V13_RADIUS.sm,
    backgroundColor: '#000',
  },
  linkBox: {
    padding: V13_SPACE.md,
    borderRadius: V13_RADIUS.sm,
    borderWidth: 1,
  },
  linkText: {
    fontFamily: F.regular,
    fontSize: 12,
  },
});
