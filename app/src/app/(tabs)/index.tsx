import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/primitives';
import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassModal,
  GlassPill,
} from '@/components/v13/glass/primitives';
import { useLayout } from '@/hooks/use-layout';
import { LANG_OPTIONS, useI18n } from '@/lib/v13/i18n';
import {
  createV13Project,
  deleteV13Project,
  selectV13Project,
  setV13ActiveTab,
  useV13Store,
} from '@/state/v13-store';
import { useStore } from '@/state/store';
import { listColumns } from '@/theme/layout';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { StudioInstrument, StudioProject } from '@/types/v13';

const INSTRUMENT_LABEL: Record<StudioInstrument, string> = {
  phin: 'พิณ 3 สาย',
  guitar: 'กีตาร์ 6 สาย',
  piano: 'เปียโน',
  khaen: 'แคน',
  ranat: 'ระนาด',
};

function formatRelativeDate(ts: number): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'เมื่อสักครู่';
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม. ที่แล้ว`;
  return `${Math.floor(diffHr / 24)} วันที่แล้ว`;
}

export default function Home() {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;
  const { contentWidth } = useLayout({ hasNav: true });
  const cols = listColumns(contentWidth);
  const { lang, t, setLang } = useI18n();

  const user = useStore((s) => s.user);
  const v13Projects = useV13Store((s) => s.projects);
  const activeProjectId = useV13Store((s) => s.activeProjectId);

  const [pendingDelete, setPendingDelete] = useState<StudioProject | null>(null);
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [blankInstrument, setBlankInstrument] = useState<'phin' | 'guitar'>('phin');

  const sortedProjects = useMemo(
    () => [...v13Projects].sort((a, b) => b.updatedAt - a.updatedAt),
    [v13Projects],
  );

  const openQuickSource = (source: 'file' | 'record' | 'youtube') => {
    router.push({ pathname: '/new', params: { source } });
  };

  const createBlankScore = () => {
    const isGuitar = blankInstrument === 'guitar';
    createV13Project({
      title: isGuitar ? 'ลายกีตาร์ใหม่' : 'ลายพิณใหม่',
      instrument: blankInstrument,
      strings: isGuitar ? 6 : 3,
      tuning: isGuitar ? 'standard' : 'yai',
      lai: isGuitar ? undefined : 'yai',
      musicalKey: isGuitar ? 'C_major' : 'phin_pentatonic',
      compositionItems: [],
    });
    setV13ActiveTab('score');
    router.navigate('/score' as never);
  };

  const openProjectInStudio = (proj: StudioProject) => {
    selectV13Project(proj.id);
    setV13ActiveTab('studio');
    router.navigate('/studio' as never);
  };

  const openProjectInScore = (proj: StudioProject) => {
    selectV13Project(proj.id);
    setV13ActiveTab('score');
    router.navigate('/score' as never);
  };

  const cardWidth = cols === 1 ? '100%' : cols === 2 ? '48.5%' : '31.8%';

  return (
    <Screen hasNav widthPreset={cols > 1 ? 'list' : 'read'}>
      {/* Hero Header (Melody Studio v1.3 Glass) */}
      <GlassCard elevated padding="xl" style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View style={styles.heroTitleBlock}>
            <View style={styles.brandRow}>
              <GlassBadge label="MELODY STUDIO v1.3" tone="accent" />
              <GlassPill
                label={LANG_OPTIONS.find((o) => o.code === lang)?.short ?? 'ไทย'}
                onPress={() => setLangModalOpen(true)}
                accessibilityLabel={t('homeLangLabel')}
              />
            </View>
            <Text style={[styles.heroTitle, { color: T.text }]}>
              {user ? `สวัสดี ${user.name}` : 'Melody Studio'}
            </Text>
            <Text style={[styles.heroSub, { color: T.text2 }]}>
              ถอดลายพิณและกีตาร์เป็นแท็บสากล + โน้ตไทย 8 ห้อง พร้อมสตูดิโอฝึกซ้อมหลายเลเยอร์
            </Text>
          </View>
        </View>

        <View style={styles.quickHeaderRow}>
          <Text style={[styles.sectionKicker, { color: T.text3 }]}>
            {t('homeQuickStart')}
          </Text>
          <View style={styles.instToggleRow}>
            <GlassPill
              label="พิณ 3 สาย"
              active={blankInstrument === 'phin'}
              onPress={() => setBlankInstrument('phin')}
            />
            <GlassPill
              label="กีตาร์ 6 สาย"
              active={blankInstrument === 'guitar'}
              onPress={() => setBlankInstrument('guitar')}
            />
          </View>
        </View>
        <View style={styles.quickGrid}>
          <View style={styles.quickItem}>
            <GlassButton
              variant="primary"
              size="md"
              fullWidth
              label={t('homeImportAudio')}
              icon={<Icon name="file" size={16} color={T.accentInk} />}
              onPress={() => openQuickSource('file')}
            />
          </View>
          <View style={styles.quickItem}>
            <GlassButton
              variant="secondary"
              size="md"
              fullWidth
              label={t('homeRecord')}
              icon={<Icon name="mic" size={16} color={T.text} />}
              onPress={() => openQuickSource('record')}
            />
          </View>
          <View style={styles.quickItem}>
            <GlassButton
              variant="secondary"
              size="md"
              fullWidth
              label={t('homeYouTube')}
              icon={<Icon name="play" size={16} color={T.text} />}
              onPress={() => openQuickSource('youtube')}
            />
          </View>
          <View style={styles.quickItem}>
            <GlassButton
              variant="ghost"
              size="md"
              fullWidth
              label={t('homeBlankScore')}
              icon={<Icon name="pen" size={16} color={T.text2} />}
              onPress={createBlankScore}
            />
          </View>
        </View>
      </GlassCard>

      {/* Projects Section Header */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: T.text }]}>
          {t('homeProjects')}
        </Text>
        <GlassBadge
          label={`${sortedProjects.length} ${t('homeProjectCount')}`}
          tone="neutral"
        />
      </View>

      {/* Responsive 1-3 Column Project Cards Grid */}
      {sortedProjects.length === 0 ? (
        <GlassCard padding="xl" style={styles.emptyCard}>
          <Text style={[styles.emptyTitle, { color: T.text }]}>{t('homeNoProjects')}</Text>
          <Text style={[styles.emptyHint, { color: T.text2 }]}>{t('homeEmptyHint')}</Text>
        </GlassCard>
      ) : (
        <View style={styles.projectGrid}>
          {sortedProjects.map((proj) => {
            const isActive = proj.id === activeProjectId;
            const noteCount = proj.compositionItems.filter((it) => it.type === 'note').length;
            const instLabel = INSTRUMENT_LABEL[proj.instrument] ?? proj.instrument;
            return (
              <GlassCard
                key={proj.id}
                padding="lg"
                tone={isActive ? 'accent' : 'neutral'}
                style={[styles.projectCard, { width: cardWidth }]}
              >
                <View style={styles.cardHeader}>
                  <View style={styles.badgeRow}>
                    <GlassBadge label={instLabel} tone={isActive ? 'accent' : 'neutral'} />
                    {isActive ? <GlassBadge label={t('homeActive')} tone="ok" /> : null}
                  </View>
                  <Text style={[styles.cardTime, { color: T.text3 }]}>
                    {formatRelativeDate(proj.updatedAt)}
                  </Text>
                </View>

                <Text numberOfLines={1} style={[styles.cardTitle, { color: T.text }]}>
                  {proj.title}
                </Text>

                <Text numberOfLines={1} style={[styles.cardMeta, { color: T.text2 }]}>
                  {`${proj.bpm > 0 ? `${proj.bpm} BPM` : 'Free-Time'} · ${proj.layers.length} เลเยอร์ · ${noteCount} โน้ต`}
                </Text>

                <View style={styles.cardActions}>
                  <View style={styles.cardActionFlex}>
                    <GlassButton
                      variant="primary"
                      size="sm"
                      fullWidth
                      label="สตูดิโอ"
                      onPress={() => openProjectInStudio(proj)}
                    />
                  </View>
                  <View style={styles.cardActionFlex}>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      fullWidth
                      label="เปิดโน้ต"
                      onPress={() => openProjectInScore(proj)}
                    />
                  </View>
                  <GlassButton
                    variant="danger"
                    size="sm"
                    label={t('btnDelete')}
                    onPress={() => setPendingDelete(proj)}
                  />
                </View>
              </GlassCard>
            );
          })}
        </View>
      )}

      {/* Delete Project Confirmation Modal */}
      <GlassModal
        visible={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        title={t('homeDeleteTitle')}
      >
        <Text style={[styles.modalBody, { color: T.text2 }]}>
          {pendingDelete ? `${pendingDelete.title} — ${t('homeDeleteBody')}` : ''}
        </Text>
        <View style={styles.modalActions}>
          <View style={styles.cardActionFlex}>
            <GlassButton
              variant="ghost"
              size="md"
              fullWidth
              label="ยกเลิก"
              onPress={() => setPendingDelete(null)}
            />
          </View>
          <View style={styles.cardActionFlex}>
            <GlassButton
              variant="danger"
              size="md"
              fullWidth
              label={t('btnDelete')}
              onPress={() => {
                if (pendingDelete) deleteV13Project(pendingDelete.id);
                setPendingDelete(null);
              }}
            />
          </View>
        </View>
      </GlassModal>

      {/* Language Picker Modal */}
      <GlassModal
        visible={langModalOpen}
        onClose={() => setLangModalOpen(false)}
        title={t('homeLangLabel')}
      >
        <View style={styles.langGrid}>
          {LANG_OPTIONS.map((opt) => (
            <GlassPill
              key={opt.code}
              label={opt.label}
              active={lang === opt.code}
              onPress={() => {
                setLang(opt.code);
                setLangModalOpen(false);
              }}
            />
          ))}
        </View>
      </GlassModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    gap: V13_SPACE.md,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: V13_SPACE.md,
  },
  heroTitleBlock: {
    flex: 1,
    gap: V13_SPACE.xs,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: V13_SPACE.sm,
    marginBottom: V13_SPACE.xs,
  },
  heroTitle: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  heroSub: {
    fontSize: 14,
    lineHeight: 20,
  },
  sectionKicker: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: V13_SPACE.xs,
  },
  quickHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: V13_SPACE.xs,
    marginTop: V13_SPACE.xs,
  },
  instToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: V13_SPACE.xs,
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: V13_SPACE.sm,
  },
  quickItem: {
    flexGrow: 1,
    flexBasis: 140,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: V13_SPACE.lg,
    marginBottom: V13_SPACE.sm,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  projectGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: V13_SPACE.md,
  },
  projectCard: {
    gap: V13_SPACE.sm,
    justifyContent: 'space-between',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: V13_SPACE.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: V13_SPACE.xs,
    flexShrink: 1,
  },
  cardTime: {
    fontSize: 11,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 2,
  },
  cardMeta: {
    fontSize: 12,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: V13_SPACE.xs,
    marginTop: V13_SPACE.sm,
  },
  cardActionFlex: {
    flex: 1,
  },
  emptyCard: {
    alignItems: 'center',
    gap: V13_SPACE.xs,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  emptyHint: {
    fontSize: 13,
    textAlign: 'center',
  },
  modalBody: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: V13_SPACE.md,
  },
  modalActions: {
    flexDirection: 'row',
    gap: V13_SPACE.sm,
  },
  langGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: V13_SPACE.sm,
  },
});
