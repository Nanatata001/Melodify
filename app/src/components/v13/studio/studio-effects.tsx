import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { v13AudioEngine } from '@/lib/v13/audio-engine';
import type { ClipFx } from '@/lib/v13/clip-fx';
import { useI18n } from '@/lib/v13/i18n';
import { updateActiveV13Project, useV13Store } from '@/state/v13-store';
import type { EqSettings, StudioClip, StudioLayer, StudioProject } from '@/types/v13';

import { StudioButton, StudioGroup, StudioSlider, studioStyles } from './studio-ui';

const FX: [Exclude<ClipFx, 'pitch'>, string][] = [
  ['normalize', 'btnNormalize'], ['compress', 'btnFxCompress'],
  ['reverb', 'btnFxReverb'], ['reverse', 'btnFxReverse'],
];
const BANDS: [keyof EqSettings, string][] = [['low', 'studioEqLow'], ['mid', 'studioEqMid'], ['high', 'studioEqHigh']];
const FLAT: EqSettings = { low: 0, mid: 0, high: 0 };
const signed = (value: number) => `${value > 0 ? '+' : ''}${value}`;

/** Clip tools, effects and EQ inside "More tools". Effects and EQ need Web Audio, so native shows only the clip switches. */
export function StudioEffects({ project, layer, clip, busy, onFx, onJoin }: {
  project: StudioProject; layer?: StudioLayer; clip?: StudioClip; busy: boolean;
  onFx: (fx: ClipFx, semitones?: number, sampleOffset?: number, strength?: number) => void; onJoin: () => void;
}) {
  const { t } = useI18n();
  const [semitones, setSemitones] = useState(0);
  const [strength, setStrength] = useState(20);
  const playhead = useV13Store((s) => s.transport.currentTimeSec);
  const sampleOffset = playhead - (clip?.startSec ?? 0);
  const sampleValid = !!clip && sampleOffset >= 0 && sampleOffset + 0.5 <= clip.duration;
  const [live, setLive] = useState<EqSettings | null>(null);
  const web = Platform.OS === 'web';
  const eq = live ?? project.eq ?? FLAT;
  const off = busy || !clip?.uri;

  const patchClip = (patch: Partial<StudioClip>) => updateActiveV13Project((p) => ({
    ...p, layers: p.layers.map((l) => l.id !== layer?.id ? l : {
      ...l, clips: l.clips.map((c) => c.id === clip?.id ? { ...c, ...patch } : c),
    }),
  }));
  const saveEq = (next?: EqSettings) => {
    setLive(null);
    updateActiveV13Project((p) => ({ ...p, eq: next }));
  };

  return (
    <>
      <Text style={studioStyles.label}>{t('toolGrpClip')} · {clip?.name ?? '—'}</Text>
      <StudioGroup>
        <StudioButton compact label={t('studioFadeIn')} active={clip?.fadeIn} disabled={!clip} onPress={() => patchClip({ fadeIn: !clip?.fadeIn })} />
        <StudioButton compact label={t('studioFadeOut')} active={clip?.fadeOut} disabled={!clip} onPress={() => patchClip({ fadeOut: !clip?.fadeOut })} />
        <StudioButton compact label={t('btnFxSilence')} active={clip?.silenced} disabled={!clip} onPress={() => patchClip({ silenced: !clip?.silenced })} />
        {web && <StudioButton compact label={t('btnJoinClips')} disabled={busy || (layer?.clips.length ?? 0) < 2} onPress={onJoin} />}
      </StudioGroup>
      {!web ? <Text style={studioStyles.label}>{t('studioFxWebOnly')}</Text> : (
        <>
          <Text style={studioStyles.label}>{t('toolGrpFx')} · {clip?.name ?? '—'}</Text>
          <StudioGroup>
            {FX.map(([fx, label]) => <StudioButton key={fx} compact label={t(label)} disabled={off} onPress={() => onFx(fx)} />)}
          </StudioGroup>
          <Text style={studioStyles.label}>{t('studioDenoiseInstruction')} · {playhead.toFixed(2)} s</Text>
          {!sampleValid && <Text style={studioStyles.label}>{t('studioDenoiseInvalid')}</Text>}
          <View style={styles.row}>
            <Text style={[studioStyles.label, styles.name]}>{t('studioDenoiseStrength')} · {strength} dB</Text>
            <StudioSlider label={t('studioDenoiseStrength')} value={strength} min={6} max={30} step={1} onLive={setStrength} onChange={setStrength} />
            <StudioButton compact label={t('btnFxDenoise')} disabled={off || !sampleValid} onPress={() => onFx('denoise', 0, sampleOffset, strength)} />
          </View>
          <View style={styles.row}>
            <Text style={[studioStyles.label, styles.name]}>{t('studioPitch')} · {signed(semitones)}</Text>
            <StudioSlider label={t('studioPitch')} value={semitones} min={-6} max={6} step={1} onLive={setSemitones} onChange={setSemitones} />
            <StudioButton compact label={`${t('btnApply')} · ${t('studioPitch')}`} icon={t('btnApply')} disabled={off || semitones === 0}
              onPress={() => onFx('pitch', semitones)} />
          </View>
          <Text style={studioStyles.label}>{t('btnEq')}</Text>
          {BANDS.map(([band, label]) => (
            <View key={band} style={styles.row}>
              <Text style={[studioStyles.label, styles.name]}>{t(label)} · {signed(eq[band])} dB</Text>
              <StudioSlider label={t(label)} value={(project.eq ?? FLAT)[band]} min={-12} max={12} step={1}
                onLive={(value) => {
                  const next = { ...eq, [band]: value };
                  setLive(next);
                  v13AudioEngine.setEq(next);
                }}
                onChange={(value) => saveEq({ ...eq, [band]: value })} />
            </View>
          ))}
          <StudioGroup>
            <StudioButton compact label={t('studioEqReset')} disabled={!project.eq} onPress={() => saveEq()} />
          </StudioGroup>
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  name: { width: 150 },
});
