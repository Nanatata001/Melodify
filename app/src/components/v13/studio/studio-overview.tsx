import { createElement, useState, type DragEvent, type ReactElement } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassButton } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { isTouchDevice } from '@/theme/layout';
import { getV13State, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioProject } from '@/types/v13';

import { studioEnd } from './studio-math';
import { studioPointerX } from './studio-ui';

function wrapDrop(child: ReactElement, busy: boolean, onDrop: (files: File[]) => void, setDragging: (on: boolean) => void) {
  if (Platform.OS !== 'web') return child;
  return createElement('div', {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
      setDragging(!busy);
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) return;
      setDragging(false);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragging(false);
      if (!busy) onDrop(Array.from(e.dataTransfer.files));
    },
  }, child);
}

/** Large first-run drop zone shown instead of the timeline while the project has no clips. */
export function StudioEmptyZone({ compact, busy, onPick, onDrop }: {
  compact: boolean; busy: boolean; onPick: () => void; onDrop: (files: File[]) => void;
}) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  return wrapDrop(
    <View style={[styles.empty, compact && styles.emptyCompact, dragging && styles.dragging]}>
      <Icon name="upload" size={compact ? 32 : 40} color={T.accent} />
      <Text accessibilityRole="header" style={styles.emptyTitle}>{t('studioEmptyTitle', 'เริ่มจากเสียงของคุณ')}</Text>
      <Text style={styles.emptySub}>{isTouchDevice() ? t('studioEmptySubTouch') : t('studioEmptySub', 'ลากไฟล์เสียง/วิดีโอมาวาง หรือกดเลือกไฟล์')}</Text>
      <View style={styles.emptyActions}>
        <GlassButton label={t('studioEmptyPick', 'เลือกไฟล์')} variant="primary" disabled={busy} onPress={onPick} />
      </View>
    </View>, busy, onDrop, setDragging);
}

export function StudioOverview({ project, compact, busy, hideDrop, onSeek, onPick, onDrop }: {
  project: StudioProject; compact: boolean; busy: boolean; hideDrop?: boolean;
  onSeek: (sec: number) => void; onPick: () => void; onDrop: (files: File[]) => void;
}) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const [strip, setStrip] = useState({ x: 0, width: 1 });
  const duration = Math.max(16, studioEnd(project));
  const dropText = t(isTouchDevice() ? 'dropzoneTextTouch' : 'dropzoneText');
  const dropZone = (
    <Pressable accessibilityRole="button" accessibilityLabel={dropText}
      accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onPick}
      style={({ pressed }) => [styles.drop, compact && styles.touch, (dragging || pressed) && styles.dragging]}>
      <Text style={styles.dropText}>↥  {dropText}</Text>
    </Pressable>
  );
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
      {hideDrop ? null : wrapDrop(dropZone, busy, onDrop, setDragging)}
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
  drop: {
    minHeight: 34, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: T.borderStrong,
    backgroundColor: T.glass1, paddingHorizontal: 12, paddingVertical: 5, justifyContent: 'center',
  },
  touch: { minHeight: 44, flexGrow: 0 },
  dragging: { borderColor: T.accent, backgroundColor: T.accentSoft },
  empty: {
    minHeight: 260, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: T.borderStrong,
    backgroundColor: T.glass1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24,
  },
  emptyCompact: { minHeight: 220, padding: 16 },
  emptyTitle: { color: T.text, fontFamily: F.bold, fontSize: 20, textAlign: 'center' },
  emptySub: { color: T.text2, fontFamily: F.regular, fontSize: 13.5, textAlign: 'center' },
  emptyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6, justifyContent: 'center' },
  dropText: { color: T.text2, fontFamily: F.regular, fontSize: 12 },
});
