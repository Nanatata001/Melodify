import { useI18n } from '@/lib/v13/i18n';
import { VideoView, type VideoPlayer } from 'expo-video';
import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import { fmtTime } from '@/lib/music';
import { C, R, S, shadow2 } from '@/theme/tokens';

/** Tallest the frame may grow, so a vertical phone clip does not push the range ruler off screen. */
const MAX_H = 360;
const PLAY = 64;
/** Dark ink (C.ink) at partial opacity: chips and the progress track sit on top of the picture. */
const SCRIM = 'rgba(23,23,43,0.62)';
const TRACK = 'rgba(255,255,255,0.28)';

export type VideoStatus = 'idle' | 'loading' | 'readyToPlay' | 'error';

export type VideoPreviewProps = {
  player: VideoPlayer;
  /** width / height of the clip; 16:9 until the file reports its real size */
  aspect: number;
  status: VideoStatus;
  playing: boolean;
  /** current position in seconds */
  now: number;
  /** the selected range in seconds */
  sel: [number, number];
  onToggle: () => void;
};

/** The picked video clip, in the app's purple theme: tap to play the selected range. */
export function VideoPreview({ player, aspect, status, playing, now, sel, onToggle }: VideoPreviewProps) {
  const { t } = useI18n();
  const [w, setW] = useState(0);
  const [a, b] = sel;
  // Fill the card width; when that would be too tall (vertical phone clips), shrink and centre it.
  const height = w > 0 ? Math.min(MAX_H, w / aspect) : 0;
  const width = height ? Math.min(w, height * aspect) : 0;
  const progress = b > a ? Math.max(0, Math.min(1, (now - a) / (b - a))) : 0;
  const loading = status === 'loading' || status === 'idle';

  return (
    <View style={styles.slot} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
      {height ? (
        <View style={[styles.frame, { width, height }]}>
          <VideoView player={player} style={styles.video} nativeControls={false} contentFit="contain" playsInline />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? t('videoStop') : t('videoPlayRange', { a: fmtTime(a), b: fmtTime(b) })}
            accessibilityState={{ busy: loading, disabled: loading }}
            disabled={loading}
            onPress={onToggle}
            style={({ pressed }) => [StyleSheet.absoluteFill, styles.overlay, pressed && styles.pressed]}>
            <View style={[styles.chip, styles.topLeft]}>
              <Icon name="video" size={16} color={C.onPrimary} />
              <T v="label" color={C.onPrimary} numberOfLines={1}>{loading ? t('videoLoading') : t('videoRange', { a: fmtTime(a), b: fmtTime(b) })}</T>
            </View>
            {playing ? null : (
              <View style={[styles.play, loading && styles.playLoading]}>
                <Icon name="play" size={28} color={C.onPrimary} strokeWidth={2.2} />
              </View>
            )}
            <View style={styles.bottom} pointerEvents="none">
              <View style={styles.chip}>
                <T v="num" color={C.onPrimary}>{fmtTime(now)}</T>
              </View>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${progress * 100}%` }]} />
              </View>
            </View>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { width: '100%', alignItems: 'center' },
  frame: { borderRadius: R.lg, overflow: 'hidden', backgroundColor: C.ink },
  // Explicit size: on web the style lands on the <video> element, which ignores inset-only sizing.
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  overlay: { alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: 'rgba(23,23,43,0.12)' },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: S.xs, paddingHorizontal: S.sm, paddingVertical: 2,
    borderRadius: R.pill, backgroundColor: SCRIM,
  },
  topLeft: { position: 'absolute', top: S.md, left: S.md, maxWidth: '88%' },
  play: {
    width: PLAY, height: PLAY, borderRadius: PLAY / 2, backgroundColor: C.primary,
    alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)', ...shadow2,
  },
  playLoading: { opacity: 0.5 },
  bottom: { position: 'absolute', left: S.md, right: S.md, bottom: S.md, flexDirection: 'row', alignItems: 'center', gap: S.sm },
  track: { flex: 1, height: 4, borderRadius: R.pill, backgroundColor: TRACK, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: R.pill, backgroundColor: C.primary },
});
