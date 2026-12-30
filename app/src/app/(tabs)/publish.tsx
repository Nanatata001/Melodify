import * as DocumentPicker from 'expo-document-picker';
import { friendlyError } from '@/lib/v13/friendly-error';
import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Platform, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { confirmAction, shareUrl } from '@/components/share/confirm';
import { QrCode } from '@/components/share/qr-code';
import { Icon } from '@/components/ui/icon';
import { GlassSegmented, GlassIconButton } from '@/components/v13/glass/controls';
import { GlassButton, GlassCard } from '@/components/v13/glass/primitives';
import { PROJECT_KEY_LABELS } from '@/components/v13/home/project-key';
import { ExportForm, type ExportFormat } from '@/components/v13/publish/export-form';
import { deliverTextFile, exportBaseName, isObject, isStudioProject } from '@/components/v13/publish/project-files';
import { PUBLISH_COPY } from '@/components/v13/publish/strings';
import type { ProjectWithCorrectionHistory } from '@/components/v13/score/editor-items';
import {
  buildShareSnapshot,
  buildTeamCorrectionPayload,
  compositionItemsToPitchEvents,
  createV13Share,
  listV13Shares,
  revokeV13Share,
  type V13ShareExpiry,
  type V13ShareLink,
} from '@/lib/v13/backend-bridge';
import { resolveCapo } from '@/lib/music';
import { exportSheetToMidi } from '@/lib/v13/export-midi';
import { exportSheetToMusicXml } from '@/lib/v13/export-musicxml';
import { printHtml, scorePagesToPdf } from '@/lib/v13/export-pdf';
import { exportPrintableA4Html, exportSheetToTabText, scorePages } from '@/lib/v13/export-tab';
import { exportProjectToVideo, videoFormat, videoRange, type VideoLength } from '@/lib/v13/export-video';
import { exportProjectToWav, type WavLoudness } from '@/lib/v13/export-wav';
import { DATE_LOCALE, useI18n } from '@/lib/v13/i18n';
import { importMusicXml } from '@/lib/v13/import-musicxml';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import { keepBackupMedia } from '@/lib/v13/storage';
import { createV13Project, getActiveV13Project, getV13State, patchV13Ui, useV13Store } from '@/state/v13-store';
import { useStore } from '@/state/store';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';

