import { router, useLocalSearchParams } from 'expo-router';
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
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const EMPTY_LOOP = { on: false, a: 0, b: 4 };

function PublicSection({ project, section, head, selectedId, onSelect }: {
  project: CommunityProject; section: Section; head: ReturnType<typeof createHeadStore>;
  selectedId: number | null; onSelect: (note: Note) => void;
}) {
  useSectionContext(section, project.snapshot.instrument);
  return (
    <Card style={{ gap: S.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="bodyBold">{section.name}</T>
          <T v="small" muted>{section.notes.length} โน้ต · {section.bars} ห้อง · {section.bpm} BPM</T>
        </View>
        <Button label="ฝึก" icon="play" kind="soft" onPress={() => router.push({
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
      <T v="label" muted>แตะโน้ตเพื่อเสนอแก้เป็นจุด ๆ</T>
    </Card>
  );
}

function rankLabel(suggestion: CommunitySuggestion) {
  return `${suggestion.author_rank.name} · แก้ที่รับแล้ว ${suggestion.author_rank.accepted_edits}`;
}

export default function CommunityProjectScreen() {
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
      backgroundColor: colors.surface,
      borderTopLeftRadius: R.lg,
      borderTopRightRadius: R.lg,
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
  const [message, setMessage] = useState<string | null>(null);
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
      if (active) setMessage(error instanceof Error ? error.message : 'เปิดผลงานนี้ไม่ได้');
    }).finally(() => { if (active) setLoadedId(id); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!localProject) return;
    let active = true;
    getCommunitySuggestions(id).then((rows) => { if (active) setSuggestions(rows); })
      .catch((error: unknown) => { if (active) setMessage(error instanceof Error ? error.message : 'โหลดข้อเสนอไม่สำเร็จ'); });
    return () => { active = false; };
  }, [localProject, id]);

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
      setMessage('เข้าสู่ระบบและเชื่อมต่อเซิร์ฟเวอร์เพื่อกดใจ');
      return;
    }
    setBusy('like');
    try {
      const result = await setCommunityLike(doc.id, !doc.liked);
      setDoc((current) => current ? { ...current, liked: result.liked, likes: result.likes } : current);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'กดใจไม่สำเร็จ'); }
    finally { setBusy(null); }
  };

  const sendSuggestion = async () => {
    if (!doc || !target) return;
    if (!serverBase || !user || !hasToken()) {
      setMessage('เข้าสู่ระบบและเชื่อมต่อเซิร์ฟเวอร์เพื่อส่งข้อเสนอแก้โน้ต');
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
      setMessage('ส่งข้อเสนอแล้ว เจ้าของจะตรวจและเลือกว่าจะรับหรือไม่');
      setDoc(await getCommunityProject(doc.id));
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ส่งข้อเสนอไม่สำเร็จ'); }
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
        setMessage('รับข้อเสนอแล้ว อัปเดตฉบับสาธารณะและบันทึกเวอร์ชันก่อนหน้าให้แล้ว');
      } else setMessage('ปฏิเสธข้อเสนอแล้ว');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'บันทึกการพิจารณาไม่สำเร็จ'); }
    finally { setBusy(null); }
  };

  if (loadedId !== id) {
    return (
      <View style={styles.root}>
        <TopBar safeTop title="คลังชุมชน" maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack style={{ alignItems: 'center', padding: S.xl, paddingTop: S.xxl }} gap={S.md}>
            <ActivityIndicator size="large" color={C.primary} />
            <T muted accessibilityLiveRegion="polite">กำลังโหลด…</T>
          </Stack>
        </Screen>
      </View>
    );
  }
  if (!doc) {
    return (
      <View style={styles.root}>
        <TopBar safeTop title="คลังชุมชน" maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack><Notice tone="err">{message ?? 'ไม่พบผลงานนี้ หรือเจ้าของนำออกจากคลังแล้ว'}</Notice><Button label="กลับไปคลัง" icon="left" kind="soft" onPress={() => router.back()} /></Stack>
        </Screen>
      </View>
    );
  }

  const statusText = doc.status === 'creator_edited' ? 'ผู้สร้างแก้โน้ตแล้ว' : 'AI ถอดโน้ตแล้ว';

  const mainContent = (
    <>
      {message ? <Notice tone={message.includes('ไม่สำเร็จ') || message.includes('ไม่ได้') ? 'err' : 'info'}>{message}</Notice> : null}
      <Card>
        <Stack gap={S.sm}>
          <T v="h2" accessibilityRole="header">{doc.title}</T>
          <Row wrap>
            <T v="small">โดย {doc.author_name}</T>
            <Badge label={`แรงก์ ${doc.author_rank.name}`} />
            <Badge label={statusText} />
            {doc.pending_suggestions ? <Badge label={`${doc.pending_suggestions} ข้อเสนอรอตรวจ`} tone="warn" /> : null}
          </Row>
          <T v="label" muted>แรงก์บอกการมีส่วนร่วมในชุมชน ไม่ได้รับรองความถูกต้องของโน้ต</T>
          <Row wrap>
            <Button label={`${doc.liked ? 'กดใจแล้ว' : 'กดใจ'} · ${doc.likes}`} icon="heart" kind={doc.liked ? 'primary' : 'soft'} busy={busy === 'like'} disabled={!!busy} onPress={() => void toggleLike()} />
            <Button label="QR Code สำหรับเปิดบนมือถือ" icon="link" kind="soft" onPress={() => setQrOpen(true)} />
            <T v="small" muted>{doc.section_count} ท่อน · {doc.instrument === 'phin' ? 'พิณ' : 'กีตาร์'}</T>
          </Row>
        </Stack>
      </Card>

      <T v="h3" accessibilityRole="header">โน้ตและแท็บ</T>
      {sections.map((section, i) => (
        <View key={section.id}>
          <PublicSection project={doc} section={section} head={head} selectedId={target?.sectionId === section.id ? target.note.id : null}
            onSelect={(note) => chooseNote(section.id, note)} />
          {i < sections.length - 1 ? <View style={{ height: S.sm }} /> : null}
        </View>
      ))}

      {localProject ? (
        <Card>
          <T v="h3">ข้อเสนอที่รอตรวจ ({suggestions.length})</T>
          {suggestions.length === 0 ? <T v="small" muted>ยังไม่มีข้อเสนอที่รอตรวจ</T> : suggestions.map((suggestion) => (
            <View key={suggestion.id} style={styles.suggestionRow}>
              <T v="bodyBold">{suggestion.author_name} · แรงก์ {rankLabel(suggestion)}</T>
              <T v="small">{suggestion.reason}</T>
              <T v="small" muted>{suggestion.section_id} · โน้ต {suggestion.note_id} · {suggestion.original.midi} → {suggestion.proposed.midi}</T>
              <Row wrap>
                <Button label="รับและแก้โน้ต" icon="check" busy={busy === suggestion.id} disabled={!!busy} onPress={() => void review(suggestion, true)} />
                <Button label="ปฏิเสธ" kind="soft" icon="x" disabled={!!busy} onPress={() => void review(suggestion, false)} />
              </Row>
            </View>
          ))}
          <T v="label" muted>แรงก์ผู้เสนอสะท้อนข้อเสนอที่เจ้าของเคยรับ ไม่ใช่การรับรองความถูกต้อง</T>
        </Card>
      ) : null}
    </>
  );

  const proposalPanelInner = target ? (
    <>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="h3">เสนอแก้โน้ต</T>
          <T v="small" muted>{sections.find((section) => section.id === target.sectionId)?.name} · ห้อง {Math.floor(target.note.beat / 4) + 1} · {noteName(target.note)}</T>
        </View>
        <IconButton icon="x" label="ปิด" size={TOUCH} onPress={() => setTarget(null)} />
      </Row>
      <Row gap={S.sm} wrap>
        <T v="bodyBold">เสนอเป็น {noteName({ ...target.note, midi: proposalMidi })}</T>
        <IconButton icon="down" label="ต่ำลงครึ่งเสียง" kind="soft" onPress={() => setProposalMidi((value) => Math.max(0, value - 1))} />
        <IconButton icon="up" label="สูงขึ้นครึ่งเสียง" kind="soft" onPress={() => setProposalMidi((value) => Math.min(127, value + 1))} />
      </Row>
      <Row wrap>
        {([null, 'h', 'p'] as const).map((tag) => <Chip key={tag ?? 'none'} label={tag ? tag.toUpperCase() : 'ไม่มีเทคนิค'} selected={proposalTag === tag} onPress={() => setProposalTag(tag)} />)}
      </Row>
      <TextInput value={reason} onChangeText={setReason} maxLength={400} multiline placeholder="อธิบายสั้น ๆ ว่าควรแก้ตรงไหนและเพราะอะไร" placeholderTextColor={C.muted} accessibilityLabel="เหตุผลที่เสนอแก้โน้ต"
        style={styles.reasonInput} />
      <T v="label" muted>ข้อเสนอนี้จะส่งให้เจ้าของตรวจ ไม่เปลี่ยนโน้ตสาธารณะทันที</T>
      <Button label="ส่งข้อเสนอ" icon="flag" busy={busy === 'suggestion'} disabled={!!busy || reason.trim().length < 5 || (proposalMidi === target.note.midi && proposalTag === target.note.tag)} onPress={() => void sendSuggestion()} />
    </>
  ) : null;

  return (
    <View style={styles.root}>
      <TopBar safeTop title={doc.title} overline="คลังชุมชน" maxWidth={topBarMaxWidth} />

      <Modal visible={qrOpen} transparent animationType="fade" onRequestClose={() => setQrOpen(false)}>
        <Pressable
          onPress={() => setQrOpen(false)}
          style={styles.qrBackdrop}
        >
          <Pressable onPress={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 340 }}>
            <Card style={{ alignItems: 'center', gap: S.md }}>
              <T v="h3" center>สแกนเพื่อเปิดบนมือถือ</T>
              <QrCode value={`https://melodify.app/community/${doc.id}`} size={200} />
              <T v="small" muted selectable center>{`https://melodify.app/community/${doc.id}`}</T>
              <Button label="ปิด" kind="soft" onPress={() => setQrOpen(false)} />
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
                <T v="h3">เสนอแก้โน้ต</T>
                <T v="small" muted>แตะโน้ตบนแผ่นเพื่อเสนอแก้เป็นจุด ๆ</T>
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
