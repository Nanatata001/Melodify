import { router, useLocalSearchParams } from 'expo-router';
import { friendlyError } from '@/lib/v13/friendly-error';
import { GlassErrorCard, GlassSkeleton } from '@/components/v13/glass/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { ScoreSheet } from '@/components/score/sheet';
import { copyProjectToMine, openSharedScore } from '@/components/share/copy-to-mine';
import { Button } from '@/components/ui/button';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Card, Chip, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { timeEditorItems } from '@/components/v13/score/editor-items';
import { TabEngraving } from '@/components/v13/score/tab-engraving';
import { Thai8RoomTable } from '@/components/v13/score/thai-8room-table';
import { useLayout } from '@/hooks/use-layout';
import { notesRender } from '@/lib/demo-audio';
import { useLatencyMs } from '@/lib/latency';
import { INSTR, type Instrument } from '@/lib/music';
import { useSectionPlayer } from '@/lib/player';
import { getSharedLink, SharedLinkError, type SharedLinkRecord } from '@/lib/share-api';
import { buildTimeMap } from '@/lib/time-map';
import { getV13SharedScore, type V13SharedScore } from '@/lib/v13/backend-bridge';
import { compositionItemsToSheet, resolveTuning } from '@/lib/v13/score-bridge';
import { addProject, addSection, useSectionContext, useStore, type Section } from '@/state/store';
import { MAX_W_READ, MAX_W_WORK, SIDE_PANEL_W } from '@/theme/layout';
import { S } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

const EMPTY_LOOP = { on: false, a: 0, b: 4 };
const SPEEDS = [0.5, 0.75, 1] as const;
const INSTRUMENT_LABELS = {
  phin: 'studioInstPhin', guitar: 'studioInstGuitar', piano: 'studioInstPiano',
  khaen: 'studioInstKhaen', ranat: 'studioInstRanat',
} as const;

function SharedV13Score({ score, token }: { score: V13SharedScore; token: string }) {
  const { t } = useI18n();
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const instrument = score.instrument && Object.hasOwn(INSTRUMENT_LABELS, score.instrument) ? score.instrument : 'phin';
  const { compositionItems: items, tuning } = score;
  const bpm = typeof score.bpm === 'number' && score.bpm > 0 ? score.bpm : 0;
  const sheet = useMemo(() => {
    const beatMs = 60_000 / (bpm || 108);
    const timeline = timeEditorItems(items, bpm);
    // The score components expand the complete timeline into cells.
    let cursorMs = 0;
    let noteMs = 0;
    for (const { item, duration } of timeline) {
      cursorMs = Math.max(cursorMs + duration, item.endMs);
      if (item.type === 'note') noteMs += item.endMs - item.startMs;
    }
    if (!((bpm ? cursorMs : Math.max(cursorMs, noteMs)) / beatMs <= 4096)) return null;
    return compositionItemsToSheet(items, { ...score, bpm, instrument });
  }, [score, bpm, instrument, items]);
  const practise = async () => {
    setOpening(true);
    setProblem(null);
    try {
      if (await openSharedScore(token, score)) router.push('/score');
      else setProblem('sharingCouldNotLoadShareLink');
    } catch {
      setProblem('errSaveLocal');
    } finally {
      setOpening(false);
    }
  };

  return (
    <Stack gap={S.md}>
      <T v="h2" accessibilityRole="header">{score.title}</T>
      <Row wrap gap={S.xs}>
        <Badge label={t(INSTRUMENT_LABELS[instrument])} />
        <Badge label={bpm ? `${bpm} BPM` : t('freeTime')} />
      </Row>
      {sheet ? (
        <>
          <Button label={t('sharingListenPractice')} icon="play" big busy={opening} onPress={() => void practise()} />
          <T v="small" muted>{t('sharingListenPracticeHint')}</T>
          {problem ? <Notice tone="err">{t(problem)}</Notice> : null}
          <T v="h3" accessibilityRole="header">{t('tabOnly')}</T>
          <TabEngraving sheet={sheet} items={items} openMidi={Object.values(resolveTuning(instrument, tuning, score.capo).open)}
            displayMode="tab_only" selectedNoteIndex={null} paper />
          <T v="h3" accessibilityRole="header">{t('thaiTable')}</T>
          <Thai8RoomTable sheet={sheet} selectedNoteIndex={null} paper />
        </>
      ) : <Notice tone="warn">{t('sharingCouldNotLoadShareLink')}</Notice>}
    </Stack>
  );
}

