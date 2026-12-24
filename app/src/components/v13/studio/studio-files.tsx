import { createElement, useState, type DragEvent, type ReactElement } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { Icon } from '@/components/ui/icon';
import { GlassButton } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { isTouchDevice } from '@/theme/layout';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioMedia, StudioProject } from '@/types/v13';

import { studioMediaList, timecode } from './studio-math';
import { StudioButton, studioStyles } from './studio-ui';

/** dataTransfer type for a Files-panel item dragged onto a track (see StudioTimeline's drop handler). */
export const MEDIA_DRAG_TYPE = 'application/x-melodify-media';

/** Web drop zone for files from the computer; elsewhere just the child. */
export function dropTarget(child: ReactElement, busy: boolean, onDrop: (files: File[]) => void, setDragging: (on: boolean) => void) {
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

/** Like Audition's Files panel: imported files wait here and are dragged onto a track (or placed with +). */
export function StudioFiles({ project, compact, busy, onImport, onDropFiles, onPlace, onRemove }: {
  project: StudioProject; compact: boolean; busy: boolean;
  onImport: () => void; onDropFiles: (files: File[]) => void;
  onPlace: (item: StudioMedia) => void; onRemove: (item: StudioMedia) => void;
}) {
  const { t } = useI18n();
  const [dragging, setDragging] = useState(false);
  const files = studioMediaList(project);
  const uses = new Map<string, number>();
  for (const layer of project.layers) {
    for (const clip of layer.clips) if (clip.mediaId) uses.set(clip.mediaId, (uses.get(clip.mediaId) ?? 0) + 1);
  }
  const web = Platform.OS === 'web' && !isTouchDevice();

  return dropTarget(
    <View style={[studioStyles.panel, styles.panel, dragging && styles.dragging]}>
      <View style={styles.head}>
        <Icon name="upload" size={16} color={T.accent} />
        <Text accessibilityRole="header" style={styles.title}>{t('studioFilesTitle')}</Text>
        <Text style={studioStyles.mono}>{files.length}</Text>
        <Text numberOfLines={1} style={styles.hint}>{web ? t('studioFilesHint') : t('studioFilesHintTouch')}</Text>
        <GlassButton label={t('studioFilesImport')} variant="primary" disabled={busy} onPress={onImport} />
      </View>
      {files.length === 0 ? (
        <Text style={styles.empty}>{t(web ? 'studioFilesEmpty' : 'studioEmptySubTouch')}</Text>
      ) : (
        <ScrollView style={[styles.list, compact && styles.listCompact]} nestedScrollEnabled>
          {files.map((item) => (
            <FileRow key={item.id} item={item} uses={uses.get(item.id) ?? 0} busy={busy}
              onPlace={() => onPlace(item)} onRemove={() => onRemove(item)} />
          ))}
        </ScrollView>
      )}
    </View>, busy, onDropFiles, setDragging);
}

function FileRow({ item, uses, busy, onPlace, onRemove }: {
  item: StudioMedia; uses: number; busy: boolean; onPlace: () => void; onRemove: () => void;
}) {
  const { t } = useI18n();
  const bars = 48;
  const row = (
    <View style={styles.row}>
      <Text style={styles.grip} aria-hidden>⠿</Text>
      <Svg width={bars * 2} height={18} pointerEvents="none">
        {Array.from({ length: bars }, (_, i) => {
          const from = Math.floor(i * item.peaks.length / bars);
          const peak = item.peaks.length
            ? Math.max(...item.peaks.slice(from, Math.max(from + 1, Math.floor((i + 1) * item.peaks.length / bars)))) : 0.2;
          const h = Math.max(2, peak * 16);
          return <Rect key={i} x={i * 2} y={(18 - h) / 2} width={1.4} height={h} fill={T.accent} opacity={0.8} />;
        })}
      </Svg>
      <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
      <Text style={studioStyles.mono}>{timecode(item.duration)}</Text>
      <Text style={[studioStyles.mono, styles.uses]}>{uses ? t('studioFilesUsed', { n: uses }) : '—'}</Text>
      <StudioButton small compact={false} label={`${t('studioFilesPlace')} · ${item.name}`} icon="+" disabled={busy} onPress={onPlace} />
      {uses === 0 && <StudioButton small compact={false} label={`${t('studioFilesRemove')} · ${item.name}`} icon="✕" onPress={onRemove} />}
    </View>
  );
  if (Platform.OS !== 'web') return row;
  return createElement('div', {
    draggable: true,
    title: item.name,
    style: { cursor: 'grab' },
    onDragStart: (e: DragEvent<HTMLDivElement>) => {
      e.dataTransfer.setData(MEDIA_DRAG_TYPE, item.id);
      e.dataTransfer.effectAllowed = 'copy';
    },
  }, row);
}

const styles = StyleSheet.create({
  panel: { gap: 8, padding: 10 },
  dragging: { borderColor: T.accent, backgroundColor: T.accentSoft },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { color: T.text, fontFamily: F.bold, fontSize: 14 },
  hint: { flex: 1, minWidth: 120, color: T.text3, fontFamily: F.regular, fontSize: 12 },
  empty: {
    color: T.text2, fontFamily: F.regular, fontSize: 12.5, textAlign: 'center', paddingVertical: 18,
    borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: T.borderStrong,
  },
  list: { maxHeight: 168 },
  listCompact: { maxHeight: 220 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 5,
    borderRadius: 8, borderWidth: 1, borderColor: T.border, backgroundColor: T.glass1, marginBottom: 4,
  },
  grip: { color: T.text3, fontSize: 13 },
  name: { flex: 1, minWidth: 0, color: T.text, fontFamily: F.semibold, fontSize: 12.5 },
  uses: { minWidth: 52, textAlign: 'right' },
});
