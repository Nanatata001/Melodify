import { router, useLocalSearchParams } from 'expo-router';
import { useI18n } from '@/lib/v13/i18n';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Share, TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Icon, type IconName } from '@/components/ui/icon';
import { Mascot } from '@/components/ui/mascot';
import { Badge, Card, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { TopBar } from '@/components/ui/top-bar';
import { confirmAction, shareUrl } from '@/components/share/confirm';
import { QrCode } from '@/components/share/qr-code';
import { useLayout } from '@/hooks/use-layout';
import { hasToken, publishCommunityProject, unpublishCommunityProject } from '@/lib/api';
import { createSharedLink, revokeSharedLink } from '@/lib/share-api';
import { updateProject, useStore } from '@/state/store';
import { MAX_W_READ, MAX_W_WORK, SIDE_PANEL_W } from '@/theme/layout';
import { R, S, TOUCH } from '@/theme/tokens';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function Option({ icon, title, hint, selected, disabled, badge, onPress }: {
  icon: IconName; title: string; hint: string; selected?: boolean; disabled?: boolean; badge?: string; onPress?: () => void;
}) {
  const { C } = useTheme();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: !!selected, disabled: !!disabled }} onPress={onPress} disabled={disabled}
      style={{
        flexDirection: 'row', gap: S.md, alignItems: 'flex-start', minHeight: TOUCH, padding: S.md, borderRadius: R.md, borderWidth: 1.5,
        borderColor: selected ? V13_DARK.accentBorder : V13_DARK.border, backgroundColor: selected ? V13_DARK.accentSoft : V13_DARK.glass1, opacity: disabled ? 0.5 : 1,
      }}>
      <Icon name={icon} color={selected ? C.primaryInk : C.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Row><T v="bodyBold">{title}</T>{badge ? <Badge label={badge} /> : null}</Row>
        <T v="small" muted>{hint}</T>
      </View>
      {selected ? <Icon name="check" color={C.primary} /> : null}
    </Pressable>
  );
}

