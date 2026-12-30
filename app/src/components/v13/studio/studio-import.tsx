import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { DropZone } from '@/components/source/drop-zone';
import { SourceTabs, type SourceTab } from '@/components/source/source-tabs';
import { Icon } from '@/components/ui/icon';
import { GlassButton, GlassModal } from '@/components/v13/glass/primitives';
import { useI18n } from '@/lib/v13/i18n';
import { useV13Store } from '@/state/v13-store';
import { isTouchDevice } from '@/theme/layout';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioMedia, StudioProject } from '@/types/v13';

import { reusableMedia, timecode } from './studio-math';
import { studioStyles } from './studio-ui';

const TABS: SourceTab<'new' | 'project'>[] = [
  { key: 'new', icon: 'upload', label: 'studioImportNew' },
  { key: 'project', icon: 'folder', label: 'studioImportReuse' },
];

/** The Files panel's import dialog: a new file, or one already uploaded to another project. */
export function StudioImport({ project, onClose, onPick, onDropFiles, onReuse }: {
  project: StudioProject; onClose: () => void; onPick: () => void;
  onDropFiles: (files: File[]) => void; onReuse: (item: StudioMedia, from: StudioProject) => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'new' | 'project'>('new');
  const [dragging, setDragging] = useState(false);
  const groups = reusableMedia(useV13Store((s) => s.projects), project);

  return (
    <GlassModal visible title={t('studioFilesImport')} onClose={onClose}>
      <SourceTabs tabs={TABS} label={t('studioFilesImport')} value={tab} onChange={setTab} />
      {tab === 'new' ? (
        <DropZone onDrop={onDropFiles} setDragging={setDragging}>
          <View style={[styles.drop, dragging && styles.dragging]}>
            <Icon name="upload" size={32} color={T.accent} />
            {Platform.OS === 'web' && !isTouchDevice() && <Text style={styles.hint}>{t('studioImportDropHint')}</Text>}
            <GlassButton label={t('uploadChooseAnAudioOrVideo')} variant="primary" onPress={onPick} />
          </View>
        </DropZone>
      ) : groups.length === 0 ? <Text style={[styles.drop, styles.hint]}>{t('studioImportNone')}</Text>
          : groups.map(({ from, items }) => (
            <View key={from.id} style={styles.group}>
              <Text accessibilityRole="header" numberOfLines={1} style={styles.project}>{from.title}</Text>
              {items.map((item) => (
                <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.name} · ${from.title}`}
                  onPress={() => onReuse(item, from)}
                  style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.row, (hovered || pressed) && styles.dragging]}>
                  <Icon name="music" size={16} color={T.accent} />
                  <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
                  <Text style={[studioStyles.mono, styles.time]}>{timecode(item.duration)}</Text>
                </Pressable>
              ))}
            </View>
          ))}
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  drop: {
    alignItems: 'center', gap: 12, padding: 20, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed',
    borderColor: T.borderStrong, backgroundColor: T.bgDeep,
  },
  dragging: { borderColor: T.accent, backgroundColor: T.accentSoft },
  hint: { color: T.text2, fontFamily: F.regular, fontSize: 13, textAlign: 'center' },
  group: { gap: 6 },
  project: { color: T.text2, fontFamily: F.semibold, fontSize: 13, marginTop: 4 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12,
    borderRadius: 10, borderWidth: 1, borderColor: T.border, backgroundColor: T.glass1,
  },
  name: { flex: 1, minWidth: 0, color: T.text, fontFamily: F.semibold, fontSize: 14 },
  time: { fontSize: 12 },
});
