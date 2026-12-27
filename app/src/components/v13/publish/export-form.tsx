import { useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassButton, GlassCard, GlassModal } from '@/components/v13/glass/primitives';
import { videoFormat, type VideoLength } from '@/lib/v13/export-video';
import type { WavLoudness } from '@/lib/v13/export-wav';
import { useI18n } from '@/lib/v13/i18n';
import type { BridgeSheet } from '@/lib/v13/score-bridge';
import { F } from '@/theme/tokens';
import { V13_DARK as T, V13_RADIUS, V13_SPACE } from '@/theme/v13-tokens';
import type { PdfPrintMode, StudioProject } from '@/types/v13';

import { ExportPreview, type PaperFormat } from './export-preview';
import { FormatIcon } from './format-icon';
import { PUBLISH_COPY } from './strings';

export type ExportFormat = 'pdf' | 'print' | 'midi' | 'wav' | 'video' | 'musicxml' | 'tab' | 'backup' | 'correction';

type FormatChoice = Exclude<ExportFormat, 'pdf' | 'print'> | PdfPrintMode;

type Option<T extends string> = { id: T; label: string; disabled?: boolean };

function Select<T extends string>({ label, value, options, onChange, disabled }: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { height } = useWindowDimensions();
  const selected = options.find((option) => option.id === value);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityRole="button"
        accessibilityLabel={`${label}, ${selected?.label ?? ''}`}
        aria-expanded={open}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.control, styles.select, pressed && styles.pressed]}>
        <Text style={disabled ? styles.unavailable : styles.value}>{selected?.label}</Text>
        <Icon name="down" size={14} color={disabled ? T.text3 : T.text2} />
      </Pressable>
      <GlassModal title={label} visible={open} onClose={() => setOpen(false)}>
        <ScrollView style={{ maxHeight: Math.min(360, height * 0.6) }} keyboardShouldPersistTaps="handled">
          <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.options}>
            {options.map((option) => (
              <Pressable key={option.id} accessibilityRole="radio" accessibilityLabel={option.label}
                disabled={option.disabled} aria-checked={value === option.id} accessibilityState={{ checked: value === option.id, disabled: option.disabled }}
                style={({ pressed }) => [styles.control, styles.select, value === option.id && styles.selected, pressed && styles.pressed]}
                onPress={() => {
                  onChange(option.id);
                  setOpen(false);
                }}>
                <Text style={option.disabled ? styles.unavailable : styles.value}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </GlassModal>
    </View>
  );
}

/** `short` is a text key; a name that is the same in every language stands for itself. */
const FORMAT_VISUAL: Record<FormatChoice, { short: string; ext: string; descKey: string; desc: string }> = {
  tab_only: { short: 'PDF A4 · TAB', ext: 'pdf', descKey: 'pubDescTabOnly', desc: 'ตารางแท็บพิณอย่างเดียว' },
  tab_thai: { short: 'pubShortTabThai', ext: 'pdf', descKey: 'pubDescTabThai', desc: 'โน้ตไทยพร้อมแท็บพิณ' },
  thai_8room: { short: 'pubShortThai8', ext: 'pdf', descKey: 'pubDescThai8', desc: 'ตารางโน้ตไทย 8 ห้อง' },
  midi: { short: 'MIDI', ext: 'mid', descKey: 'pubDescMidi', desc: 'เปิดต่อในโปรแกรมแต่งเพลง' },
  wav: { short: 'WAV', ext: 'wav', descKey: 'pubDescWav', desc: 'ไฟล์เสียงคุณภาพสูง' },
  video: { short: 'Video 9:16', ext: 'mp4', descKey: 'pubDescVideo', desc: 'แท็บวิ่งตามเพลง ลงโซเชียลได้' },
  musicxml: { short: 'MusicXML', ext: 'musicxml', descKey: 'pubDescMusicXml', desc: 'ส่งต่อโปรแกรมโน้ตเพลง' },
  tab: { short: 'TXT', ext: 'txt', descKey: 'pubDescTab', desc: 'แท็บพิณเป็นข้อความ' },
  backup: { short: 'JSON', ext: 'json', descKey: 'pubDescBackup', desc: 'สำรองทั้งโปรเจกต์' },
  correction: { short: 'pubShortCorrection', ext: 'json', descKey: 'pubDescCorrection', desc: 'ชุดแก้ไขส่งทีม' },
};

// Group hues stay clear of gold, which marks the selected card and the main button.
const GROUPS: readonly { key: string; color: string; tile: string; ids: readonly FormatChoice[] }[] = [
  { key: 'pubGroupAudio', color: '#80d5c3', tile: '#203d3e', ids: ['wav', 'video', 'midi'] },
  { key: 'pubGroupPrint', color: '#9ebff6', tile: '#263955', ids: ['tab_only', 'tab_thai', 'thai_8room'] },
  { key: 'pubGroupText', color: '#c4aff0', tile: '#39304d', ids: ['musicxml', 'tab'] },
  { key: 'pubGroupBackup', color: '#e9aabb', tile: '#472f40', ids: ['backup', 'correction'] },
];

function FormatGroups({ label, value, options, onChange, disabled }: {
  label: string; value: FormatChoice; options: readonly Option<FormatChoice>[];
  onChange: (value: FormatChoice) => void; disabled?: boolean;
}) {
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const threeAcross = width >= 1280 || (width > 640 && width <= 960);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.groups}>
      {GROUPS.map((group) => (
        <View key={group.key} style={styles.field}>
          <Text style={styles.label}>{t(group.key)}</Text>
          <View style={styles.cards}>
            {options.filter((option) => group.ids.includes(option.id)).map((option) => {
              const visual = FORMAT_VISUAL[option.id];
              const off = disabled || option.disabled;
              const checked = value === option.id;
              return (
                <Pressable key={option.id} accessibilityRole="radio" accessibilityLabel={option.label}
                  disabled={off} aria-checked={checked} accessibilityState={{ checked, disabled: off }}
                  onPress={() => onChange(option.id)}
                  style={({ pressed }) => [styles.card, group.ids.length > 2 && !threeAcross && styles.fullRow,
                    checked && styles.selected, off && styles.off, pressed && styles.pressed]}>
                  <View style={[styles.tile, { backgroundColor: group.tile }]}>
                    <FormatIcon name={option.id} size={24} color={group.color} />
                  </View>
                  <View style={styles.cardText}>
                    <Text style={styles.cardTitle}>{t(visual.short)}</Text>
                    <Text style={styles.cardDesc}>{option.disabled ? t(option.id === 'video' ? PUBLISH_COPY.videoUnavailable : PUBLISH_COPY.wavUnavailable) : t(visual.descKey, visual.desc)}</Text>
                  </View>
                  {checked ? <View style={styles.check}><Icon name="check" size={11} strokeWidth={3} color={T.accentInk} /></View> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

export function ExportForm({ project, sheet, defaultName, printMode, onPrintModeChange, onExport, onCancel, wavAvailable, videoAvailable, loopOn, busy, status }: {
  project: StudioProject | null;
  sheet: BridgeSheet | null;
  defaultName: string | null;
  printMode: PdfPrintMode;
  onPrintModeChange: (mode: PdfPrintMode) => void;
  onExport: (format: ExportFormat, name: string, loudness: WavLoudness, videoLength: VideoLength) => void;
  /** set while an export that can be stopped is running */
  onCancel?: () => void;
  wavAvailable: boolean;
  videoAvailable: boolean;
  loopOn: boolean;
  busy: boolean;
  status: string | null;
}) {
  const { t, lang } = useI18n();
  const wide = useWindowDimensions().width > 960;
  const [filename, setFilename] = useState<string | null>(null);
  const [format, setFormat] = useState<Exclude<ExportFormat, 'print'>>('pdf');
  const [loudness, setLoudness] = useState<WavLoudness>('none');
  const [videoLength, setVideoLength] = useState<VideoLength>(loopOn ? 'loop' : '30');
  const printLabel = Platform.OS === 'web' ? t('pubFmtPdf') : t(PUBLISH_COPY.printHtml);
  const wavLabel = t('pubFmtWav');
  const wavUnavailable = t(PUBLISH_COPY.wavUnavailable);
  const formats: Option<FormatChoice>[] = [
    { id: 'wav', label: wavAvailable ? wavLabel : `${wavLabel} · ${wavUnavailable}`, disabled: !wavAvailable },
    { id: 'video', label: videoAvailable ? t(PUBLISH_COPY.video) : `${t(PUBLISH_COPY.video)} · ${t(PUBLISH_COPY.videoUnavailable)}`, disabled: !videoAvailable },
    { id: 'midi', label: t('pubFmtMidi') },
    { id: 'tab_only', label: `${printLabel} · ${t('tabOnly')}` },
    { id: 'tab_thai', label: `${printLabel} · ${t('tabThai')}` },
    { id: 'thai_8room', label: `${printLabel} · ${t('thaiTable')}` },
    { id: 'musicxml', label: `${t('pubFmtMusicXml')} (.musicxml)` },
    { id: 'tab', label: `${t('tabThai')} (.txt)` },
    { id: 'backup', label: t('pubFmtJson') },
    { id: 'correction', label: `${t('btnExportCorrection')} (.json)` },
  ];
  const changeFormat = (choice: FormatChoice) => {
    switch (choice) {
      case 'tab_only':
      case 'tab_thai':
      case 'thai_8room':
        onPrintModeChange(choice);
        setFormat('pdf');
        break;
      default:
        setFormat(choice);
    }
  };
  const disabled = defaultName === null || busy;
  const choice: FormatChoice = format === 'pdf' ? printMode : format;
  const visual = FORMAT_VISUAL[choice];
  const extension = format === 'pdf' && Platform.OS !== 'web' ? 'html'
    : (format === 'video' && videoFormat()?.extension) || visual.ext;
  const group = GROUPS.find(({ ids }) => ids.includes(choice))!;
  const loudnessOptions: readonly Option<WavLoudness>[] = [
    { id: 'none', label: t(PUBLISH_COPY.loudnessNone) },
    { id: 'minus14', label: t('pubLoudStd') },
  ];
  const message = (
    <>
      {status !== null ? <Text accessibilityLiveRegion="polite" style={styles.description}>{status}</Text> : null}
      {defaultName === null ? <Text style={styles.description}>{t('selectProject')}</Text> : null}
    </>
  );
  // Cancel takes the button's place, so the second click of a double click must not press it.
  const startedAt = useRef(0);
  const exportButton = onCancel ? <GlassButton label={t('btnCancel')} variant="secondary" fullWidth
    onPress={() => { if (Date.now() - startedAt.current > 800) onCancel(); }} /> : (
    <GlassButton label={`${t('btnExportNow')} ${t(visual.short)}`} variant="primary" fullWidth disabled={disabled}
      style={styles.exportButton} icon={<Icon name="download" size={15} color={T.accentInk} />}
      onPress={() => {
        startedAt.current = Date.now();
        onExport(format, filename ?? defaultName ?? '', loudness, videoLength);
      }} />
  );

  return (
    <GlassCard elevated style={styles.form}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>{t('publishTitle')}</Text>
        <Text style={styles.description}>{t(PUBLISH_COPY.subtitle)}</Text>
      </View>
      <View style={[styles.panes, wide && styles.panesWide]}>
        <View style={wide && styles.pane}>
          <FormatGroups label={t('lblFormat')} value={choice} options={formats} onChange={changeFormat} disabled={disabled} />
        </View>
        <View style={[styles.output, wide && styles.pane]}>
          <View style={styles.field}>
            <Text style={styles.label}>{t('pubPreview')}</Text>
            {project && sheet && (choice === 'tab' || format === 'pdf') ? (
              <ExportPreview key={lang} format={choice as PaperFormat} sheet={sheet} project={project} />
            ) : (
              <View style={[styles.fileCard, wide && styles.fileCardWide]}>
                <View style={[styles.bigTile, { backgroundColor: group.tile }]}>
                  <FormatIcon name={choice} size={44} color={group.color} />
                </View>
                <Text style={styles.cardTitle}>{t(visual.short)} (.{extension})</Text>
                <Text style={styles.cardDesc}>{t(visual.descKey, visual.desc)}</Text>
              </View>
            )}
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>{t('lblFileName')}</Text>
            <TextInput
              accessibilityLabel={t('lblFileName')}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!disabled}
              maxLength={100}
              value={filename ?? defaultName ?? ''}
              placeholder="melody_v13"
              placeholderTextColor={T.text2}
              onChangeText={setFilename}
              style={[styles.control, styles.input]}
            />
          </View>
          {format === 'wav' ? (
            <Select label={t('lblLoudness')} value={loudness} onChange={setLoudness}
              options={loudnessOptions} disabled={disabled || !wavAvailable} />
          ) : null}
          {format === 'video' ? (
            <>
              <Select label={t(PUBLISH_COPY.videoLength)} value={videoLength} onChange={setVideoLength} disabled={disabled} options={[
                ...(loopOn ? [{ id: 'loop' as const, label: t(PUBLISH_COPY.videoLoop) }] : []),
                { id: '30', label: t(PUBLISH_COPY.videoFirst, { n: 30 }) },
                { id: '60', label: t(PUBLISH_COPY.videoFirst, { n: 60 }) },
                { id: 'all', label: t(PUBLISH_COPY.videoAll) },
              ]} />
              <Text style={styles.description}>{t(PUBLISH_COPY.videoHint)}</Text>
            </>
          ) : null}
          {wide ? exportButton : null}
          {format === 'pdf' && Platform.OS === 'web' ? (
            <GlassButton label={t('btnPrint')} fullWidth disabled={disabled} style={styles.exportButton}
              onPress={() => onExport('print', filename ?? defaultName ?? '', loudness, videoLength)} />
          ) : null}
        </View>
      </View>
      {wide ? message : <View style={styles.dock}>{message}{exportButton}</View>}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  form: { flexGrow: 1, gap: 14, overflow: 'visible' }, // a card that clips its content would hold the dock still
  // The list of formats is taller than a phone, so the button stays in sight at the bottom of the screen.
  // shortcut: native has no `sticky`, there it ends the form; dock it below the list when the phone app ships.
  dock: {
    ...(Platform.OS === 'web' ? { position: 'sticky', bottom: 0 } as object : null), gap: 8,
    marginHorizontal: -V13_SPACE.lg, marginBottom: -V13_SPACE.lg, paddingHorizontal: V13_SPACE.lg, paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: T.border, backgroundColor: '#12151d', // glassModal, opaque
    borderBottomLeftRadius: V13_RADIUS.lg, borderBottomRightRadius: V13_RADIUS.lg,
  },
  heading: { gap: 4 },
  title: { color: T.text, fontFamily: F.bold, fontSize: 21 },
  description: { color: T.text2, fontFamily: F.regular, fontSize: 13, lineHeight: 19 },
  field: { gap: 6 },
  label: { color: T.text2, fontFamily: F.semibold, fontSize: 12.5 },
  control: {
    minHeight: 46, borderWidth: 1, borderColor: T.border, borderRadius: 11,
    backgroundColor: 'rgba(10, 12, 18, 0.54)', paddingHorizontal: 14, paddingVertical: 8,
  },
  input: { minHeight: 44, color: T.text, fontFamily: F.regular, fontSize: 14 },
  select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  value: { flexShrink: 1, color: T.text, fontFamily: F.regular, fontSize: 14 },
  unavailable: { flexShrink: 1, color: T.text2, fontFamily: F.regular, fontSize: 14 },
  options: { gap: 8 },
  panes: { gap: 16 },
  panesWide: { flexDirection: 'row', gap: 24 },
  pane: { flex: 1, minWidth: 0 },
  output: { gap: 14 },
  groups: { gap: 14 },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: {
    flexGrow: 1, flexShrink: 1, flexBasis: 140, minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderWidth: 1, borderColor: T.border, borderRadius: 12, padding: 10, backgroundColor: 'rgba(10, 12, 18, 0.54)',
  },
  fullRow: { flexBasis: '100%' },
  tile: { width: 44, height: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  bigTile: { width: 84, height: 84, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  cardText: { flex: 1, minWidth: 0, gap: 2 },
  check: {
    position: 'absolute', top: 6, right: 6, width: 18, height: 18, borderRadius: 9,
    alignItems: 'center', justifyContent: 'center', backgroundColor: T.accent,
  },
  // Same height as the paper preview, so the export button stays put.
  fileCardWide: { minHeight: 380 },
  fileCard: {
    minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 16,
    borderWidth: 1, borderColor: T.border, borderRadius: 12, backgroundColor: 'rgba(10, 12, 18, 0.54)',
  },
  cardTitle: { color: T.text, fontFamily: F.semibold, fontSize: 13.5 },
  cardDesc: { color: T.text2, fontFamily: F.regular, fontSize: 11.5, lineHeight: 16 },
  off: { opacity: 0.5 },
  selected: { borderColor: T.accentBorder, backgroundColor: T.accentSoft },
  pressed: { opacity: 0.72 },
  exportButton: { borderRadius: 11 },
});
