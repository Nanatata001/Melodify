import { useI18n } from '@/lib/v13/i18n';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Card, Chip, Notice, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { INSTR, type Instrument } from '@/lib/music';
import { updateDraft, useStore, type Draft } from '@/state/store';
import { S, TOUCH } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { TextField } from './field';

type Cfg = { name: string; defLai: string; lai: Record<string, readonly [string, string]>; tunings: Record<string, string> };
const cfgOf = (i: Instrument): Cfg => INSTR[i];

const SEPARATION: { key: Draft['separation']; label: string }[] = [
  { key: 'auto', label: 'sepAuto' },
  { key: 'off', label: 'sepOff' },
  { key: 'on', label: 'sepOn' },
];

/** Section name, instrument, lai, and the collapsed "ตั้งค่าเพิ่มเติม" (tuning, separation). */
export function SettingsCard({ canSeparate = true }: { canSeparate?: boolean }) {
  const { t } = useI18n();
  const { C } = useTheme();
  const d = useStore((s) => s.draft);
  const [more, setMore] = useState(false);
  const cfg = cfgOf(d.instrument);

  const pickInstrument = (i: Instrument) => {
    if (i === d.instrument) return;
    const c = cfgOf(i);
    updateDraft({ instrument: i, lai: c.defLai, tuning: c.lai[c.defLai][1] });
  };
  const pickLai = (k: string) => updateDraft({ lai: k, tuning: cfg.lai[k][1] });
  const laiName = (key: string) => t(key === 'yai' ? 'processingLaiYai' : 'processingLaiNoi');
  const tuningName = (key: string, label: string) => {
    if (key === 'drop_d' || key === 'eb') return label;
    const name = key === 'standard' ? t('tuneStandard') : key === 'phin' ? t('tunePhin') : laiName(key);
    return name + label.slice(label.indexOf(' ('));
  };
  const sepName = d.instrument === 'guitar' ? t('sharingGuitar') : t('sharingPhin');

  return (
    <Card>
      <T v="h3" accessibilityRole="header">{t('btnSettings')}</T>
      <Stack gap={S.sm}>
        <T v="label" muted>{t('upInstrumentLbl')}</T>
        <Row wrap>
          {(Object.keys(INSTR) as Instrument[]).map((k) => (
            <Chip key={k} label={t(k === 'phin' ? 'phin3' : 'guitar6')} selected={d.instrument === k} onPress={() => pickInstrument(k)} />
          ))}
        </Row>
      </Stack>
      <Stack gap={S.sm}>
        <T v="label" muted>{d.instrument === 'guitar' ? t('playStyle') : t('laiStyle')}</T>
        <Row wrap>
          {Object.keys(cfg.lai).map((k) => (
            <Chip key={k} label={k === 'auto' ? t('styleAuto') : laiName(k) + (d.instrument === 'guitar' ? (k === 'yai' ? ' (Am)' : ' (Gm)') : '')} selected={d.lai === k} onPress={() => pickLai(k)} />
          ))}
        </Row>
        <T v="small" muted>
          {d.instrument === 'phin'
            ? t('phinHint')
            : t('guitarHint')}
        </T>
      </Stack>
      {canSeparate ? null : <Notice tone="warn">{t('uploadNoSeparation')}</Notice>}
      <Stack gap={S.sm}>
        <T v="label" muted>{t('sectionName')}</T>
        <TextField
          value={d.sectionName}
          onChangeText={(t) => updateDraft({ sectionName: t })}
          maxLength={120}
          placeholder={t('sectionExample')}
          accessibilityLabel={t('sectionName')}
        />
      </Stack>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: more }}
        onPress={() => setMore((v) => !v)}
        style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T v="smallBold" color={C.primaryInk}>{t('accountAdvancedSettings')}</T>
        <Icon name={more ? 'up' : 'down'} size={20} color={C.primaryInk} />
      </Pressable>
      {more ? (
        <View style={{ gap: S.lg }}>
          <Stack gap={S.sm}>
            <T v="label" muted>{t('upTuningLbl')}</T>
            <Row wrap>
              {Object.entries(cfg.tunings).map(([k, label]) => (
                <Chip key={k} label={tuningName(k, label)} selected={d.tuning === k} onPress={() => updateDraft({ tuning: k })} />
              ))}
            </Row>
          </Stack>
          {d.instrument === 'guitar' ? (
            <Stack gap={S.sm}>
              <T v="label" muted>{t('capoLabel')}</T>
              <T v="small" muted>{t('capoHint')}</T>
              <Row wrap>
                {Array.from({ length: 8 }, (_, fret) => (
                  <Chip key={fret} label={fret === 0 ? t('capoNone') : t('capoFret', { fret })}
                    selected={(d.capo ?? 0) === fret} onPress={() => updateDraft({ capo: fret })} />
                ))}
              </Row>
            </Stack>
          ) : null}
          {canSeparate ? (
            <Stack gap={S.sm}>
              <T v="label" muted>{t('sepLabel', { instrument: sepName })}</T>
              <Row wrap>
                {SEPARATION.map((o) => (
                  <Chip key={o.key} label={t(o.label)} selected={d.separation === o.key} onPress={() => updateDraft({ separation: o.key })} />
                ))}
              </Row>
              <T v="small" muted>{t('sepHint', { instrument: sepName })}</T>
            </Stack>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}
