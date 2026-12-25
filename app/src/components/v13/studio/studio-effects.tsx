import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { fadeSeconds, v13AudioEngine } from '@/lib/v13/audio-engine';
import { PREVIEW_SEC, renderFxPreview, type ClipFx } from '@/lib/v13/clip-fx';
import { useI18n } from '@/lib/v13/i18n';
import { updateActiveV13Project, useV13Store } from '@/state/v13-store';
import type { EqSettings, StudioClip, StudioLayer, StudioProject } from '@/types/v13';

import { crossfadeStudioClips } from './studio-math';
import { StudioButton, StudioGroup, StudioSlider, studioStyles } from './studio-ui';

const FX: [ClipFx, string][] = [
  ['normalize', 'btnNormalize'], ['compress', 'btnFxCompress'],
  ['reverb', 'btnFxReverb'], ['reverse', 'btnFxReverse'],
  ['denoise', 'btnFxDenoise'], ['pitch', 'studioPitch'],
];
const BANDS: [keyof EqSettings, string][] = [['low', 'studioEqLow'], ['mid', 'studioEqMid'], ['high', 'studioEqHigh']];
const FLAT: EqSettings = { low: 0, mid: 0, high: 0 };
const signed = (value: number) => `${value > 0 ? '+' : ''}${value}`;