export default function ShareScreen() {
  const { t } = useI18n();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { C } = useTheme();
  const styles = useThemedStyles((colors) => ({
    root: { flex: 1, backgroundColor: colors.bg },
    input: { minHeight: TOUCH, borderWidth: 1, borderColor: colors.lineInput, backgroundColor: colors.surface, borderRadius: R.md, paddingHorizontal: S.md, color: colors.ink },
    urlBox: { padding: S.md, borderRadius: V13_RADIUS.md, backgroundColor: V13_DARK.glass2 },
  }));
  const { isExpanded } = useLayout();
  const topBarMaxWidth = isExpanded ? MAX_W_WORK : MAX_W_READ;
  const project = useStore((s) => s.projects[id]);
  const sections = useStore((s) => s.sections);
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [rights, setRights] = useState(false);
  const [publicRights, setPublicRights] = useState(false);
  const [askingPublic, setAskingPublic] = useState(false);
  const [publicName, setPublicName] = useState(user?.name ?? '');
  const [asking, setAsking] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  if (!project) {
    return (
      <View style={styles.root}>
        <TopBar title={t('share')} safeTop maxWidth={topBarMaxWidth} />
        <Screen edges={[]} maxWidth={topBarMaxWidth}>
          <Stack style={{ alignItems: 'center', padding: S.xl }}>
            <Mascot size={96} mood="oops" />
            <T v="h3" center>{t('projectProjectNotFound')}</T>
            <Button label={t('sharingGoToHome')} onPress={() => router.replace('/')} />
          </Stack>
        </Screen>
      </View>
    );
  }

  const { vis, token } = project.share;
  const isLink = vis === 'link' && !!token;
  const publicId = project.share.publicId ?? null;
  const isPublic = vis === 'public' && !!publicId;
  const url = token ? shareUrl(token) : '';
  const fullShareUrl = token ? `https://${url}` : '';
  const publicUrl = publicId ? `https://melodify.app/community/${publicId}` : '';
  const everShared = !!token || project.share.revokedTokens.length > 0;
  const withRevoked = [...project.share.revokedTokens, ...(token ? [token] : [])];

  const enable = async () => {
    if (!serverBase || !user || !hasToken()) {
      setNote({ text: t('sharingSignInWithGoogleAnd'), tone: 'warn' });
      return;
    }
    const shareSections = project.sectionIds
      .map((sid) => sections[sid])
      .filter(Boolean)
      .map((section) => ({
        id: section.id,
        name: section.name,
        bpm: section.bpm,
        bars: section.bars,
        state: section.state,
        notes: section.notes,
      }));
    setLinkBusy(true);
    setNote(null);
    try {
      const created = await createSharedLink({
        project_id: project.id,
        title: project.name,
        instrument: project.instrument,
        snapshot: { instrument: project.instrument, sections: shareSections },
      });
      updateProject(project.id, { share: { ...project.share, vis: 'link', token: created.token, publicId: null } });
      setAsking(false);
      setNote({ text: t('sharingPrivateShareLinkCreated'), tone: 'ok' });
    } catch (error) {
      setNote({ text: error instanceof Error ? error.message : t('sharingCouldNotCreateTheShare'), tone: 'warn' });
    } finally {
      setLinkBusy(false);
    }
  };
  const setPrivate = async () => {
    setAsking(false);
    setAskingPublic(false);
    setPublicRights(false);
    if (isPublic && publicId) {
      try {
        await unpublishCommunityProject(publicId);
        updateProject(project.id, { share: { ...project.share, vis: 'private', publicId: null } });
        setNote({ text: t('sharingRemovedFromThePublicLibrary'), tone: 'ok' });
      } catch (error) {
        setNote({ text: error instanceof Error ? error.message : t('sharingCouldNotRemoveThisWork'), tone: 'warn' });
      }
      return;
    }
    if (!isLink || !token) return;
    setLinkBusy(true);
    try {
      await revokeSharedLink(token);
      updateProject(project.id, { share: { vis: 'private', token: null, revokedTokens: withRevoked } });
      setNote({ text: t('sharingSharingDisabledTheOldLink'), tone: 'ok' });
    } catch (error) {
      setNote({ text: error instanceof Error ? error.message : t('sharingCouldNotRevokeTheLink'), tone: 'warn' });
    } finally {
      setLinkBusy(false);
    }
  };
  const chooseLink = async () => {
    if (isLink) return;
    setAskingPublic(false);
    setPublicRights(false);
    if (isPublic && publicId) {
      try {
        await unpublishCommunityProject(publicId);
        updateProject(project.id, { share: { ...project.share, vis: 'private', publicId: null } });
      } catch (error) {
        setNote({ text: error instanceof Error ? error.message : t('sharingCouldNotChangeSharingSettings'), tone: 'warn' });
        return;
      }
    }
    if (everShared || rights) await enable();
    else setAsking(true);
  };
  const makePublic = async () => {
    if (!serverBase) { setNote({ text: t('sharingConfigureTheServerToUse'), tone: 'warn' }); return; }
    if (!user || !hasToken()) { router.push({ pathname: '/sign-in', params: { from: `/share/${project.id}` } }); return; }
    if (!publicRights) { setNote({ text: t('sharingConfirmPublishingRightsFirst'), tone: 'warn' }); return; }
    const publishable = project.sectionIds.map((sid) => sections[sid]).filter((section) => section && section.state !== 'none' && section.notes.length > 0);
    if (!publishable.length) { setNote({ text: t('sharingAddNotesToAtLeast'), tone: 'warn' }); return; }
    setPublishing(true);
    setNote(null);
    try {
      const publication = await publishCommunityProject({
        client_project_id: project.id,
        title: project.name,
        instrument: project.instrument,
        display_name: (publicName.trim() || user.name).slice(0, 32),
        snapshot: {
          instrument: project.instrument,
          sections: publishable.map((section) => ({
            id: section.id, name: section.name, bpm: section.bpm, bars: section.bars,
            state: section.state, notes: section.notes,
          })),
        },
      });
      const revoked = isLink && token ? [...project.share.revokedTokens, token] : project.share.revokedTokens;
      updateProject(project.id, { share: { ...project.share, vis: 'public', token: null, revokedTokens: revoked, publicId: publication.id } });
      setPublicRights(false);
      setAskingPublic(false);
      setNote({ text: t('sharingScorePublishedToThePublic'), tone: 'ok' });
    } catch (error) {
      setNote({ text: error instanceof Error ? error.message : t('sharingCouldNotPublishTryAgain'), tone: 'warn' });
    } finally {
      setPublishing(false);
    }
  };
  const revoke = () =>
    confirmAction(t('sharingRevokeThisLink'), t('sharingPeopleWithTheLinkWill'), t('sharingRevokeLink'), () => {
      if (!token) return;
      setLinkBusy(true);
      void revokeSharedLink(token)
        .then(() => {
          updateProject(project.id, { share: { vis: 'private', token: null, revokedTokens: withRevoked } });
          setNote({ text: t('sharingLinkRevoked'), tone: 'ok' });
        })
        .catch((error) => {
          setNote({ text: error instanceof Error ? error.message : t('sharingCouldNotRevokeTheLink'), tone: 'warn' });
        })
        .finally(() => setLinkBusy(false));
    }, 'danger');
  const markCopied = () => {
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };
  const copyText = async (targetUrl: string) => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(targetUrl);
        setNote({ text: t('sharingLinkCopied'), tone: 'ok' });
        markCopied();
      } else {
        await Share.share({ message: targetUrl });
        markCopied();
      }
    } catch {
      setNote({ text: t('sharingCouldNotCopyPressAnd'), tone: 'warn' });
    }
  };
  const copy = () => copyText(fullShareUrl);
  const send = async () => {
    try {
      await Share.share({ message: t('sharingListenToAndPracticeIn', { v1: project.name, v2: url }) });
    } catch {
      setNote({ text: t('sharingCouldNotOpenSharingTry'), tone: 'warn' });
    }
  };

  const secs = project.sectionIds.map((sid) => sections[sid]).filter(Boolean);
  const publishableCount = secs.filter((section) => section.state !== 'none' && section.notes.length > 0).length;

  const leftCard = (
    <Card>
      <T v="h3" accessibilityRole="header">{t('sharingWhoCanSeeThisProject')}</T>
      <View accessibilityRole="radiogroup" style={{ gap: S.sm }}>
        <Option icon="lock" title={t('sharingPrivate')} hint={t('sharingOnlyYou')} selected={!isLink && !isPublic && !asking && !askingPublic} onPress={() => void setPrivate()} />
        <Option icon="link" title={t('sharingAnyoneWithTheLink')} hint={t('sharingRecipientsCanViewListenAnd')} selected={isLink || asking} onPress={() => void chooseLink()} />
        <Option icon="compass" title={t('sharingPublic')} hint={t('sharingAnyoneCanFindViewAnd')} badge={t('sharingCommunityLibrary')} selected={isPublic || askingPublic} onPress={() => { setAsking(false); setAskingPublic(true); }} />
      </View>

      {asking && !isLink ? (
        <Stack>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: rights }} onPress={() => setRights((v) => !v)}
            style={{ flexDirection: 'row', gap: S.md, alignItems: 'center', minHeight: TOUCH }}>
            <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: rights ? C.primary : C.lineInput, backgroundColor: rights ? C.primary : C.surface, alignItems: 'center', justifyContent: 'center' }}>
              {rights ? <Icon name="check" size={18} color={C.onPrimary} /> : null}
            </View>
            <T v="small" style={{ flex: 1 }}>{t('sharingIHaveRightsToShare')}</T>
          </Pressable>
          <Button label={t('sharingCreatePrivateShareLink')} icon="link" busy={linkBusy} disabled={!rights || linkBusy} onPress={() => void enable()} />
        </Stack>
      ) : null}

      {askingPublic ? (
        <Stack>
          <T v="small" muted>{t('sharePublicScope', { count: publishableCount })}</T>
          <TextInput value={publicName || user?.name.slice(0, 32) || ''} onChangeText={setPublicName} maxLength={32} placeholder={t('sharingLibraryDisplayName')} placeholderTextColor={C.muted} accessibilityLabel={t('sharingPublicName')}
            style={styles.input} />
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: publicRights }} onPress={() => setPublicRights((value) => !value)}
            style={{ flexDirection: 'row', gap: S.md, alignItems: 'center', minHeight: TOUCH }}>
            <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: publicRights ? C.primary : C.lineInput, backgroundColor: publicRights ? C.primary : C.surface, alignItems: 'center', justifyContent: 'center' }}>
              {publicRights ? <Icon name="check" size={18} color={C.onPrimary} /> : null}
            </View>
            <T v="small" style={{ flex: 1 }}>{t('sharingIHaveRightsToPublish')}</T>
          </Pressable>
          <Button label={isPublic ? t('sharingUpdatePublicVersion') : t('sharingPublishScore')} icon="compass" busy={publishing} disabled={publishing || !publicRights || !(publicName.trim() || user?.name.trim())} onPress={() => void makePublic()} />
          <Button label={t('btnCancel')} kind="ghost" disabled={publishing} onPress={() => { setAskingPublic(false); setPublicRights(false); }} />
        </Stack>
      ) : null}

      {isLink ? (
        <Stack>
          <View accessibilityLabel={t('sharingLink', { v1: url })} style={styles.urlBox}>
            <T v="num" selectable>{fullShareUrl}</T>
          </View>
          <View style={{ alignItems: 'center', paddingVertical: S.sm }}>
            <QrCode value={fullShareUrl} size={180} />
            <T v="label" muted style={{ marginTop: S.xs }}>{t('sharingScanTheQrCodeTo')}</T>
          </View>
          <Row wrap>
            <Button label={copied ? t('sharingCopied') : t('sharingCopyLink')} icon={copied ? 'check' : 'copy'} onPress={copy} />
            <Button label={t('sharingShareWithOthers')} kind="soft" icon="share" onPress={send} />
            <Button label={t('sharingPreviewAsARecipient')} kind="ghost" icon="eye" onPress={() => router.push(`/s/${token}`)} />
          </Row>
        </Stack>
      ) : null}
    </Card>
  );

  const rightContent = isLink ? (
    <>
      <Card>
        <T v="h3" accessibilityRole="header">{t('sharingWhatCanRecipientsDo')}</T>
        {([
          [true, t('sharingViewTheScoreAndTab')],
          [true, t('sharingListenSlowDownAndLoop')],
          [true, t('sharingCopyToEditInTheir')],
          [false, t('sharingEditYourOriginalProject')],
          [false, t('sharingSeeYourOtherProjectsOr')],
        ] as const).map(([y, t]) => (
          <Row key={t} gap={S.md}>
            <Icon name={y ? 'check' : 'x'} size={20} color={y ? C.mintInk : C.roseInk} />
            <T v="small" style={{ flex: 1 }}>{t}</T>
          </Row>
        ))}
      </Card>

      <Card>
        <T v="h3" accessibilityRole="header">{t('sharingAudioRecipientsHear')}</T>
        <T v="small" muted>{t('sharingRecipientsHearOriginalAudioFor')}</T>
        {secs.map((s) => (
          <Row key={s.id} gap={S.md}>
            <Icon name={s.stored ? 'headphones' : 'music'} size={20} color={s.stored ? C.mintInk : C.muted} />
            <T v="small" style={{ flex: 1 }}>{s.name}: {s.stored ? t('sharingOriginalAudio') : t('sharingSynthesizedNotes')}</T>
          </Row>
        ))}
      </Card>

      <Card>
        <T v="h3" accessibilityRole="header">{t('sharingRevokeLink')}</T>
        <T v="small" muted>{t('sharingRevokeAMisdirectedLinkOr')}</T>
        <Button label={t('sharingRevokeLink')} kind="danger" icon="x" busy={linkBusy} disabled={linkBusy} onPress={revoke} />
      </Card>
    </>
  ) : isPublic ? (
    <>
      <Card>
        <T v="h3">{t('sharingInThePublicLibrary')}</T>
        <T v="small" muted>{t('sharingOthersCanLikeTheScore')}</T>
        <View style={styles.urlBox}>
          <T v="num" selectable>{publicUrl}</T>
        </View>
        <View style={{ alignItems: 'center', paddingVertical: S.sm }}>
          <QrCode value={publicUrl} size={180} />
          <T v="label" muted style={{ marginTop: S.xs }}>{t('sharingScanTheQrCodeToDetail')}</T>
        </View>
        <Row wrap>
          <Button label={copied ? t('sharingCopied') : t('sharingCopyLink')} icon={copied ? 'check' : 'copy'} onPress={() => void copyText(publicUrl)} />
          <Button label={t('sharingViewPublicPage')} kind="soft" icon="eye" onPress={() => router.push({ pathname: '/community/[id]', params: { id: publicId } })} />
          <Button label={t('sharingUpdatePublicVersion')} kind="soft" icon="music" onPress={() => setAskingPublic(true)} />
          <Button label={t('sharingRemoveFromLibrary')} kind="danger" icon="lock" onPress={() => void setPrivate()} />
        </Row>
      </Card>
      <Card>
        <T v="h3">{t('sharingNoteEditSuggestions')}</T>
        <T v="small" muted>{t('sharingOpenThePublicPageTo')}</T>
        <Button label={t('sharingReviewSuggestions')} kind="soft" icon="flag" onPress={() => router.push({ pathname: '/community/[id]', params: { id: publicId } })} />
      </Card>
    </>
  ) : (
    <Notice icon="lock">{t('sharingPrivateProjectsHaveNoShare')}</Notice>
  );

  return (
    <View style={styles.root}>
      <TopBar title={project.name} overline={t('share')} safeTop maxWidth={topBarMaxWidth} />
      <Screen edges={[]} maxWidth={topBarMaxWidth}>
        {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}

        {isExpanded ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: S.lg }}>
            <View style={{ flex: 1, minWidth: 0, gap: S.lg }}>{leftCard}</View>
            <View style={{ width: SIDE_PANEL_W, gap: S.lg }}>{rightContent}</View>
          </View>
        ) : (
          <>
            {leftCard}
            {rightContent}
          </>
        )}
      </Screen>
    </View>
  );
}
