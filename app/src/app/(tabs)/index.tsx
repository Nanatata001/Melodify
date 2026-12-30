import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { LegalLinks } from '@/components/account/legal';
import { Icon } from '@/components/ui/icon';
import { GlassButton, GlassCard, GlassModal } from '@/components/v13/glass/primitives';
import { HomeHero } from '@/components/v13/home/home-hero';
import { PROJECT_KEY_LABELS } from '@/components/v13/home/project-key';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { DATE_LOCALE, useI18n } from '@/lib/v13/i18n';
import { saveV13Workspace, UNDO_DELETE_MS } from '@/lib/v13/storage';
import { useStore } from '@/state/store';
import {
  createV13Project,
  deleteV13Project,
  getActiveV13Project,
  getV13State,
  isUntouchedStarter,
  patchV13Transport,
  patchV13Ui,
  selectV13Project,
  setV13Projects,
  setV13ActiveTab,
  useV13Store,
} from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { StudioProject, WorkspaceTab } from '@/types/v13';

// RN-web passes hovered to Pressable styles; the RN types leave it out.
type HoverState = { pressed: boolean; hovered?: boolean };

/** A delete and its undo do not wait for the save timer: a reload right after must show what the user chose. */
const saveNow = () => void saveV13Workspace().catch(() => undefined);

function goTo(tab: Exclude<WorkspaceTab, 'home'>) {
  setV13ActiveTab(tab);
  router.push(`/${tab}`);
}

