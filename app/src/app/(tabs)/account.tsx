import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { LANG_LABELS, SUPPORTED_LANGS, useI18n } from '@/lib/v13/i18n';
import { ServerCard } from '@/components/account/server-card';
import { SignInReadiness } from '@/components/account/sign-in-readiness';
import { LatencyControl } from '@/components/score/latency-control';
import { confirmAction } from '@/components/share/confirm';
import { getCommunityProfile, hasToken, type CommunityProfile } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { FadeIn } from '@/components/ui/motion';
import { Badge, Card, Divider, Notice, Row, Screen, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { LocalDataNotCleared, type LocalDataPart } from '@/lib/v13/storage';
import { clearPendingDraft } from '@/state/persistence';
import { deleteAccountAndData, getState, recoverLegacyWorkspace, resetDraft, setShowVib, setState, signOut, useStore, wipeLocalData } from '@/state/store';
import { S, shadowsFor, TOUCH } from '@/theme/tokens';
import { GlassCard } from '@/components/v13/glass/primitives';
import { patchV13Prefs } from '@/state/v13-store';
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
      if (typeof result?.rank?.name !== 'string') throw new Error(t('accountCouldNotLoadRank'));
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

// Whole row toggles, so the touch target is the row, not the small web switch.
function SwitchRow({ title, sub, label, value, onChange }: { title: string; sub: string; label: string; value: boolean; onChange: (v: boolean) => void }) {
  const { C } = useTheme();
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={() => onChange(!value)}>
      <Row style={{ minHeight: TOUCH, justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <T v="bodyBold">{title}</T>
          <T v="small" muted>{sub}</T>
        </View>
        <View aria-hidden pointerEvents="none">
          <Switch value={value} onValueChange={onChange} accessible={false} focusable={false}
            trackColor={{ true: C.primaryInk, false: C.lineStrong }} thumbColor={C.surface}
            {...(Platform.OS === 'web' ? { activeThumbColor: C.surface } : {})} />
        </View>
      </Row>
    </Pressable>
  );
}

export default function Account() {
  const { t, lang, setLang } = useI18n();
  const { C } = useTheme();
  const styles = useThemedStyles((colors, isDark) => ({
    page: { maxWidth: 720, paddingTop: S.xxl, gap: S.lg },
    advancedToggle: { flexDirection: 'row', alignItems: 'center', gap: S.sm, minHeight: TOUCH, paddingVertical: S.sm },
    backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: S.lg, backgroundColor: colors.scrim },
    dialog: { width: '100%', maxWidth: 480, maxHeight: '85%', gap: S.md, padding: S.xl, backgroundColor: V13_DARK.glassModal, borderColor: V13_DARK.borderStrong, borderWidth: 1, borderRadius: V13_RADIUS.lg, ...shadowsFor(isDark).shadow2 },
    closeBtn: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
    privacyScroll: { maxHeight: 360 },
  }));
  const user = useStore((s) => s.user);
  const legacyAvailable = useStore((s) => s.legacyAvailable);
  const serverBase = useStore((s) => s.serverBase);
  const tips = useStore((s) => s.tips);
  const showVib = useStore((s) => s.showVib);
  // `left`: what a wipe could not remove from the device; the note then offers a retry.
  const [note, setNote] = useState<{ tone: 'ok' | 'err'; text: string; left?: LocalDataPart[] } | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const clearLocal = () => {
    setClearing(true);
    setNote(null);
    void wipeLocalData()
      .then(() => setNote({ tone: 'ok', text: t('accountLocalDataCleared') }), (e: unknown) => setNote({
        tone: 'err', text: t('accountClearIncomplete'), left: e instanceof LocalDataNotCleared ? e.parts : ['projects', 'audio'],
      }))
      .then(() => clearPendingDraft().catch(() => undefined))
      .then(() => resetDraft(null))
      .finally(() => setClearing(false));
  };

  const wipeLocal = () =>
    confirmAction(t('accountClearLocalData'), t('accountThisClearsProjectsSectionsV'), t('accountClearLocalDataDetail'), clearLocal, 'danger');

  const signOutHere = () => {
    setSigningOut(true);
    setNote(null);
    signOut()
      .catch(() => setNote({ tone: 'err', text: t('accountCouldNotSignOutTry') }))
      .finally(() => setSigningOut(false));
  };

  const wipeAccount = () =>
    confirmAction(t('deleteAccountConfirmTitle'), t('accountYourAccountProjectsSectionsNotes'), t('accountDeleteAccountPermanently'), () => {
      setDeleting(true);
      setNote(null);
      void deleteAccountAndData()
        .then(async (res) => {
          await clearPendingDraft().catch(() => undefined);
          resetDraft(null);
          setNote(res.notCleared ? { tone: 'err', text: t('accountDeletedLocalLeft'), left: res.notCleared } : {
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
    <Screen hasNav contentStyle={styles.page}>
      <GlassCard elevated style={{ backgroundColor: V13_DARK.glassModal, gap: S.xs }}>
        <T v="h1" accessibilityRole="header">{t('settingsTitle')}</T>
        <T v="small" muted>{t('settingsSub')}</T>
      </GlassCard>
      {note?.left ? (
        <Notice tone="err">
          <Stack gap={S.sm}>
            <T v="small" color={C.roseInk}>{`${note.text}\n${t(note.left.length > 1 ? 'accountLeftBoth' : note.left[0] === 'audio' ? 'accountLeftAudio' : 'accountLeftProjects')}`}</T>
            <Button label={t('processingTryAgain')} kind="soft" icon="repeat" busy={clearing} disabled={clearing || deleting} onPress={clearLocal} />
          </Stack>
        </Notice>
      ) : note ? <Notice tone={note.tone}>{note.text}</Notice> : null}

      <Card>
        <T v="h2" accessibilityRole="header">{t('settingsSecAccount', 'บัญชี')}</T>
        {user ? (
          <Stack gap={S.xs}>
            <Row gap={S.sm} wrap style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <T v="bodyBold">{user.name}</T>
                <T v="small" muted>{user.email}</T>
              </View>
              <Button label={t('authLogoutBtn')} kind="ghost" busy={signingOut} disabled={signingOut} onPress={signOutHere} />
            </Row>
            <T v="small" muted>{t('accountSigningOutKeepsYourWork')}</T>
          </Stack>
        ) : (
          <Stack gap={S.sm}>
            <T v="small" muted>{t('accountSignInToSync')}</T>
            <Button label={t('accountSignInToMelodify')} icon="user" onPress={() => router.push('/sign-in')} />
          </Stack>
        )}
        {!user && serverBase ? <SignInReadiness compact /> : null}
        {legacyAvailable && (!serverBase || user) ? (
          <Stack gap={S.sm}>
            <Divider />
            <T v="bodyBold">{t('accountRecoverWorkFromThisDevice')}</T>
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
          </Stack>
        ) : null}
        <CommunityRankCard />
        <Divider />
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} aria-expanded={advanced}
          onPress={() => setAdvanced((open) => !open)} style={styles.advancedToggle}>
          <View style={{ flex: 1 }}>
            <T v="bodyBold">{t('accountAdvancedSettings')}</T>
            <T v="small" muted>{t('accountTranscriptionServerAndDemoMode')}</T>
          </View>
          <Icon name={advanced ? 'up' : 'down'} color={C.muted} size={20} />
        </Pressable>
        {advanced ? <FadeIn><ServerCard embedded /></FadeIn> : null}
      </Card>

      <Card>
        <T v="h2" accessibilityRole="header">{t('settingsSecLanguage', 'ภาษา')}</T>
        <Row style={{ flexWrap: 'wrap', gap: S.sm }}>
          {SUPPORTED_LANGS.map((code) => (
            <Button key={code} label={LANG_LABELS[code].label.replace(/ \(.*\)$/, '')} kind={code === lang ? 'soft' : 'ghost'}
              accessibilityLabel={LANG_LABELS[code].label} onPress={() => setLang(code)} />
          ))}
        </Row>
        <Divider />
        <T v="bodyBold">{t('accountPreferences')}</T>
        <SwitchRow title={t('accountTips')} sub={t('accountShowShortTipsOnFirst')} label={t('accountToggleTips')} value={tips} onChange={(v) => setState({ tips: v })} />
        <Row gap={S.sm} wrap style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ flex: 1, minWidth: 160 }}>
            <T v="bodyBold">{t('accountTutorial', 'บทแนะนำการใช้งาน')}</T>
            <T v="small" muted>{t('accountTutorialSub', 'ดูป๊อปอัพแนะนำปุ่มต่าง ๆ ในหน้าแรกอีกครั้ง')}</T>
          </View>
          <Button label={t('accountTutorialBtn', 'เปิดบทแนะนำ')} kind="soft" icon="play"
            onPress={() => { patchV13Prefs({ coachDismissed: false }); router.navigate('/'); }} />
        </Row>
        <SwitchRow title={t('accountShowVibratoExperimental')} sub={t('accountShowAGreyWavyLine')} label={t('accountToggleVibratoDisplay')} value={showVib} onChange={setShowVib} />
        <Divider />
        <T v="bodyBold">{t('accountAudioSync')}</T>
        <LatencyControl />
      </Card>

      <Card style={{ borderColor: C.roseSoft }}>
        <T v="h2" accessibilityRole="header">{t('settingsSecData', 'ข้อมูลและความเป็นส่วนตัว')}</T>
        <Pressable accessibilityRole="button" accessibilityLabel={t('accountOpenPrivacyPolicy')} onPress={() => setPrivacyOpen(true)}
          style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <T>{t('accountPrivacyPolicy')}</T>
          <Icon name="right" color={C.muted} />
        </Pressable>
        <Divider />
        <Stack gap={S.sm}>
          <T v="bodyBold" color={C.roseInk}>{t('accountDataAndAccount')}</T>
          {user ? <T v="small" muted>{t('accountClearDataOnThisDevice')}</T> : null}
          <Button label={t('accountClearLocalDataDetail')} kind="soft" icon="trash" busy={clearing} disabled={deleting || clearing} onPress={wipeLocal} />
          {user ? <Button label={t('accountDeleteAccountAndAllData')} kind="danger" icon="trash" busy={deleting} disabled={deleting || clearing} onPress={wipeAccount} /> : null}
        </Stack>
        <Divider />
        <Row style={{ justifyContent: 'space-between' }}><T>{t('accountVersion')}</T><T v="num" muted>{Constants.expoConfig?.version ?? '-'}</T></Row>
      </Card>

      <Modal visible={privacyOpen} transparent animationType="fade" accessibilityLabel={t('accountPrivacyPolicy')} onRequestClose={() => setPrivacyOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable accessible={false} tabIndex={-1} style={StyleSheet.absoluteFill} onPress={() => setPrivacyOpen(false)} />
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
