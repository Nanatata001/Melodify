import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Switch, View } from 'react-native';

import { useI18n } from '@/lib/v13/i18n';
import { ServerCard } from '@/components/account/server-card';
import { SignInReadiness } from '@/components/account/sign-in-readiness';
import { LatencyControl } from '@/components/score/latency-control';
import { confirmAction } from '@/components/share/confirm';
import { getCommunityProfile, hasToken, type CommunityProfile } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Badge, Card, Divider, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { useLayout } from '@/hooks/use-layout';
import { clearPendingDraft } from '@/state/persistence';
import { deleteAccountAndData, getState, recoverLegacyWorkspace, resetDraft, setShowVib, setState, useStore, wipeLocalData } from '@/state/store';
import { S, shadowsFor, TOUCH } from '@/theme/tokens';
import { GlassCard } from '@/components/v13/glass/primitives';
import { V13_DARK, V13_RADIUS } from '@/theme/v13-tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

function CommunityRankCard() {
  const { t } = useI18n();
  const { C } = useTheme();
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [profile, setProfile] = useState<CommunityProfile | null>(null);
  const [loadedFor, setLoadedFor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const key = user && serverBase ? `${serverBase}:${user.email}` : '';

  useEffect(() => {
    if (!key || !hasToken()) return;
    let active = true;
    getCommunityProfile().then((result) => {
      if (!active) return;
      setProfile(result);
      setError(null);
      setLoadedFor(key);
    }).catch((e: unknown) => {
      if (!active) return;
      setError(e instanceof Error ? e.message : t('accountCouldNotLoadRank'));
      setLoadedFor(key);
    });
    return () => { active = false; };
  }, [key, t]);

  if (!user || !serverBase) return null;
  if (!hasToken()) return (
    <Card>
      <T v="h3">{t('accountCommunityRank')}</T>
      <T v="small" muted>{t('accountSignInToSeeYour')}</T>
      <Button label={t('btnLogin')} kind="soft" icon="user" onPress={() => router.push('/sign-in')} />
    </Card>
  );
  return (
    <Card>
      <T v="h3">{t('accountCommunityRank')}</T>
      {loadedFor !== key ? <T v="small" muted>{t('accountLoadingRank')}</T> : error ? <Notice tone="warn">{error}</Notice> : profile ? (
        <>
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="h2" color={C.primaryInk}>{profile.rank.name}</T>
            <Badge label={t('accountLevel', { v1: profile.rank.level })} />
          </Row>
          <T v="small" muted>{t('acceptedRankSummary', { count: profile.rank.accepted_edits })}</T>
          {profile.rank.next ? <T v="label" color={C.primaryInk}>{t('nextRankProgress', { count: profile.rank.next.accepted_edits - profile.rank.accepted_edits, rank: profile.rank.next.name })}</T> : <T v="label" color={C.mintInk}>{t('accountHighestRankReached')}</T>}
        </>
      ) : null}
    </Card>
  );
}

export default function Account() {
  const { t } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    page: { maxWidth: 720, paddingTop: S.xxl, gap: S.lg },
    widePage: { maxWidth: 1064, paddingHorizontal: S.xxl },
    columns: { flexDirection: 'row', gap: S.xl, alignItems: 'flex-start' },
    group: { gap: S.lg },
    column: { flex: 1, minWidth: 0 },
    advanced: { paddingVertical: S.sm },
    advancedToggle: { flexDirection: 'row', alignItems: 'center', gap: S.sm, minHeight: TOUCH, paddingVertical: S.sm },
    backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 480, maxHeight: '85%', gap: S.md, padding: S.xl, backgroundColor: V13_DARK.glassModal, borderColor: V13_DARK.borderStrong, borderWidth: 1, borderRadius: V13_RADIUS.lg, ...shadowsFor(isDark).shadow2 },
    closeBtn: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
    privacyScroll: { maxHeight: 360 },
  }));
  const { contentWidth, isCompact } = useLayout({ hasNav: true });
  const wide = contentWidth >= 960;
  const user = useStore((s) => s.user);
  const legacyAvailable = useStore((s) => s.legacyAvailable);
  const serverBase = useStore((s) => s.serverBase);
  const tips = useStore((s) => s.tips);
  const showVib = useStore((s) => s.showVib);
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const wipeLocal = () =>
    confirmAction(t('accountClearLocalData'), t('accountThisClearsProjectsSectionsV'), t('accountClearLocalDataDetail'), () => {
      void wipeLocalData()
        .then(() => clearPendingDraft().catch(() => undefined))
        .then(() => {
          resetDraft(null);
          setNote({ tone: 'ok', text: t('accountLocalDataCleared') });
        });
    }, 'warn');

  const wipeAccount = () =>
    confirmAction(t('deleteAccountConfirmTitle'), t('accountYourAccountProjectsSectionsNotes'), t('accountDeleteAccountPermanently'), () => {
      setDeleting(true);
      setNote(null);
      void deleteAccountAndData()
        .then(async (res) => {
          await clearPendingDraft().catch(() => undefined);
          resetDraft(null);
          setNote({
            tone: 'ok',
            text: res.status === 'pending'
              ? t('accountAccountDeletionRequestedDataOn')
              : t('deleteAccountDone'),
          });
        })
        .catch((e: unknown) => {
          setNote({ tone: 'err', text: e instanceof Error ? e.message : t('accountCouldNotDeleteTheAccount') });
        })
        .finally(() => setDeleting(false));
    }, 'danger');

  return (
    <Screen hasNav contentStyle={[styles.page, wide && styles.widePage]}>
      <GlassCard elevated style={{ backgroundColor: V13_DARK.glassModal, gap: S.xs }}>
        <T v="h1" accessibilityRole="header">{t('settingsTitle')}</T>
        <T v="small" muted>{t('settingsSub')}</T>
      </GlassCard>
      {isCompact ? (
        <Button label={user ? t('accountManageAccount') : t('btnLogin')} icon="user" kind="ghost" onPress={() => router.push('/sign-in')} />
      ) : null}
      {!user && serverBase ? <SignInReadiness compact /> : null}
      {legacyAvailable && (!serverBase || user) ? (
        <Card>
          <T v="h3">{t('accountRecoverWorkFromThisDevice')}</T>
          <T v="small" muted>{t('accountWorkSavedBeforeAccountsWere')}</T>
          <Button label={t('accountRecoverPreviousWork')} kind="soft" onPress={() =>
            confirmAction(t('accountImportPreviousWorkIntoThis'), t('accountConfirmThatTheWorkOn'), t('accountImportWork'), () => {
              if (recoverLegacyWorkspace()) setNote({
                tone: 'ok',
                text: getState().legacyAvailable
                  ? t('accountProjectsImportedClearYourCurrent')
                  : t('accountPreviousWorkImported'),
              });
            })
          } />
        </Card>
      ) : null}
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}
      <CommunityRankCard />

      <View style={wide ? styles.columns : styles.group}>
        <View style={[styles.group, wide && styles.column]}>
          <Card>
            <T v="h3">{t('accountPreferences')}</T>
            <Divider />
            <Row style={{ minHeight: TOUCH, justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <T v="bodyBold">{t('accountTips')}</T>
                <T v="small" muted>{t('accountShowShortTipsOnFirst')}</T>
              </View>
              <Switch value={tips} onValueChange={(v) => setState({ tips: v })} accessibilityLabel={t('accountToggleTips')}
                trackColor={{ true: C.primaryInk, false: C.lineStrong }} thumbColor={C.surface}
                {...(Platform.OS === 'web' ? { activeThumbColor: C.surface } : {})} />
            </Row>
            <Row style={{ minHeight: TOUCH, justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <T v="bodyBold">{t('accountShowVibratoExperimental')}</T>
                <T v="small" muted>{t('accountShowAGreyWavyLine')}</T>
              </View>
              <Switch value={showVib} onValueChange={setShowVib} accessibilityLabel={t('accountToggleVibratoDisplay')}
                trackColor={{ true: C.primaryInk, false: C.lineStrong }} thumbColor={C.surface}
                {...(Platform.OS === 'web' ? { activeThumbColor: C.surface } : {})} />
            </Row>
            <Divider />
            <T v="bodyBold">{t('accountAudioSync')}</T>
            <LatencyControl />
          </Card>

        </View>
        <View style={[styles.group, wide && styles.column]}>
          <Card style={styles.advanced}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} aria-expanded={advanced}
              onPress={() => setAdvanced((open) => !open)} style={styles.advancedToggle}>
              <View style={{ flex: 1 }}>
                <T v="bodyBold">{t('accountAdvancedSettings')}</T>
                <T v="small" muted>{t('accountTranscriptionServerAndDemoMode')}</T>
              </View>
              <Icon name={advanced ? 'up' : 'down'} color={C.muted} size={20} />
            </Pressable>
            {advanced ? <ServerCard embedded /> : null}
          </Card>

          <Card>
            <T v="h3">{t('accountAbout')}</T>
            <Row style={{ justifyContent: 'space-between' }}><T>{t('accountVersion')}</T><T v="num" muted>{Constants.expoConfig?.version ?? '-'}</T></Row>
            <Divider />
            <Pressable accessibilityRole="button" accessibilityLabel={t('accountOpenPrivacyPolicy')} onPress={() => setPrivacyOpen(true)}
              style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <T>{t('accountPrivacyPolicy')}</T>
              <Icon name="right" color={C.muted} />
            </Pressable>
          </Card>

          <Card style={{ borderColor: C.roseSoft }}>
            <Stack gap={S.sm}>
              <T v="h3" color={C.roseInk}>{t('accountDataAndAccount')}</T>
              <T v="small" muted>{t('accountClearDataOnThisDevice')}</T>
              <Button label={t('accountClearLocalDataDetail')} kind="soft" icon="trash" disabled={deleting} onPress={wipeLocal} />
              <Button label={t('accountDeleteAccountAndAllData')} kind="danger" icon="trash" busy={deleting} disabled={deleting} onPress={wipeAccount} />
            </Stack>
          </Card>
        </View>
      </View>

      <Modal visible={privacyOpen} transparent animationType="fade" accessibilityLabel={t('accountPrivacyPolicy')} onRequestClose={() => setPrivacyOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.dialog} accessibilityViewIsModal>
            <Row style={{ justifyContent: 'space-between', alignSelf: 'stretch' }}>
              <T v="h2" accessibilityRole="header">{t('accountPrivacyPolicy')}</T>
              <Pressable accessibilityRole="button" accessibilityLabel={t('accountCloseDialog')} onPress={() => setPrivacyOpen(false)} style={styles.closeBtn}>
                <Icon name="x" size={20} color={C.muted} />
              </Pressable>
            </Row>
            <ScrollView style={styles.privacyScroll} contentContainerStyle={{ gap: S.md }}>
              <Stack gap={S.xs}>
                <T v="bodyBold">{t('accountLocalStorage')}</T>
                <T v="small" muted>
                  {t('accountProjectsSectionsAndNotesAre')}
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">{t('accountAudioProcessingWithConsent')}</T>
                <T v="small" muted>
                  {t('accountAudioFilesAndRecordingsAre')}
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">{t('accountTemporaryAudioStorageUpTo')}</T>
                <T v="small" muted>
                  {t('accountIfYouChooseToKeep')}
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">{t('accountPublicShareLinks')}</T>
                <T v="small" muted>
                  {t('accountPublicShareLinksExposeOnly')}
                </T>
              </Stack>
              <Stack gap={S.xs}>
                <T v="bodyBold">{t('accountDeletingDataAndAccounts')}</T>
                <T v="small" muted>
                  {t('accountInSettingsYouCanClear')}
                </T>
              </Stack>
            </ScrollView>
            <Button label={t('btnClose')} block onPress={() => setPrivacyOpen(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