export default function Home() {
  const { t, lang } = useI18n();
  const { width } = useWindowDimensions();
  const compact = width <= 768;
  const projectWidth = compact ? '100%' : width <= 960 ? '50%' : '33.3333%';
  const projects = useV13Store((s) => s.projects);
  const activeProjectId = useV13Store((s) => getActiveV13Project(s)?.id);
  const jobs = useStore((s) => s.jobs);
  const owner = useStore((s) => s.user?.email);
  const [pendingDelete, setPendingDelete] = useState<StudioProject | null>(null);
  const [undoable, setUndoable] = useState<{ project: StudioProject; index: number; owner?: string } | null>(null);
  // A delete is undone by the person who made it, not by the next one on this device.
  const undoOffered = undoable && undoable.owner === owner;
  useEffect(() => {
    if (!undoable) return;
    const id = setTimeout(() => setUndoable(null), UNDO_DELETE_MS);
    return () => clearTimeout(id);
  }, [undoable]);
  const restoreDeleted = () => {
    if (!undoable || !undoOffered) return;
    const list = getV13State().projects;
    if (!list.some((p) => p.id === undoable.project.id)) {
      // shortcut: if the last project was deleted, the auto-made starter stays beside the restored one.
      const next = [...list];
      next.splice(Math.min(undoable.index, next.length), 0, undoable.project);
      setV13Projects(next);
      saveNow();
    }
    setUndoable(null);
  };
  const recentProjects = useMemo(() => [...projects].sort((a, b) => b.updatedAt - a.updatedAt), [projects]);

  const playDemo = () => {
    const demo = getV13State().projects.find(isUntouchedStarter);
    if (demo) selectV13Project(demo.id);
    else createV13Project({ title: t('btnDemoPhin') });
    v13AudioEngine.stop();
    patchV13Transport({ audioSource: 'synth', currentTimeSec: 0, loopOn: false, playing: true });
    goTo('score');
  };

  const lastBlank = useRef(0);
  const startBlank = () => {
    // A double click is one new project.
    if (Date.now() - lastBlank.current < 800) return;
    lastBlank.current = Date.now();
    createV13Project({ title: t('uploadNewProject'), compositionItems: [] });
    patchV13Ui({ scoreMode: 'edit' });
    goTo('score');
  };

  const dateFmt = new Intl.DateTimeFormat(DATE_LOCALE[lang] ?? lang, { dateStyle: 'medium' });

  return (
    <View style={styles.scroll}>
    <ScrollView style={styles.scroll}>
      <View style={[styles.content, compact && styles.compactContent]}>
        <HomeHero compact={compact} onDemo={playDemo} />
        {jobs.map((job) => (
          <GlassCard key={job.sectionId} tone="accent" style={styles.job}>
            <Text style={[styles.featureDescription, styles.jobText]}>{t('homeJobRunning', { v1: job.title })}</Text>
            <GlassButton label={t('homeJobOpen')} size="sm" style={compact && styles.touchTarget}
              onPress={() => router.push(`/processing?sectionId=${job.sectionId}`)} />
          </GlassCard>
        ))}
        <View style={styles.projectsHeader}>
          <Text accessibilityRole="header" style={styles.featureTitle}>{t('recentProjects')}</Text>
          <GlassButton label={`+ ${t('uploadNewProject')}`} accessibilityLabel={t('uploadNewProject')} size="sm"
            style={[styles.compactButton, compact && styles.touchTarget]} onPress={startBlank} />
        </View>
        {recentProjects.length === 0 ? (
          <GlassCard>
            <Text style={styles.featureTitle}>{t('homeNoProjects')}</Text>
            <Text style={styles.featureDescription}>{t('homeEmptyHint')}</Text>
          </GlassCard>
        ) : (
          <View style={styles.projects}>
            {recentProjects.map((project) => {
              const active = project.id === activeProjectId;
              const notes = project.compositionItems.filter((item) => item.type === 'note').length;
              const guitar = project.instrument === 'guitar';
              const tint = guitar ? T.ok : T.accent;
              // The chip already says it is the key, so drop the "Key:" lead-in of the label.
              const key = t(PROJECT_KEY_LABELS[project.musicalKey], project.musicalKey).replace(/^[^:：]*[:：]\s*/, '');
              const stats: [string, string][] = [
                [String(notes), t('projectNotesUnit')],
                ...(project.bpm > 0 ? [[String(project.bpm), 'BPM'] as [string, string]] : []),
                [String(project.layers.length), t('projectLayersUnit')],
              ];
              return (
                // A Pressable only to track hover for the lift; the card's own buttons do the work.
                <Pressable key={project.id} accessible={false} focusable={false}
                  style={({ hovered }: HoverState) => [styles.projectCell, styles.lift, hovered && styles.lifted, { width: projectWidth }]}>
                  <GlassCard padding={14} radius={14} tone={active ? 'accent' : 'neutral'}
                    style={[styles.projectCard, active && styles.projectActive]}>
                    {/* Buttons sit in the head and foot rows so the facts get the full width and never wrap around them. */}
                    <View style={styles.projectHead}>
                      <View style={[styles.projectTile, { backgroundColor: guitar ? T.okSoft : T.accentSoft }]}>
                        <Icon name="music" size={18} color={tint} />
                      </View>
                      <View style={styles.projectName}>
                        <Text numberOfLines={2} style={styles.projectTitle}>{project.title}</Text>
                        <Text numberOfLines={1} style={[styles.projectKind, { color: tint }]}>{t(guitar ? 'guitar6' : 'phin3')}</Text>
                      </View>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${t('btnDelete')} ${project.title}`}
                        onPress={() => setPendingDelete(project)}
                        style={({ pressed }) => [styles.deleteButton, compact && styles.deleteTouch, pressed && styles.pressed]}>
                        <Icon name="trash" size={14} color={T.text2} />
                      </Pressable>
                    </View>
                    <View style={styles.projectStats}>
                      {stats.map(([value, unit]) => (
                        <Text key={unit} style={styles.projectStat}>
                          <Text style={styles.projectStatValue}>{value}</Text>{` ${unit}`}
                        </Text>
                      ))}
                      {project.bpm > 0 ? null : <Text style={styles.projectStat}>{t('freeTime')}</Text>}
                    </View>
                    <View style={[styles.projectKey, { borderColor: guitar ? 'rgba(107, 194, 140, 0.4)' : T.accentBorder }]}>
                      <Text numberOfLines={1} style={[styles.projectKeyText, { color: tint }]}>{key}</Text>
                    </View>
                    <View style={styles.projectFoot}>
                      <Text numberOfLines={1} style={styles.projectDate}>{t('homeEditedAt', { date: dateFmt.format(project.updatedAt) })}</Text>
                      <GlassButton label={t('btnOpen')} size="sm"
                        accessibilityLabel={`${t('btnOpen')} ${project.title}`}
                        style={[styles.compactButton, active && styles.activeButton, compact && styles.touchTarget]}
                        labelStyle={active ? styles.activeLabel : undefined}
                        onPress={() => {
                          if (!active) selectV13Project(project.id);
                          // Studio has nothing to show for a song that was written, not recorded.
                          goTo(notes && !project.layers.some(({ clips }) => clips.length) ? 'score' : 'studio');
                        }} />
                    </View>
                  </GlassCard>
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={styles.legal}><LegalLinks /></View>
      </View>

      <GlassModal testID="delete-panel" title={t('homeDeleteTitle')} visible={Boolean(pendingDelete)} onClose={() => setPendingDelete(null)}>
        {pendingDelete && (
          <Text style={styles.featureDescription}>{`${pendingDelete.title} — ${t('homeDeleteBody')}`}</Text>
        )}
        <View style={styles.modalActions}>
          <GlassButton label={t('btnCancel')} onPress={() => setPendingDelete(null)} />
          <GlassButton label={t('btnDelete')} variant="danger" onPress={() => {
            if (pendingDelete) {
              setUndoable({ project: pendingDelete, index: getV13State().projects.findIndex((p) => p.id === pendingDelete.id), owner });
              deleteV13Project(pendingDelete.id);
              saveNow();
            }
            setPendingDelete(null);
          }} />
        </View>
      </GlassModal>
    </ScrollView>
      {undoOffered && (
        <View role="status" aria-live="polite" style={styles.toast}>
          <Text style={styles.toastText}>{t('homeDeletedToast', 'ลบโปรเจกต์แล้ว')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('homeUndoDelete', 'เลิกทำ')} onPress={restoreDeleted} style={styles.toastBtn}>
            <Text style={styles.toastAction}>{t('homeUndoDelete', 'เลิกทำ')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  job: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  jobText: { flex: 1, minWidth: 200 },
  scroll: { flex: 1 },
  content: { width: '100%', maxWidth: 1460, alignSelf: 'center', paddingTop: 14, paddingHorizontal: 18, paddingBottom: 60 },
  compactContent: { paddingTop: 10, paddingHorizontal: 10, paddingBottom: 54 },
  legal: { marginTop: 24 },
  pressed: { opacity: 0.72 },
  // The prototype's .home-tile:hover: a 3 px lift on a springy curve that overshoots a little (the "bounce").
  lift: Platform.select<ViewStyle>({
    web: { transitionProperty: 'transform', transitionDuration: '220ms', transitionTimingFunction: 'cubic-bezier(0.22, 1.2, 0.36, 1)' } as ViewStyle,
    default: {},
  }),
  lifted: { transform: [{ translateY: -3 }, { scale: 1.01 }] },
  featureTitle: { color: T.text, fontFamily: F.semibold, fontSize: 15, flexShrink: 1 },
  featureDescription: { color: T.text2, fontFamily: F.regular, fontSize: 12.5, lineHeight: 18 },
  projectsHeader: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, marginTop: 18, marginBottom: 10,
  },
  projects: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5, rowGap: 10 },
  projectCell: { paddingHorizontal: 5 },
  projectCard: { flex: 1, gap: 12 },
  projectActive: { backgroundColor: 'rgba(212, 168, 87, 0.08)' },
  projectHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  projectTile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  projectName: { flex: 1, minWidth: 0, gap: 1 },
  projectTitle: { color: T.text, fontFamily: F.bold, fontSize: 16.5, lineHeight: 22 },
  projectKind: { fontFamily: F.semibold, fontSize: 12, lineHeight: 16 },
  // Numbers carry the facts: big mono figures, small dim units, so the eye reads 118 · 152 · 1 at a glance.
  projectStats: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 18, rowGap: 4 },
  projectStat: { color: T.text3, fontFamily: F.regular, fontSize: 12 },
  projectStatValue: { color: T.text, fontFamily: F.num, fontSize: 17 },
  projectKey: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  projectKeyText: { fontFamily: F.semibold, fontSize: 12, lineHeight: 17 },
  // The auto top margin pins Open to the card's bottom, so cards in one row line their buttons up.
  projectFoot: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 'auto', paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.border,
  },
  projectDate: { flex: 1, minWidth: 0, color: T.text3, fontFamily: F.regular, fontSize: 12 },
  compactButton: { minHeight: 32, maxWidth: '100%', borderRadius: 10, paddingHorizontal: 10 },
  activeButton: { borderColor: T.accentBorder, backgroundColor: T.accentSoft },
  activeLabel: { color: T.accent },
  touchTarget: { minHeight: 44 },
  deleteButton: { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  deleteTouch: { minWidth: 44, minHeight: 44 },
  toast: { marginHorizontal: 16, marginVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingLeft: 16, borderRadius: 14, borderWidth: 1, borderColor: T.borderStrong, backgroundColor: T.glassModal },
  toastText: { flex: 1, color: T.text, fontFamily: F.regular, fontSize: 13.5 },
  toastBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  toastAction: { color: T.accent, fontFamily: F.bold, fontSize: 13.5 },
  modalActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
});