function SharedSectionCard({
  section,
  instrument,
  localSectionId,
}: {
  section: Section;
  instrument: Instrument;
  localSectionId?: string;
}) {
  const { t } = useI18n();
  useSectionContext(section, instrument);
  const [speed, setSpeed] = useState<number>(1);
  const latencyMs = useLatencyMs();
  const totalBeats = Math.max(1, section.bars) * 4;
  const timeMap = useMemo(
    () => buildTimeMap(section.notes, section.bpm, totalBeats),
    [section.notes, section.bpm, totalBeats],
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
            {t('sharedSectionSummary', { notes: section.notes.length, bars: section.bars, bpm: section.bpm ?? '—' })}
          </T>
        </View>
        <Row gap={S.sm}>
          <Button
            label={player.playing ? t('btnStop') : t('sharingPlayScore')}
            icon={player.playing ? 'pause' : 'play'}
            kind={player.playing ? 'primary' : 'soft'}
            onPress={() => player.toggle()}
          />
          {localSectionId ? (
            <Button
              label={t('sharingPracticeFullScreen')}
              icon="music"
              kind="ghost"
              onPress={() => router.push(`/section/${localSectionId}?guest=1&mode=practice`)}
            />
          ) : null}
        </Row>
      </Row>

      <Row wrap gap={S.xs}>
        <T v="label" muted>{t('sharingSpeed')}</T>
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
  const { t } = useI18n();
  const { token: rawToken } = useLocalSearchParams<{ token: string }>();
  const token = String(rawToken ?? '').trim();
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

  const [retryKey, setRetryKey] = useState(0);
  const [needLogin, setNeedLogin] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // One result per (token, retry): loading is derived from a missing result, so the effect never
  // resets state synchronously (react-hooks/set-state-in-effect).
  type LinkResult = { key: string; doc: SharedLinkRecord | null; score?: V13SharedScore; status: number | null; msg: string | null };
  const requestKey = token ? `${token}#${retryKey}` : '';
  const [result, setResult] = useState<LinkResult | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    getSharedLink(token)
      .then((doc) => {
        if (active) setResult({ key: requestKey, doc, status: null, msg: null });
      })
      .catch(async (err: unknown) => {
        if (!active) return;
        if (!(err instanceof SharedLinkError && err.status === 410)) {
          try {
            const score = await getV13SharedScore(token);
            if (active) setResult({ key: requestKey, doc: null, score, status: null, msg: null });
            return;
          } catch (workerError) {
            if (!active) return;
            if (!(workerError instanceof SharedLinkError && workerError.status === 404) || (err instanceof SharedLinkError && err.status === 401)) err = workerError;
          }
        }
        if (err instanceof SharedLinkError) {
          setResult({ key: requestKey, doc: null, status: err.status ?? null, msg: friendlyError(err, t, t('sharingCouldNotLoadShareLink')) });
        } else {
          setResult({ key: requestKey, doc: null, status: null, msg: friendlyError(err, t, t('sharingCouldNotLoadShareLink')) });
        }
      });
    return () => {
      active = false;
    };
  }, [token, requestKey, t]);

  const current: LinkResult | null = token
    ? (result?.key === requestKey ? result : null)
    : { key: '', doc: null, status: 404, msg: t('sharingShareTokenMissing') };
  const loading = current === null;
  const remoteDoc = current?.doc ?? null;
  const v13Score = current?.score;
  const errorStatus = current?.status ?? null;
  const errorMsg = current?.msg ?? null;

  // Fall back to local store only when not explicitly revoked (410) and remote is unavailable
  const usingLocalFallback = !remoteDoc && !v13Score && errorStatus !== 410 && !!localProject;

  const displayTitle = remoteDoc?.title ?? localProject?.name ?? '';
  const displayInstrument: Instrument = remoteDoc?.instrument ?? localProject?.instrument ?? 'phin';
  const displayAuthor = remoteDoc?.author_name ?? (usingLocalFallback ? (user?.name ?? t('sharingProjectOwner')) : t('sharingProjectOwner'));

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
        <TopBar safeTop title={t('sharingSharedLink')} maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <View style={{ padding: S.xl, paddingTop: S.xxl, gap: S.md }} accessibilityRole="progressbar" accessibilityLabel={t('sharingLoadingSharedProject')}>
            <GlassSkeleton height={28} width="60%" />
            <GlassSkeleton height={120} />
            <GlassSkeleton height={16} width="80%" />
          </View>
        </Screen>
      </View>
    );
  }

  if (v13Score) {
    return (
      <View style={styles.root}>
        <TopBar safeTop title={v13Score.title} overline={t('sharingSharedLink')} maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <SharedV13Score score={v13Score} token={token} />
        </Screen>
      </View>
    );
  }

  if (!remoteDoc && !usingLocalFallback) {
    const isRevoked = errorStatus === 410;
    const isNotFound = errorStatus === 404;
    const heading = isRevoked || isNotFound
      ? t('sharingLinkExpiredOrRevoked', 'ลิงก์หมดอายุหรือถูกยกเลิก')
      : t('sharingTheShareLinkCannotBe');
    const hint = isRevoked
      ? t('sharingTheOwnerRevokedThisLink')
      : isNotFound
        ? t('sharingTheLinkMayHaveBeen')
        : (errorMsg ?? t('sharingCheckYourInternetConnectionAnd'));

    return (
      <View style={styles.root}>
        <TopBar safeTop title={t('sharingSharedLink')} maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack style={{ alignItems: 'center', padding: S.xl, paddingTop: S.xxl * 2 }} gap={S.lg}>
            <Mascot size={110} mood="oops" />
            <T v="h2" center accessibilityRole="header">{heading}</T>
            {isRevoked || isNotFound ? <T muted center>{hint}</T> : <GlassErrorCard message={hint} onRetry={() => setRetryKey((k) => k + 1)} />}
            <Row wrap>
              <Button label={t('sharingGoToHome')} onPress={() => router.replace('/')} />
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
      const copy = addProject(t('sharingCopy', { v1: remoteDoc.title }), remoteDoc.instrument);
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
          <Badge label={displayInstrument === 'phin' ? t('sharingPhin') : t('sharingGuitar')} />
          <T v="small" muted>
            {t('sharedAuthorAccess', { name: displayAuthor })}
          </T>
        </Row>
      </View>
    </Row>
  );

  const actionPanel = (
    <>
      {copiedId ? (
        <Notice tone="ok">
          {t('sharingCopiedToMyLibrary')}{' '}
          <T v="bodyBold" color={C.primaryInk} onPress={() => router.push(`/project/${copiedId}`)}>
            {t('sharingOpenProject')}
          </T>
        </Notice>
      ) : null}

      <Button label={t('sharingCopyToMyLibrary')} icon="copy" big onPress={onCopy} />

      {needLogin && !user ? (
        <Card>
          <T v="h3">{t('sharingSignInToCopy')}</T>
          <T v="small" muted>
            {t('sharingYouCanViewAndPractice')}
          </T>
          <Row wrap>
            <Button
              label={t('processingGoToAccount')}
              icon="user"
              onPress={() => router.push({ pathname: '/sign-in', params: { from: `/s/${token}` } })}
            />
            <Button label={t('sharingLater')} kind="ghost" onPress={() => setNeedLogin(false)} />
          </Row>
        </Card>
      ) : null}
    </>
  );

  const sectionsList = (
    <>
      <T v="h3" accessibilityRole="header">{t('sharedSectionHeading', { count: displaySections.length })}</T>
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
      <TopBar safeTop title={displayTitle} overline={t('sharingSharedLink')} maxWidth={topBarMaxWidth} />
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