/** Clip tools, effects and EQ inside "More tools". Effects and EQ need Web Audio, so native shows only the clip switches. */
export function StudioEffects({ project, layer, clip, busy, onFx, onJoin, onPause }: {
  project: StudioProject; layer?: StudioLayer; clip?: StudioClip; busy: boolean;
  onFx: (fx: ClipFx, semitones?: number, sampleOffset?: number, strength?: number) => void; onJoin: () => void;
  onPause: () => void;
}) {
  const { t } = useI18n();
  const [fx, setFx] = useState<ClipFx>('normalize');
  const [semitones, setSemitones] = useState(0);
  const [strength, setStrength] = useState(20);
  const playhead = useV13Store((s) => s.transport.currentTimeSec);
  const sampleOffset = playhead - (clip?.startSec ?? 0);
  const sampleValid = !!clip && sampleOffset >= 0 && sampleOffset + 0.5 <= clip.duration;
  const [live, setLive] = useState<EqSettings | null>(null);
  const web = Platform.OS === 'web';
  const eq = live ?? project.eq ?? FLAT;
  const fxLabel = t(FX.find(([id]) => id === fx)![1]);
  const off = busy || !clip?.uri || (fx === 'denoise' && !sampleValid) || (fx === 'pitch' && semitones === 0);

  const [preview, setPreview] = useState<'idle' | 'working' | 'playing' | 'failed'>('idle');
  const player = useRef<AudioContext | null>(null);
  const stopPreview = (next: 'idle' | 'failed' = 'idle') => {
    void player.current?.close();
    player.current = null;
    setPreview(next);
  };
  useEffect(() => () => {
    void player.current?.close();
    player.current = null;
  }, []);
  // Settings changed: what is playing no longer matches them.
  const pickFx = (next: ClipFx) => { stopPreview(); setFx(next); };
  const pickStrength = (next: number) => { stopPreview(); setStrength(next); };
  const pickSemitones = (next: number) => { stopPreview(); setSemitones(next); };
  const listen = async () => {
    if (player.current) { stopPreview(); return; }
    if (!clip) return;
    onPause();
    // Opened inside the tap: browsers may block sound from a context made after the wait.
    const context = new AudioContext();
    void context.resume();
    player.current = context;
    setPreview('working');
    try {
      const buffer = await renderFxPreview(project, clip, sampleOffset, fx, semitones, sampleOffset, strength);
      if (player.current !== context) return;
      const source = context.createBufferSource();
      const volume = context.createGain();
      volume.gain.value = v13AudioEngine.getMasterVolume();
      source.buffer = buffer;
      source.connect(volume).connect(context.destination);
      source.onended = () => { if (player.current === context) stopPreview(); };
      source.start();
      setPreview('playing');
    } catch {
      if (player.current === context) stopPreview('failed');
    }
  };

  const patchClip = (patch: Partial<StudioClip>) => updateActiveV13Project((p) => ({
    ...p, layers: p.layers.map((l) => l.id !== layer?.id ? l : {
      ...l, clips: l.clips.map((c) => c.id === clip?.id ? { ...c, ...patch } : c),
    }),
  }));
  const crossfaded = crossfadeStudioClips(layer?.clips ?? [], clip?.id);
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
        <StudioButton compact label={t('studioCrossfade')} disabled={!crossfaded} onPress={() => updateActiveV13Project((p) => ({
          ...p, layers: p.layers.map((l) => l.id === layer?.id && crossfaded ? { ...l, clips: crossfaded } : l),
        }))} />
        {web && <StudioButton compact label={t('btnJoinClips')} disabled={busy || (layer?.clips.length ?? 0) < 2} onPress={onJoin} />}
      </StudioGroup>
      {clip?.fadeIn && <FadeSlider key={`in-${clip.id}`} label={t('studioFadeIn')} duration={clip.duration} value={clip.fadeInSec}
        onChange={(fadeInSec) => patchClip({ fadeInSec })} />}
      {clip?.fadeOut && <FadeSlider key={`out-${clip.id}`} label={t('studioFadeOut')} duration={clip.duration} value={clip.fadeOutSec}
        onChange={(fadeOutSec) => patchClip({ fadeOutSec })} />}
      {clip && !crossfaded && <Text style={studioStyles.label}>{t('studioCrossfadeHint')}</Text>}
      {!web ? <Text style={studioStyles.label}>{t('studioFxWebOnly')}</Text> : (
        <>
          <Text style={studioStyles.label}>{t('toolGrpFx')} · {clip?.name ?? '—'}</Text>
          <StudioGroup>
            {FX.map(([id, label]) => <StudioButton key={id} compact label={t(label)} active={id === fx} onPress={() => pickFx(id)} />)}
          </StudioGroup>
          {fx === 'denoise' && <>
            <Text style={studioStyles.label}>{t('studioDenoiseInstruction')} · {playhead.toFixed(2)} s</Text>
            {!sampleValid && <Text style={studioStyles.label}>{t('studioDenoiseInvalid')}</Text>}
            <View style={styles.row}>
              <Text style={[studioStyles.label, styles.name]}>{t('studioDenoiseStrength')} · {strength} dB</Text>
              <StudioSlider label={t('studioDenoiseStrength')} value={strength} min={6} max={30} step={1} onLive={pickStrength} onChange={pickStrength} />
            </View>
          </>}
          {fx === 'pitch' && <View style={styles.row}>
            <Text style={[studioStyles.label, styles.name]}>{t('studioPitch')} · {signed(semitones)}</Text>
            <StudioSlider label={t('studioPitch')} value={semitones} min={-6} max={6} step={1} onLive={pickSemitones} onChange={pickSemitones} />
          </View>}
          <StudioGroup>
            <StudioButton compact label={preview === 'working' || preview === 'playing' ? t('rangeStop')
              : `${t('recListen')} · ${Math.ceil(Math.min(PREVIEW_SEC, clip?.duration ?? PREVIEW_SEC))} s`}
              active={preview === 'playing'} disabled={off} onPress={() => void listen()} />
            <StudioButton compact gold label={`${t('btnApply')} · ${fxLabel}`} disabled={off}
              onPress={() => onFx(fx, semitones, sampleOffset, strength)} />
          </StudioGroup>
          {(preview === 'working' || preview === 'failed') && <Text accessibilityLiveRegion="polite" style={studioStyles.label}>
            {t(preview === 'working' ? 'studioFxWorking' : 'studioFxFailed')}
          </Text>}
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

function FadeSlider({ label, duration, value, onChange }: {
  label: string; duration: number; value?: number; onChange: (sec: number) => void;
}) {
  const [live, setLive] = useState<number | null>(null);
  const seconds = fadeSeconds(duration, value);
  return (
    <View style={styles.row}>
      <Text style={[studioStyles.label, styles.name]}>{label} · {(live ?? seconds).toFixed(2)} s</Text>
      <StudioSlider label={label} value={seconds} min={0.05} max={Math.min(10, duration)} step={0.05}
        onLive={setLive} onChange={(sec) => { setLive(null); onChange(sec); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  name: { width: 150 },
});
