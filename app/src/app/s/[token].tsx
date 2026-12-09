import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { ScoreSheet } from '@/components/score/sheet';
import { copyProjectToMine } from '@/components/share/copy-to-mine';
import { Button } from '@/components/ui/button';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Card, Chip, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { useLayout } from '@/hooks/use-layout';
import { notesRender } from '@/lib/demo-audio';
import { useLatencyMs } from '@/lib/latency';
import { INSTR, type Instrument } from '@/lib/music';
import { useSectionPlayer } from '@/lib/player';
import { getSharedLink, SharedLinkError, type SharedLinkRecord } from '@/lib/share-api';
import { buildTimeMap } from '@/lib/time-map';
import { addProject, addSection, useSectionContext, useStore, type Section } from '@/state/store';
import { MAX_W_READ, MAX_W_WORK, SIDE_PANEL_W } from '@/theme/layout';
import { S } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const EMPTY_LOOP = { on: false, a: 0, b: 4 };
const SPEEDS = [0.5, 0.75, 1] as const;

function SharedSectionCard({
  section,
  instrument,
  localSectionId,
}: {
  section: Section;
  instrument: Instrument;
  localSectionId?: string;
}) {
  useSectionContext(section, instrument);
  const [speed, setSpeed] = useState<number>(1);
  const latencyMs = useLatencyMs();
  const totalBeats = Math.max(1, section.bars) * 4;
  const timeMap = useMemo(
    () => buildTimeMap(section.notes, section.bpm, totalBeats, section.beatTimesMs),
    [section.notes, section.bpm, totalBeats, section.beatTimesMs],
  );
  const resolveSource = useCallback(
    () => notesRender(section.id, section.notes, section.bpm, totalBeats),
    [section.id, section.notes, section.bpm, totalBeats],
  );
  const player = useSectionPlayer({
    timeMap,
    speed,
    loop: EMPTY_LOOP,
    latencyMs,
    resolveSource,
  });

  return (
    <Card style={{ gap: S.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="bodyBold">{section.name}</T>
          <T v="small" muted>
            {section.notes.length} โน้ต · {section.bars} ห้อง · {section.bpm} BPM
          </T>
        </View>
        <Row gap={S.sm}>
          <Button
            label={player.playing ? 'หยุด' : 'ฟังโน้ต'}
            icon={player.playing ? 'pause' : 'play'}
            kind={player.playing ? 'primary' : 'soft'}
            onPress={() => player.toggle()}
          />
          {localSectionId ? (
            <Button
              label="ฝึกเต็มจอ"
              icon="music"
              kind="ghost"
              onPress={() => router.push(`/section/${localSectionId}?guest=1&mode=practice`)}
            />
          ) : null}
        </Row>
      </Row>

      <Row wrap gap={S.xs}>
        <T v="label" muted>ความเร็ว:</T>
        {SPEEDS.map((sp) => (
          <Chip key={sp} label={`${sp}x`} selected={speed === sp} onPress={() => setSpeed(sp)} />
        ))}
      </Row>

      {player.error ? <Notice tone="warn">{player.error}</Notice> : null}

      <ScoreSheet
        notes={section.notes}
        bars={section.bars}
        strings={INSTR[instrument].strings}
        tabOnly={instrument === 'guitar'}
        head={player.head}
        mode="view"
        selId={null}
        loop={EMPTY_LOOP}
        onNotePress={() => {}}
        onAddAt={() => {}}
        onBarLoop={() => {}}
      />
    </Card>
  );
}

export default function GuestShare() {
  const { token: rawToken } = useLocalSearchParams<{ token: string }>();
  const token = String(rawToken ?? '').trim();
  return <GuestShareContent key={token} token={token} />;
}

function GuestShareContent({ token }: { token: string }) {
  const { C } = useTheme();
  const styles = useThemedStyles((colors) => ({
    root: { flex: 1, backgroundColor: colors.bg },
  }));
  const { isExpanded } = useLayout();
  const topBarMaxWidth = isExpanded ? MAX_W_WORK : MAX_W_READ;
  const projects = useStore((s) => s.projects);
  const sectionsMap = useStore((s) => s.sections);
  const user = useStore((s) => s.user);

  const localProject = useMemo(
    () => Object.values(projects).find((p) => p.share.vis === 'link' && !!token && p.share.token === token) ?? null,
    [projects, token],
  );

  const [remoteDoc, setRemoteDoc] = useState<SharedLinkRecord | null>(null);
  const [loading, setLoading] = useState(!!token);
  const [errorStatus, setErrorStatus] = useState<number | null>(token ? null : 404);
  const [errorMsg, setErrorMsg] = useState<string | null>(token ? null : 'ไม่พบรหัสลิงก์แชร์');
  const [retryKey, setRetryKey] = useState(0);
  const [needLogin, setNeedLogin] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!token) return;
    getSharedLink(token)
      .then((doc) => {
        if (!active) return;
        setRemoteDoc(doc);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setRemoteDoc(null);
        if (err instanceof SharedLinkError) {
          setErrorStatus(err.status ?? null);
          setErrorMsg(err.message);
        } else {
          setErrorStatus(null);
          setErrorMsg(err instanceof Error ? err.message : 'โหลดลิงก์แชร์ไม่สำเร็จ');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, retryKey]);

  // Fall back to local store only when not explicitly revoked (410) and remote is unavailable
  const usingLocalFallback = !remoteDoc && errorStatus !== 410 && !!localProject;

  const displayTitle = remoteDoc?.title ?? localProject?.name ?? '';
  const displayInstrument: Instrument = remoteDoc?.instrument ?? localProject?.instrument ?? 'phin';
  const displayAuthor = remoteDoc?.author_name ?? (usingLocalFallback ? (user?.name ?? 'เจ้าของโปรเจกต์') : 'เจ้าของโปรเจกต์');

  const displaySections: Section[] = useMemo(() => {
    if (remoteDoc) {
      return remoteDoc.snapshot.sections.map((src) => ({
        id: `shared_${remoteDoc.token}_${src.id}`,
        projectId: `shared_${remoteDoc.token}`,
        name: src.name,
        a: 0,
        b: (src.bars * 4 * 60) / Math.max(1, src.bpm),
        state: src.state,
        stored: false,
        bpm: src.bpm,
        bars: src.bars,
        notes: src.notes,
        origNotes: src.notes,
        practice: { speed: 1, loop: { ...EMPTY_LOOP } },
        audioUri: null,
        audioStart: 0,
        demo: true,
      }));
    }
    if (usingLocalFallback && localProject) {
      return localProject.sectionIds.map((id) => sectionsMap[id]).filter(Boolean);
    }
    return [];
  }, [remoteDoc, usingLocalFallback, localProject, sectionsMap]);

  if (loading) {
    return (
      <View style={styles.root}>
        <TopBar safeTop title="ลิงก์ที่แชร์" maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack style={{ alignItems: 'center', padding: S.xl, paddingTop: S.xxl }} gap={S.md}>
            <ActivityIndicator size="large" color={C.primary} />
            <T muted>กำลังโหลดโปรเจกต์ที่แชร์...</T>
          </Stack>
        </Screen>
      </View>
    );
  }

  if (!remoteDoc && !usingLocalFallback) {
    const isRevoked = errorStatus === 410;
    const isNotFound = errorStatus === 404;
    const heading = isRevoked
      ? 'ลิงก์นี้ถูกยกเลิกแล้ว'
      : isNotFound
        ? 'ลิงก์นี้ถูกยกเลิกแล้ว หรือไม่มีอยู่'
        : 'เปิดลิงก์แชร์ไม่ได้ในขณะนี้';
    const hint = isRevoked
      ? 'เจ้าของได้ยกเลิกลิงก์แชร์นี้แล้ว ขอลิงก์ใหม่จากเจ้าของได้'
      : isNotFound
        ? 'เจ้าของอาจยกเลิกลิงก์ หรือลิงก์พิมพ์ไม่ครบ ขอลิงก์ใหม่จากคนที่ส่งมาได้'
        : (errorMsg ?? 'กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่อีกครั้ง');

    return (
      <View style={styles.root}>
        <TopBar safeTop title="ลิงก์ที่แชร์" maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack style={{ alignItems: 'center', padding: S.xl, paddingTop: S.xxl * 2 }} gap={S.lg}>
            <Mascot size={110} mood="oops" />
            <T v="h2" center accessibilityRole="header">{heading}</T>
            <T muted center>{hint}</T>
            <Row wrap>
              {!isRevoked && !isNotFound ? (
                <Button label="ลองใหม่" icon="music" kind="soft" onPress={() => {
                  setLoading(true);
                  setErrorStatus(null);
                  setErrorMsg(null);
                  setRetryKey((k) => k + 1);
                }} />
              ) : null}
              <Button label="ไปหน้าหลัก" onPress={() => router.replace('/')} />
            </Row>
          </Stack>
        </Screen>
      </View>
    );
  }

  const doCopy = () => {
    if (usingLocalFallback && localProject) {
      const id = copyProjectToMine(localProject.id);
      if (id) {
        setCopiedId(id);
        setNeedLogin(false);
      }
      return;
    }
    if (remoteDoc) {
      const copy = addProject(`${remoteDoc.title} (สำเนา)`, remoteDoc.instrument);
      for (const sec of remoteDoc.snapshot.sections) {
        addSection(copy.id, {
          name: sec.name,
          a: 0,
          b: (sec.bars * 4 * 60) / Math.max(1, sec.bpm),
          state: sec.state,
          stored: false,
          bpm: sec.bpm,
          bars: sec.bars,
          notes: sec.notes.map((n) => ({ ...n })),
          origNotes: sec.notes.map((n) => ({ ...n })),
          practice: { speed: 1, loop: { ...EMPTY_LOOP } },
          audioUri: null,
          audioStart: 0,
        });
      }
      setCopiedId(copy.id);
      setNeedLogin(false);
    }
  };

  const onCopy = () => {
    if (user) doCopy();
    else setNeedLogin(true);
  };

  const ownerHeader = (
    <Row gap={S.md}>
      <Mascot size={56} mood="happy" />
      <View style={{ flex: 1, gap: 4 }}>
        <T v="h2" numberOfLines={2} accessibilityRole="header">{displayTitle}</T>
        <Row wrap gap={S.xs}>
          <Badge label={displayInstrument === 'phin' ? 'พิณ' : 'กีตาร์'} />
          <T v="small" muted>
            แชร์โดย {displayAuthor} · ดู ฟัง และฝึกได้โดยไม่ต้องเข้าสู่ระบบ
          </T>
        </Row>
      </View>
    </Row>
  );

  const actionPanel = (
    <>
      {copiedId ? (
        <Notice tone="ok">
          คัดลอกไปคลังของฉันแล้ว{' '}
          <T v="bodyBold" color={C.primaryInk} onPress={() => router.push(`/project/${copiedId}`)}>
            เปิดโปรเจกต์
          </T>
        </Notice>
      ) : null}

      <Button label="คัดลอกไปคลังของฉัน" icon="copy" big onPress={onCopy} />

      {needLogin ? (
        <Card>
          <T v="h3">เข้าสู่ระบบเพื่อคัดลอก</T>
          <T v="small" muted>
            ดูและฝึกได้เลยโดยไม่ต้องมีบัญชี แต่การคัดลอกไปคลังของฉันต้องเข้าสู่ระบบ สำเนาจะเป็นของคุณ แก้ได้โดยไม่กระทบต้นฉบับ
          </T>
          <Row wrap>
            <Button
              label="ไปหน้าบัญชี"
              icon="user"
              onPress={() => router.push({ pathname: '/sign-in', params: { from: `/s/${token}` } })}
            />
            <Button label="ไว้ทีหลัง" kind="ghost" onPress={() => setNeedLogin(false)} />
          </Row>
        </Card>
      ) : null}
    </>
  );

  const sectionsList = (
    <>
      <T v="h3" accessibilityRole="header">ท่อนในโปรเจกต์ ({displaySections.length})</T>
      <Stack gap={S.md}>
        {displaySections.map((s) => (
          <SharedSectionCard
            key={s.id}
            section={s}
            instrument={displayInstrument}
            localSectionId={usingLocalFallback ? s.id : undefined}
          />
        ))}
      </Stack>
    </>
  );

  return (
    <View style={styles.root}>
      <TopBar safeTop title={displayTitle} overline="ลิงก์ที่แชร์" maxWidth={topBarMaxWidth} />
      <Screen edges={[]} maxWidth={topBarMaxWidth}>
        {isExpanded ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: S.lg }}>
            <View style={{ flex: 1, minWidth: 0, gap: S.md }}>{sectionsList}</View>
            <View style={{ width: SIDE_PANEL_W, gap: S.lg }}>
              <Card>{ownerHeader}</Card>
              {actionPanel}
            </View>
          </View>
        ) : (
          <>
            {ownerHeader}
            {actionPanel}
            {sectionsList}
          </>
        )}
      </Screen>
    </View>
  );
}
