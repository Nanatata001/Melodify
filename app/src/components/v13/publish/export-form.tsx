import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassButton, GlassCard, GlassModal } from '@/components/v13/glass/primitives';
import type { WavLoudness } from '@/lib/v13/export-wav';
import { useI18n } from '@/lib/v13/i18n';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { PdfPrintMode } from '@/types/v13';

import { PUBLISH_COPY } from './strings';

export type ExportFormat = 'pdf' | 'midi' | 'wav' | 'musicxml' | 'tab' | 'backup' | 'correction';

type FormatChoice = Exclude<ExportFormat, 'pdf'> | PdfPrintMode;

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
        accessibilityState={{ expanded: open, disabled }}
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
                disabled={option.disabled} accessibilityState={{ checked: value === option.id, disabled: option.disabled }}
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

export function ExportForm({ defaultName, printMode, onPrintModeChange, onExport, wavAvailable, busy, status }: {
  defaultName: string | null;
  printMode: PdfPrintMode;
  onPrintModeChange: (mode: PdfPrintMode) => void;
  onExport: (format: ExportFormat, name: string, loudness: WavLoudness) => void;
  wavAvailable: boolean;
  busy: boolean;
  status: string | null;
}) {
  const { t } = useI18n();
  const [filename, setFilename] = useState<string | null>(null);
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [loudness, setLoudness] = useState<WavLoudness>('none');
  const printLabel = Platform.OS === 'web' ? t('pubFmtPdf') : t(PUBLISH_COPY.printHtml);
  const wavLabel = t('pubFmtWav');
  const wavUnavailable = t(PUBLISH_COPY.wavUnavailable);
  const formats: Option<FormatChoice>[] = [
    { id: 'wav', label: wavAvailable ? wavLabel : `${wavLabel} · ${wavUnavailable}`, disabled: !wavAvailable },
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
  const loudnessOptions: readonly Option<WavLoudness>[] = [
    { id: 'none', label: t(PUBLISH_COPY.loudnessNone) },
    { id: 'minus14', label: t('pubLoudStd') },
  ];

  return (
    <GlassCard elevated style={styles.form}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>{t('publishTitle')}</Text>
        <Text style={styles.description}>{t(PUBLISH_COPY.subtitle)}</Text>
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
      <Select label={t('lblFormat')} value={format === 'pdf' ? printMode : format}
        options={formats} onChange={changeFormat} disabled={disabled} />
      {format === 'wav' ? (
        <Select label={t('lblLoudness')} value={loudness} onChange={setLoudness}
          options={loudnessOptions} disabled={disabled || !wavAvailable} />
      ) : null}
      <GlassButton label={t('btnExportNow')} variant="primary" fullWidth disabled={disabled}
        style={styles.exportButton} icon={<Icon name="download" size={15} color={T.accentInk} />}
        onPress={() => onExport(format, filename ?? defaultName ?? '', loudness)} />
      {status !== null ? <Text accessibilityLiveRegion="polite" style={styles.description}>{status}</Text> : null}
      {defaultName === null ? <Text style={styles.description}>{t('selectProject')}</Text> : null}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1, gap: 14 },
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
  selected: { borderColor: T.accentBorder, backgroundColor: T.accentSoft },
  pressed: { opacity: 0.72 },
  exportButton: { borderRadius: 11 },
});