export default function PublishScreen() {
  const { t, lang } = useI18n();
  const { width } = useWindowDimensions();
  const project = useV13Store((s): ProjectWithCorrectionHistory | null => getActiveV13Project(s));
  const fingeringPref = useV13Store((s) => s.prefs.fingeringPref);
  const pdfPrintMode = useV13Store((s) => s.ui.pdfPrintMode);
  const user = useStore((s) => s.user);
  const serverBase = useStore((s) => s.serverBase);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [recording, setRecording] = useState<AbortController | null>(null);
  const loopOn = useV13Store((s) => s.transport.loopOn);
  const videoAvailable = useMemo(() => Platform.OS === 'web' && !!videoFormat(), []);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareExpiry, setShareExpiry] = useState<'7' | '30' | 'never'>('7');
  const [shares, setShares] = useState<{ projectId: string; owner: typeof user; rows: V13ShareLink[] } | null>(null);
  const [shareLoadFailed, setShareLoadFailed] = useState(false);
  const [shareReload, setShareReload] = useState(0);
  const shareListRequest = useRef<Promise<void>>(undefined);
  const wavAvailable = Platform.OS === 'web' && typeof OfflineAudioContext !== 'undefined';
  const projectId = project?.id;
  const projectShares = shares && shares.owner === user && shares.projectId === projectId ? shares.rows : [];

  useEffect(() => {
    if (!user || !projectId) return;
    let cancelled = false;
    // projectApiRequest can throw synchronously when there is no session.
    shareListRequest.current = Promise.resolve()
      .then(() => listV13Shares(projectId))
      .then((rows) => {
        if (cancelled) return;
        setShareLoadFailed(false);
        setShares({ projectId, owner: user, rows });
      })
      .catch(() => { if (!cancelled) setShareLoadFailed(true); });
    return () => {
      cancelled = true;
      shareListRequest.current = undefined;
    };
  }, [user, projectId, shareReload]);

  // Only the fields the notation reads, so a rename or a mix change does not redraw the preview.
  const { compositionItems, bpm, instrument, tuning, capo, strings, musicalKey } = project ?? {};
  const sheet = useMemo(
    () => (compositionItems ? compositionItemsToSheet(compositionItems, { bpm, instrument, tuning, capo, strings, musicalKey, fingeringPref }) : null),
    [compositionItems, bpm, instrument, tuning, capo, strings, musicalKey, fingeringPref],
  );

  const restoreProject = async (format: 'json' | 'musicxml') => {
    if (fileBusy) return;
    const isXml = format === 'musicxml';
    const invalidFile = isXml ? t(PUBLISH_COPY.musicXmlImportFailed) : t('dbImportBad');
    // Web pickers may leave their promise pending on cancel.
    if (Platform.OS !== 'web') setFileBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: isXml ? '*/*' : ['application/json', 'text/json', 'application/octet-stream'],
        copyToCacheDirectory: true,
        base64: false,
      });
      if (picked.canceled) return;
      setFileBusy(true);
      const [asset] = picked.assets;
      const extension = isXml ? /\.(?:musicxml|xml)$/i : /\.json$/i;
      let contents: string;
      try {
        if (!extension.test(asset.name)) throw new Error(invalidFile);
        contents = Platform.OS === 'web'
          ? await (asset.file ? asset.file.text() : fetch(asset.uri).then((result) => result.text()))
          : await FileSystem.readAsStringAsync(asset.uri);
      } finally {
        if (Platform.OS === 'web' && asset.uri.startsWith('blob:')) URL.revokeObjectURL(asset.uri);
      }
      if (isXml) {
        let check = false;
        const imported = importMusicXml(contents, () => { check = true; });
        createV13Project({ ...imported, title: imported.title || asset.name.replace(extension, '') });
        setStatusMsg(t(check ? 'publishMusicXmlCheck' : PUBLISH_COPY.musicXmlImported));
        return;
      }
      const parsed: unknown = JSON.parse(contents);
      const backup = isObject(parsed) && 'studio' in parsed ? parsed.studio : parsed;
      if (!isStudioProject(backup)) throw new Error(invalidFile);
      createV13Project({
        ...backup,
        id: `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        cloudProjectId: null,
        updatedAt: Date.now(),
      });
      setStatusMsg(t('dbImported'));
    } catch {
      setStatusMsg(invalidFile);
    } finally {
      setFileBusy(false);
    }
  };

  const defaultName = project ? exportBaseName(project.title) || 'melody_v13' : null;
  const narrow = width <= 960;
  const shareUrlFor = (share?: V13ShareLink) => share?.token ? shareUrl(share.token) : null;
  const newestShareUrl = shareUrlFor(projectShares[projectShares.length - 1]);

  const exportProject = async (format: ExportFormat, filename: string, loudness: WavLoudness, videoLength: VideoLength) => {
    if (!project || !sheet || fileBusy) return;
    if (format === 'wav' && !wavAvailable) return;
    const baseName = exportBaseName(filename) || defaultName || 'melody_v13';
    setFileBusy(true);
    setStatusMsg(null);

    const save = async (extension: string, contents: string | Uint8Array<ArrayBuffer>, mime: string) => {
      const name = `${baseName}.${extension}`;
      if (await deliverTextFile(name, contents, mime, t('exportNoStorage'))) {
        setStatusMsg(t('fileSaved', { name }));
      }
    };

    try {
      switch (format) {
        case 'midi': {
          await save('mid', exportSheetToMidi(sheet), 'audio/midi');
          break;
        }
        case 'wav': {
          await save('wav', await exportProjectToWav(project, sheet, loudness), 'audio/wav');
          break;
        }
        case 'video': {
          const { transport } = getV13State();
          const abort = new AbortController();
          setRecording(abort);
          let shown = -1;
          const video = await exportProjectToVideo({
            project, sheet, source: transport.audioSource, offsetMs: transport.offsetMs, signal: abort.signal,
            pickRange: (total) => videoRange(videoLength, total, transport),
            barLabel: (n) => t('tpBar', { n }),
            onProgress: (share) => {
              const pct = Math.floor(share * 10) * 10;
              if (pct !== shown) setStatusMsg(t(PUBLISH_COPY.videoProgress, { pct: shown = pct }));
            },
          });
          if (video) await save(video.extension, video.bytes, video.mime);
          else setStatusMsg(null);
          break;
        }
        case 'pdf': {
          if (Platform.OS === 'web') {
            await save('pdf', await scorePagesToPdf(scorePages(sheet, project, pdfPrintMode), project.title), 'application/pdf');
          } else {
            await save('html', exportPrintableA4Html(sheet, project, pdfPrintMode), 'text/html;charset=utf-8');
          }
          break;
        }
        case 'print': {
          await printHtml(exportPrintableA4Html(sheet, project, pdfPrintMode, baseName));
          break;
        }
        case 'musicxml': {
          const xml = exportSheetToMusicXml(sheet, {
            title: project.title,
            composer: project.composer,
            musicalKey: project.musicalKey,
            lyrics: project.lyrics,
            stringsCount: project.strings ?? (project.instrument === 'guitar' ? 6 : 3),
            capo: resolveCapo(project.instrument, project.capo),
            instrument: project.instrument,
          });
          await save('musicxml', xml, 'application/vnd.recordare.musicxml+xml');
          break;
        }
        case 'tab': {
          await save('txt', exportSheetToTabText(sheet, project), 'text/plain;charset=utf-8');
          break;
        }
        case 'backup': {
          const backup = JSON.stringify(buildShareSnapshot(project), null, 2);
          await keepBackupMedia(backup).catch(() => undefined); // a full disk must not stop the backup itself
          await save('json', backup, 'application/json;charset=utf-8');
          break;
        }
        case 'correction': {
          const { rawEvents, editOps } = project;
          const payload = buildTeamCorrectionPayload(
            project,
            rawEvents ?? compositionItemsToPitchEvents(project.compositionItems, project.bpm || 112),
            editOps ?? [],
          );
          await save('json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
          break;
        }
      }
    } catch (error) {
      setStatusMsg(format === 'wav' ? t(PUBLISH_COPY.wavFailed)
        : format === 'video' ? t(PUBLISH_COPY.videoFailed)
        : friendlyError(error, t, t('exportFailed')));
    } finally {
      setFileBusy(false);
      setRecording(null);
    }
  };
  useEffect(() => () => recording?.abort(), [recording]);

  const createLink = async () => {
    if (!projectId || shareBusy) return;
    setShareBusy(true);
    setStatusMsg(null);
    try {
      const expiry: V13ShareExpiry = shareExpiry === 'never' ? null : shareExpiry === '7' ? 7 : 30;
      const pendingList = shareListRequest.current;
      const created = await createV13Share(projectId, expiry);
      await pendingList;
      if (shareListRequest.current !== pendingList) return;
      setShares((prev) => ({
        projectId,
        owner: user,
        rows: [...(prev?.projectId === projectId && prev.owner === user ? prev.rows : []).filter((share) => share.id !== created.id), created],
      }));
    } catch (error) {
      setStatusMsg(friendlyError(error, t, t('createShareFailed')));
    } finally {
      setShareBusy(false);
    }
  };

  const copyShareUrl = async (url: string) => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setStatusMsg(t('linkCopied'));
      } else {
        await Share.share({ message: url });
      }
    } catch {
      setStatusMsg(t('sharingCouldNotCopyPressAnd'));
    }
  };

  const revokeLink = (share: V13ShareLink) => {
    confirmAction(t('sharingRevokeThisLink'), t('sharingPeopleWithTheLinkWill'), t('sharingRevokeLink'), () => {
      void revokeV13Share(share.id)
        .then(() => {
          setShares((prev) => (prev && prev.projectId === projectId && prev.owner === user
            ? { ...prev, rows: prev.rows.filter((item) => item.id !== share.id) }
            : prev));
          setStatusMsg(t('sharingLinkRevoked'));
        })
        .catch((error) => setStatusMsg(friendlyError(error, t, t('sharingCouldNotRevokeTheLink'))));
    }, 'danger');
  };

  const shareLinkNow = async (url: string) => {
    if (!project) return;
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator.share === 'function') await navigator.share({ title: project.title, url });
        else {
          await navigator.clipboard.writeText(url);
          setStatusMsg(t('linkCopied'));
        }
      } else {
        await Share.share({ title: project.title, message: url });
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setStatusMsg(friendlyError(error, t, t('shareFailed')));
    }
  };

  const summary = [
    { label: t('pubTrackCount'), value: String(project?.layers.length ?? 0), numeric: true },
    {
      label: t('pubNoteCount'),
      value: String(project?.compositionItems.filter((item) => item.type === 'note' || item.type === 'chord').length ?? 0),
      numeric: true,
    },
    {
      label: t('pubKeyLbl'),
      value: project ? t(PROJECT_KEY_LABELS[project.musicalKey], project.musicalKey) : '—',
      numeric: false,
    },
    {
      label: t('pubBpmLbl'),
      value: !project ? '—' : project.bpm ? `${project.bpm} BPM` : t('freeTime'),
      numeric: Boolean(project?.bpm),
    },
  ];

  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={[styles.content, width <= 768 && styles.compactContent]}>
        <View style={styles.grid}>
          <View>
            <ExportForm
              key={project?.id ?? 'empty'}
              project={project}
              sheet={sheet}
              defaultName={defaultName}
              printMode={pdfPrintMode}
              onPrintModeChange={(mode) => patchV13Ui({ pdfPrintMode: mode })}
              onExport={(...args) => void exportProject(...args)}
              onCancel={recording ? () => recording.abort() : undefined}
              wavAvailable={wavAvailable}
              videoAvailable={videoAvailable}
              loopOn={loopOn}
              busy={fileBusy}
              status={statusMsg}
            />
          </View>
          <View style={[styles.details, !narrow && styles.detailsWide]}>
            <GlassCard elevated style={!narrow && styles.fill}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>{t('pubSummaryTitle')}</Text>
              <View style={styles.summaryList}>
                {summary.map(({ label, value, numeric }) => (
                  <View key={label} style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{label}</Text>
                    <Text style={[styles.summaryValue, numeric && styles.numeric]}>{value}</Text>
                  </View>
                ))}
              </View>
            </GlassCard>
            {project && (
              <GlassCard elevated style={[styles.shareCard, !narrow && styles.fill]}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>{t('btnShareProject')}</Text>
                {!user ? (
                  <>
                    <Text style={styles.shareHint}>{t('sharingSignInWithGoogleAnd')}</Text>
                    {serverBase ? (
                      <GlassButton variant="secondary" label={t('accountSignInToMelodify')} onPress={() => router.push('/sign-in')} />
                    ) : null}
                  </>
                ) : (
                  <>
                    <GlassSegmented
                      label={t('publishShareExpiry', 'อายุลิงก์')}
                      value={shareExpiry}
                      onChange={setShareExpiry}
                      options={[
                        { key: '7', label: t('publishShareExpiry7', '7 วัน') },
                        { key: '30', label: t('publishShareExpiry30', '30 วัน') },
                        { key: 'never', label: t('publishShareNeverExpires', 'ไม่หมดอายุ') },
                      ]}
                    />
                    <GlassButton variant="secondary" label={t('createShare')} disabled={shareBusy}
                      onPress={() => void createLink()} />
                    {newestShareUrl ? (
                      <>
                        <QrCode value={newestShareUrl} />
                        <GlassButton variant="ghost" label={t('share')} onPress={() => void shareLinkNow(newestShareUrl)} />
                      </>
                    ) : null}
                    {shareLoadFailed ? (
                      <>
                        <Text accessibilityRole="alert" style={styles.shareHint}>{t('pubShareLoadFailed')}</Text>
                        <GlassButton variant="ghost" label={t('sharingRetry')} onPress={() => setShareReload((n) => n + 1)} />
                      </>
                    ) : null}
                    {projectShares.length > 0 ? (
                      <View style={styles.shareList}>
                        {projectShares.map((share) => {
                          const url = shareUrlFor(share);
                          return (
                            <View key={share.id} style={styles.shareRow}>
                              <View style={styles.shareInfo}>
                                {url ? <Text selectable style={styles.shareUrl}>{url}</Text> : null}
                                <Text style={styles.shareMeta}>
                                  {share.expires_at === null
                                    ? t('publishShareNeverExpires', 'ไม่หมดอายุ')
                                    : `${t('publishShareExpiresOn', 'หมดอายุ')} ${new Intl.DateTimeFormat(DATE_LOCALE[lang] ?? lang, { dateStyle: 'medium' }).format(share.expires_at * 1000)}`}
                                </Text>
                              </View>
                              {url ? (
                                <GlassIconButton icon={<Icon name="copy" size={17} color={T.text2} />}
                                  label={t('sharingCopyLink')} onPress={() => void copyShareUrl(url)} />
                              ) : null}
                              <GlassIconButton icon={<Icon name="trash" size={17} color={T.danger} />}
                                tone="danger" label={t('sharingRevokeLink')} onPress={() => revokeLink(share)} />
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                  </>
                )}
              </GlassCard>
            )}
          </View>
        </View>
        <GlassCard elevated style={styles.importCard}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{t('publishImportTitle', 'นำเข้า')}</Text>
          <View style={styles.importActions}>
            <GlassButton variant="ghost" label={t('btnImportDb')} disabled={fileBusy} style={styles.importButton}
              onPress={() => void restoreProject('json')} />
            <GlassButton variant="ghost" label={t(PUBLISH_COPY.importMusicXml)} disabled={fileBusy} style={styles.importButton}
              onPress={() => void restoreProject('musicxml')} />
          </View>
        </GlassCard>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Tab key: what gets the focus scrolls clear of the form's docked button.
  scroll: { flex: 1, ...(Platform.OS === 'web' ? { scrollPaddingBottom: 100 } as object : null) },
  content: {
    width: '100%', maxWidth: 1460, alignSelf: 'center', paddingTop: 14,
    paddingHorizontal: 18, paddingBottom: 60, gap: 16,
  },
  compactContent: { paddingTop: 10, paddingHorizontal: 10, paddingBottom: 54 },
  grid: { gap: 16 },
  details: { gap: 16 },
  detailsWide: { flexDirection: 'row' },
  sectionTitle: { color: T.text, fontSize: 16, fontFamily: F.bold },
  summaryList: { gap: 10, marginTop: 8 },
  summaryRow: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: T.border, gap: 12,
  },
  summaryLabel: { flexShrink: 1, color: T.text2, fontFamily: F.regular, fontSize: 13.5 },
  summaryValue: { flexShrink: 1, color: T.text, fontFamily: F.semibold, fontSize: 13.5, textAlign: 'right' },
  numeric: { fontFamily: F.numBold },
  shareCard: { alignItems: 'flex-start', gap: 12 },
  shareHint: { color: T.text2, fontFamily: F.regular, fontSize: 13, lineHeight: 19 },
  shareList: { alignSelf: 'stretch', gap: 10 },
  shareRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8,
    borderTopWidth: 1, borderTopColor: T.border,
  },
  shareInfo: { flex: 1, minWidth: 0, gap: 2 },
  shareMeta: { color: T.text2, fontFamily: F.regular, fontSize: 12 },
  // Row layout only: stacked on web, any numeric flex means basis 0 and the card collapses.
  fill: { flex: 1, minWidth: 0 },
  importCard: { gap: 12 },
  importButton: { alignSelf: 'flex-start', maxWidth: '100%' },
  importActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shareUrl: { maxWidth: '100%', color: T.text, fontFamily: F.regular, fontSize: 13, lineHeight: 19 },
});
