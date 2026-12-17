import { router, useLocalSearchParams } from 'expo-router';
import { useI18n, type I18n } from '@/lib/v13/i18n';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';

import { QrCode } from '@/components/share/qr-code';
import { Button, IconButton } from '@/components/ui/button';
import { Badge, Card, Chip, Notice, Row, Screen, Stack, useSafeInsets } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { ScoreSheet } from '@/components/score/sheet';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import {
  getCommunityProject, getCommunitySuggestions, hasToken, reviewCommunitySuggestion,
  setCommunityLike, submitCommunitySuggestion, type CommunityProject, type CommunitySuggestion,
} from '@/lib/api';
import { createHeadStore } from '@/lib/player';
import { noteName, type Note } from '@/lib/music';
import { cacheCommunityProject } from '@/state/community-cache';
import { updateSection, useStore, useSectionContext, type Section } from '@/state/store';
import { MAX_W_READ, MAX_W_WORK, SIDE_PANEL_W } from '@/theme/layout';
import { R, S, TOUCH, shadowsFor } from '@/theme/tokens';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const EMPTY_LOOP = { on: false, a: 0, b: 4 };

function PublicSection({ project, section, head, selectedId, onSelect }: {
  project: CommunityProject; section: Section; head: ReturnType<typeof createHeadStore>;
  selectedId: number | null; onSelect: (note: Note) => void;
}) {
  const { t } = useI18n();
  useSectionContext(section, project.snapshot.instrument);
  return (
    <Card style={{ gap: S.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="bodyBold">{section.name}</T>
          <T v="small" muted>{t('sharedSectionSummary', { notes: section.notes.length, bars: section.bars, bpm: section.bpm ?? '—' })}</T>
        </View>
        <Button label={t('sectionPractice')} icon="play" kind="soft" onPress={() => router.push({
          pathname: '/section/[id]', params: { id: section.id, community: project.id, guest: '1', mode: 'practice' },
        })} />
      </Row>
      <ScoreSheet
        notes={section.notes} bars={section.bars}
        strings={project.snapshot.instrument === 'guitar' ? 6 : 3}
        tabOnly={project.snapshot.instrument === 'guitar'}
        head={head} mode="view" selId={selectedId} loop={EMPTY_LOOP}
        onNotePress={onSelect} onAddAt={() => {}} onBarLoop={() => {}}
      />
      <T v="label" muted>{t('communityTapANoteToSuggest')}</T>
    </Card>
  );
}

function rankLabel(suggestion: CommunitySuggestion, t: I18n['t']) {
  return t('communityAcceptedEdits', { v1: suggestion.author_rank.name, v2: suggestion.author_rank.accepted_edits });
}

export default function CommunityProjectScreen() {
  const { t } = useI18n();
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = String(rawId ?? '');
  const { C } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    root: { flex: 1, backgroundColor: colors.bg },
    suggestionRow: { gap: S.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: S.md },
    reasonInput: { minHeight: 84, textAlignVertical: 'top', borderWidth: 1, borderColor: colors.lineInput, backgroundColor: colors.surface, borderRadius: R.md, padding: S.md, color: colors.ink },
    qrBackdrop: { flex: 1, backgroundColor: colors.scrim, alignItems: 'center', justifyContent: 'center', padding: S.lg },
    activeProposalCard: { borderColor: colors.primary, borderWidth: 1.5 },
    dockedProposal: {
      backgroundColor: V13_DARK.glassModal,
      borderTopLeftRadius: V13_RADIUS.lg,
      borderTopRightRadius: V13_RADIUS.lg,
      borderTopWidth: 1.5,
      borderLeftWidth: 1.5,
      borderRightWidth: 1.5,
      borderColor: colors.primary,
      ...shadowsFor(isDark).shadow2,
    },
  }));
  const { isExpanded, height } = useLayout();
  const insets = useSafeInsets();
  const topBarMaxWidth = isExpanded ? MAX_W_WORK : MAX_W_READ;
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const projects = useStore((s) => s.projects);
  const localProject = useMemo(() => Object.values(projects).find((project) => project.share.publicId === id), [projects, id]);
  const [doc, setDoc] = useState<CommunityProject | null>(null);
  const [suggestions, setSuggestions] = useState<CommunitySuggestion[]>([]);
  const [loadedId, setLoadedId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'info' | 'err' } | null>(null);
  const [target, setTarget] = useState<{ sectionId: string; note: Note } | null>(null);
  const [proposalMidi, setProposalMidi] = useState(60);
  const [proposalTag, setProposalTag] = useState<Note['tag']>(null);
  const [reason, setReason] = useState('');
  const [qrOpen, setQrOpen] = useState(false);
  const [head] = useState(createHeadStore);

  useEffect(() => {
    let active = true;
    getCommunityProject(id).then((result) => {
      if (!active) return;
      setDoc(result);
      cacheCommunityProject(result);
    }).catch((error: unknown) => {
      if (active) setMessage({ text: error instanceof Error ? error.message : t('communityCouldNotOpenThisWork'), tone: 'err' });
    }).finally(() => { if (active) setLoadedId(id); });
    return () => { active = false; };
  }, [id, t]);

  useEffect(() => {
    if (!localProject) return;
    let active = true;
    getCommunitySuggestions(id).then((rows) => { if (active) setSuggestions(rows); })
      .catch((error: unknown) => { if (active) setMessage({ text: error instanceof Error ? error.message : t('communityCouldNotLoadSuggestions'), tone: 'err' }); });
    return () => { active = false; };
  }, [localProject, id, t]);

  const sections = useMemo(() => {
    if (!doc) return [];
    return doc.snapshot.sections.map((source) => ({
      id: `community_${doc.id}_${source.id}`, projectId: `community_${doc.id}`,
      name: source.name, a: 0, b: source.bars * 4 * 60 / source.bpm,
      state: source.state, stored: false, bpm: source.bpm, bars: source.bars,
      notes: source.notes, origNotes: source.notes, practice: { speed: 1, loop: EMPTY_LOOP },
      audioUri: null, audioStart: 0, demo: true,
    } as Section));
  }, [doc]);

  const chooseNote = (sectionId: string, note: Note) => {
    setTarget({ sectionId, note });
    setProposalMidi(note.midi);
    setProposalTag(note.tag);
    setReason('');
    setMessage(null);
  };

  const toggleLike = async () => {
    if (!doc) return;
    if (!serverBase || !user || !hasToken()) {
      setMessage({ text: t('communitySignInAndConnectTo'), tone: 'info' });
      return;
    }
    setBusy('like');
    try {
      const result = await setCommunityLike(doc.id, !doc.liked);
      setDoc((current) => current ? { ...current, liked: result.liked, likes: result.likes } : current);
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : t('communityCouldNotLikeThisWork'), tone: 'err' }); }
    finally { setBusy(null); }
  };

  const sendSuggestion = async () => {
    if (!doc || !target) return;
    if (!serverBase || !user || !hasToken()) {
      setMessage({ text: t('communitySignInAndConnectToDetail'), tone: 'info' });
      return;
    }
    if (reason.trim().length < 5 || (proposalMidi === target.note.midi && proposalTag === target.note.tag)) return;
    setBusy('suggestion');
    try {
      await submitCommunitySuggestion(doc.id, {
        section_id: target.sectionId, note_id: target.note.id,
        proposed: { midi: proposalMidi, tag: proposalTag }, reason: reason.trim(),
        display_name: user.name,
      });
      setTarget(null);
      setMessage({ text: t('communitySuggestionSentTheOwnerWill'), tone: 'info' });
      setDoc(await getCommunityProject(doc.id));
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : t('communityCouldNotSendSuggestion'), tone: 'err' }); }
    finally { setBusy(null); }
  };

  const review = async (suggestion: CommunitySuggestion, accept: boolean) => {
    if (!doc) return;
    setBusy(suggestion.id);
    setMessage(null);
    try {
      const result = await reviewCommunitySuggestion(doc.id, suggestion.id, accept);
      setDoc(result.publication);
      setSuggestions((current) => current.filter((item) => item.id !== suggestion.id));
      cacheCommunityProject(result.publication);
      if (accept) {
        const source = result.publication.snapshot.sections.find((section) => section.id === suggestion.section_id);
        if (source && localProject?.sectionIds.includes(suggestion.section_id)) {
          updateSection(suggestion.section_id, { notes: source.notes, state: 'edit' });
        }
        setMessage({ text: t('communitySuggestionAcceptedThePublicVersion'), tone: 'info' });
      } else setMessage({ text: t('communitySuggestionRejected'), tone: 'info' });
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : t('communityCouldNotSaveReview'), tone: 'err' }); }
    finally { setBusy(null); }
  };

  if (loadedId !== id) {
    return (
      <View style={styles.root}>
        <TopBar safeTop title={t('sharingCommunityLibrary')} maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack style={{ alignItems: 'center', padding: S.xl, paddingTop: S.xxl }} gap={S.md}>
            <ActivityIndicator size="large" color={C.primary} />
            <T muted accessibilityLiveRegion="polite">{t('communityLoading')}</T>
          </Stack>
        </Screen>
      </View>
    );
  }
  if (!doc) {
    return (
      <View style={styles.root}>
        <TopBar safeTop title={t('sharingCommunityLibrary')} maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack><Notice tone="err">{message?.text ?? t('communityThisWorkWasNotFound')}</Notice><Button label={t('communityBackToLibrary')} icon="left" kind="soft" onPress={() => router.back()} /></Stack>
        </Screen>
      </View>
    );
  }

  const statusText = doc.status === 'creator_edited' ? t('communityEditedByTheCreator') : t('communityTranscribedByAi');

  const mainContent = (
    <>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <Card>
        <Stack gap={S.sm}>
          <T v="h2" accessibilityRole="header">{doc.title}</T>
          <Row wrap>
            <T v="small">{t('communityAuthor', { name: doc.author_name })}</T>
            <Badge label={t('communityRank', { v1: doc.author_rank.name })} />
            <Badge label={statusText} />
            {doc.pending_suggestions ? <Badge label={t('communitySuggestionsPending', { v1: doc.pending_suggestions })} tone="warn" /> : null}
          </Row>
          <T v="label" muted>{t('communityRankReflectsCommunityParticipationAnd')}</T>
          <Row wrap>
            <Button label={`${doc.liked ? t('communityLiked') : t('communityLike')} · ${doc.likes}`} icon="heart" kind={doc.liked ? 'primary' : 'soft'} busy={busy === 'like'} disabled={!!busy} onPress={() => void toggleLike()} />
            <Button label={t('communityQrCodeForMobile')} icon="link" kind="soft" onPress={() => setQrOpen(true)} />
            <T v="small" muted>{t('communitySectionInstrument', { count: doc.section_count, instrument: doc.instrument === 'phin' ? t('sharingPhin') : t('sharingGuitar') })}</T>
          </Row>
        </Stack>
      </Card>

      <T v="h3" accessibilityRole="header">{t('communityScoreAndTab')}</T>
      {sections.map((section, i) => (
        <View key={section.id}>
          <PublicSection project={doc} section={section} head={head} selectedId={target?.sectionId === section.id ? target.note.id : null}
            onSelect={(note) => chooseNote(section.id, note)} />
          {i < sections.length - 1 ? <View style={{ height: S.sm }} /> : null}
        </View>
      ))}

      {localProject ? (
        <Card>
          <T v="h3">{t('communityPendingHeading', { count: suggestions.length })}</T>
          {suggestions.length === 0 ? <T v="small" muted>{t('communityNoPendingSuggestions')}</T> : suggestions.map((suggestion) => (
            <View key={suggestion.id} style={styles.suggestionRow}>
              <T v="bodyBold">{t('communitySuggestionAuthor', { name: suggestion.author_name, rank: rankLabel(suggestion, t) })}</T>
              <T v="small">{suggestion.reason}</T>
              <T v="small" muted>{t('communitySuggestionDetail', { section: suggestion.section_id, note: suggestion.note_id, original: suggestion.original.midi ?? '', proposed: suggestion.proposed.midi ?? '' })}</T>
              <Row wrap>
                <Button label={t('communityAcceptAndEditNote')} icon="check" busy={busy === suggestion.id} disabled={!!busy} onPress={() => void review(suggestion, true)} />
                <Button label={t('communityReject')} kind="soft" icon="x" disabled={!!busy} onPress={() => void review(suggestion, false)} />
              </Row>
            </View>
          ))}
          <T v="label" muted>{t('communityRankReflectsPreviouslyAcceptedEdits')}</T>
        </Card>
      ) : null}
    </>
  );

  const proposalPanelInner = target ? (
    <>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="h3">{t('communitySuggestANoteEdit')}</T>
          <T v="small" muted>{t('communitySuggestionTarget', { section: sections.find((section) => section.id === target.sectionId)?.name ?? '', bar: Math.floor(target.note.beat / 4) + 1, note: noteName(target.note) })}</T>
        </View>
        <IconButton icon="x" label={t('btnClose')} size={TOUCH} onPress={() => setTarget(null)} />
      </Row>
      <Row gap={S.sm} wrap>
        <T v="bodyBold">{t('communityProposedPitch', { note: noteName({ ...target.note, midi: proposalMidi }) })}</T>
        <IconButton icon="down" label={t('communityDownASemitone')} kind="soft" onPress={() => setProposalMidi((value) => Math.max(0, value - 1))} />
        <IconButton icon="up" label={t('communityUpASemitone')} kind="soft" onPress={() => setProposalMidi((value) => Math.min(127, value + 1))} />
      </Row>
      <Row wrap>
        {([null, 'h', 'p'] as const).map((tag) => <Chip key={tag ?? 'none'} label={tag ? tag.toUpperCase() : t('communityNoTechnique')} selected={proposalTag === tag} onPress={() => setProposalTag(tag)} />)}
      </Row>
      <TextInput value={reason} onChangeText={setReason} maxLength={400} multiline placeholder={t('communityBrieflyExplainWhatShouldChange')} placeholderTextColor={C.muted} accessibilityLabel={t('communityReasonForNoteEdit')}
        style={styles.reasonInput} />
      <T v="label" muted>{t('communityTheOwnerWillReviewYour')}</T>
      <Button label={t('communitySendSuggestion')} icon="flag" busy={busy === 'suggestion'} disabled={!!busy || reason.trim().length < 5 || (proposalMidi === target.note.midi && proposalTag === target.note.tag)} onPress={() => void sendSuggestion()} />
    </>
  ) : null;

  return (
    <View style={styles.root}>
      <TopBar safeTop title={doc.title} overline={t('sharingCommunityLibrary')} maxWidth={topBarMaxWidth} />

      <Modal visible={qrOpen} transparent animationType="fade" onRequestClose={() => setQrOpen(false)}>
        <Pressable
          onPress={() => setQrOpen(false)}
          style={styles.qrBackdrop}
        >
          <Pressable onPress={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 340 }}>
            <Card style={{ alignItems: 'center', gap: S.md }}>
              <T v="h3" center>{t('communityScanToOpenOnMobile')}</T>
              <QrCode value={`https://melodify.app/community/${doc.id}`} size={200} />
              <T v="small" muted selectable center>{`https://melodify.app/community/${doc.id}`}</T>
              <Button label={t('btnClose')} kind="soft" onPress={() => setQrOpen(false)} />
            </Card>
          </Pressable>
        </Pressable>
      </Modal>

      {isExpanded ? (
        <View style={{ flex: 1, width: '100%', maxWidth: MAX_W_WORK, alignSelf: 'center', flexDirection: 'row', gap: S.lg, paddingHorizontal: S.xl }}>
          <ScrollView
            style={{ flex: 1, minWidth: 0 }}
            contentContainerStyle={{ paddingVertical: S.lg, paddingBottom: S.xxl * 2 + insets.bottom, gap: S.lg }}
            keyboardShouldPersistTaps="handled"
          >
            {mainContent}
          </ScrollView>
          <ScrollView
            style={{ width: SIDE_PANEL_W, flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={{ paddingVertical: S.lg, paddingBottom: S.xxl + insets.bottom, gap: S.lg }}
            keyboardShouldPersistTaps="handled"
          >
            {target ? (
              <Card style={styles.activeProposalCard}>
                {proposalPanelInner}
              </Card>
            ) : (
              <Card>
                <T v="h3">{t('communitySuggestANoteEdit')}</T>
                <T v="small" muted>{t('communityTapANoteOnThe')}</T>
              </Card>
            )}
          </ScrollView>
        </View>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1 }}
        >
          <Screen edges={[]} maxWidth={MAX_W_READ}>
            {mainContent}
          </Screen>
          {target ? (
            <View
              style={[
                styles.dockedProposal,
                {
                  maxHeight: Math.round(height * 0.45),
                  paddingBottom: insets.bottom,
                },
              ]}
            >
              <ScrollView
                contentContainerStyle={{ padding: S.lg, gap: S.md }}
                keyboardShouldPersistTaps="handled"
              >
                {proposalPanelInner}
              </ScrollView>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      )}
    </View>
  );
}
