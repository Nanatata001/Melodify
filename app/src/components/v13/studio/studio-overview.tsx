import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { getV13State, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioProject } from '@/types/v13';

import { studioEnd } from './studio-math';
import { studioPointerX } from './studio-ui';

/** Whole-song minimap; importing lives in the Files panel (studio-files.tsx). */
export function StudioOverview({ project, compact, onSeek }: {
  project: StudioProject; compact: boolean; onSeek: (sec: number) => void;
}) {
  const { t } = useI18n();
  const [strip, setStrip] = useState({ x: 0, width: 1 });
  const duration = Math.max(16, studioEnd(project));
  return (
    <View style={[styles.row, compact && styles.column]}>
      <Pressable accessibilityRole="adjustable" accessibilityLabel={t('minimapLabel')}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const delta = e.nativeEvent.actionName === 'increment' ? 2 : -2;
          onSeek(Math.max(0, Math.min(duration, getV13State().transport.currentTimeSec + delta)));
        }}
        onPress={(e) => onSeek(Math.max(0, Math.min(duration, (studioPointerX(e) - strip.x) / strip.width * duration)))}
        style={[styles.minimap, compact && styles.touch]}>
        <Text pointerEvents="none" style={styles.caption}>{t('minimapLabel')}</Text>
        <View pointerEvents="none" style={styles.strip}
          onLayout={(e) => setStrip({ x: e.nativeEvent.layout.x, width: Math.max(1, e.nativeEvent.layout.width) })}>
          {project.layers.flatMap((layer) => layer.clips.map((clip) => (
            <View key={clip.id} style={[styles.miniclip, {
              left: `${clip.startSec / duration * 100}%`, width: `${clip.duration / duration * 100}%`,
            }]} />
          )))}
          <MiniPlayhead duration={duration} />
        </View>
      </Pressable>
    </View>
  );
}

function MiniPlayhead({ duration }: { duration: number }) {
  const time = useV13Store((s) => s.transport.currentTimeSec);
  return <View style={[styles.playhead, { left: `${Math.min(99.9, time / duration * 100)}%` }]} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  column: { flexDirection: 'column' },
  minimap: {
    flex: 1, minHeight: 34, borderRadius: 10, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass1, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  caption: { color: T.text3, fontFamily: F.regular, fontSize: 11.5 },
  strip: {
    flex: 1, height: 20, backgroundColor: T.bgDeep, borderRadius: 6, borderWidth: 1,
    borderColor: T.border, overflow: 'hidden',
  },
  miniclip: {
    position: 'absolute', top: 4, height: 10, borderRadius: 3,
    backgroundColor: '#d4a8575c', borderWidth: 1, borderColor: T.accentBorder,
  },
  playhead: { position: 'absolute', width: 2, top: 0, bottom: 0, backgroundColor: T.accent },
  touch: { minHeight: 44, flexGrow: 0 },
});
