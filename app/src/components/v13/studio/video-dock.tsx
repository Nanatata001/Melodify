/**
 * Melody Studio v1.3 — Reference Video Dock (`expo-video`)
 *
 * Syncs play/pause/rate with Studio transport and persists `videoHidden` on the project.
 */
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { GlassButton, GlassCard } from '@/components/v13/glass/primitives';
import { updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_RADIUS, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { RefVideo } from '@/types/v13';

export interface VideoDockProps {
  refVideo: RefVideo | null;
  hidden?: boolean;
}

function LocalVideoPlayer({ uri, playing, speed }: { uri: string; playing: boolean; speed: number }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });

  useEffect(() => {
    Reflect.set(player, 'playbackRate', speed);
    if (playing) player.play();
    else player.pause();
  }, [player, playing, speed]);

  return <VideoView player={player} style={styles.video} nativeControls />;
}

export function VideoDock({ refVideo, hidden }: VideoDockProps) {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const transport = useV13Store((s) => s.transport);

  if (!refVideo) return null;

  const toggleHidden = () => {
    updateActiveV13Project((p) => ({ ...p, videoHidden: !p.videoHidden }), { recordUndo: false });
  };

  if (hidden) {
    return (
      <View style={styles.collapsedRow}>
        <GlassButton
          variant="ghost"
          size="sm"
          label={`แสดงวิดีโออ้างอิง (${refVideo.title})`}
          onPress={toggleHidden}
        />
      </View>
    );
  }

  return (
    <GlassCard padding="sm" style={styles.dock}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={[styles.title, { color: T.text }]}>
          {`วิดีโออ้างอิง: ${refVideo.title}`}
        </Text>
        <GlassButton variant="ghost" size="sm" label="ซ่อนวิดีโอ" onPress={toggleHidden} />
      </View>

      {refVideo.type === 'local' && refVideo.uri ? (
        <LocalVideoPlayer
          uri={refVideo.uri}
          playing={transport.playing}
          speed={transport.speed}
        />
      ) : (
        <View style={[styles.linkBox, { backgroundColor: T.bgDeep, borderColor: T.border }]}>
          <Text style={[styles.linkText, { color: T.text2 }]}>
            {refVideo.type === 'link' ? `${refVideo.platform}: ${refVideo.url}` : 'ยังไม่มีไฟล์วิดีโอ'}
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
    fontWeight: '700',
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
    fontSize: 12,
  },
});
