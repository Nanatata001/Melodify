import { memo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { GlassSegmented } from '@/components/v13/glass/controls';
import { useI18n } from '@/lib/v13/i18n';
import { semitonesForFret } from '@/lib/music';
import { mod12, resolveTuning } from '@/lib/v13/score-bridge';
import { isTouchDevice } from '@/theme/layout';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { ScaleLockId, V13UiState } from '@/types/v13';

import { ScoreButton, ScoreSelect, scoreStyles } from './score-controls';
import { chordPad, isPhinScale, pianoKeys, pitchName, scaleLocks, scaleOptions, thaiPad, thaiPitch } from './score-model';
import { scoreStrings } from './strings';

type FretPosition = { stringIdx: number; fret: number };
const frets = Array.from({ length: 13 }, (_, i) => i);

/** Horizontal scroller that shows an edge fade and a chevron while more content is to the right. */
function HScroll({ onWidth, children }: { onWidth: (width: number) => void; children: ReactNode }) {
  const [box, setBox] = useState({ view: 0, content: 0, x: 0 });
  const more = box.content - box.view - box.x > 4;
  return (
    <View>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" scrollEventThrottle={32}
        onLayout={(event) => { const view = event.nativeEvent.layout.width; if (!view) return; /* hidden tab */ setBox((b) => ({ ...b, view })); onWidth(view); }}
        onContentSizeChange={(content) => setBox((b) => ({ ...b, content }))}
        onScroll={(event) => { const x = event.nativeEvent.contentOffset.x; setBox((b) => ({ ...b, x })); }}>
        {children}
      </ScrollView>
      {more && (
        <View pointerEvents="none" style={styles.edge}><Icon name="chevron-right" size={18} color={T.accent} /></View>
      )}
    </View>
  );
}

export const ScoreInputs = memo(function ScoreInputs({ guitar, input, onInput, tuning, strings, scaleLock, doMidi, onTune, onScale, onNote, onChord }: {
  guitar: boolean;
  input: NonNullable<V13UiState['scoreInput']>;
  onInput: (input: NonNullable<V13UiState['scoreInput']>) => void;
  tuning: string;
  strings: number[];
  scaleLock: ScaleLockId;
  /** the sheet's ด */
  doMidi: number;
  onTune: (id: string) => void;
  onScale: (id: ScaleLockId) => void;
  onNote: (midi: number, position?: FretPosition) => void;
  onChord: (chord: string) => void;
}) {
  const { t } = useI18n();
  const [fretWidth, setFretWidth] = useState(0);
  const [pianoWidth, setPianoWidth] = useState(0);
  const lock = scaleLocks[scaleLock];
  const tuningOptions = (guitar ? ['standard', 'drop_d', 'eb', 'phin'] : ['Am', 'Gm', 'Em']).map((id) => {
    const pitches = Object.values(resolveTuning(guitar ? 'guitar' : 'phin', id).open).map(pitchName).join(' - ');
    const name = id === 'standard' ? t('standardGuitar') : ({ drop_d: 'Drop D', eb: 'E♭', phin: 'Open Am' }[id] ?? id);
    return [id, `${name} (${pitches})`] as const;
  });
  const fretCell = Math.max(48, (fretWidth - 114 - 13 * 4) / 13);
  const pianoCell = Math.max(44, (pianoWidth - 15 * 4) / 16);

  const touch = isTouchDevice();
  const inputOptions = (['neck', 'piano', 'pad'] as const).map((key) => ({
    key, label: t({ neck: 'scoreInputNeck', piano: 'scoreInputPiano', pad: 'scoreInputPad' }[key]),
  }));

  return (
    <>
      <GlassSegmented label={t('scoreInputTool')} value={input} options={inputOptions} onChange={onInput} />
      {input === 'neck' && <View style={scoreStyles.card}>
        <View style={[scoreStyles.row, { justifyContent: 'space-between' }]}>
          <View style={{ flexShrink: 1 }}>
            <Text style={scoreStyles.title}>{guitar ? t(scoreStrings.guitarFretboard) : t('fretTitle')}</Text>
            <Text style={scoreStyles.muted}>{guitar ? t(scoreStrings.guitarFretHint) : t('fretSub')}</Text>
          </View>
          <View style={scoreStyles.row}>
            <Text style={scoreStyles.muted}>{t('scoreTuningLbl')}</Text>
            <ScoreSelect label={t('scoreTuningLbl')} value={tuning} options={tuningOptions} onChange={onTune} />
            <Text style={scoreStyles.muted}>{t('scaleLockLabel')}</Text>
            <ScoreSelect label={t('scaleLockLabel')} value={scaleLock}
              options={scaleOptions.filter(([id]) => !guitar || !isPhinScale(id)).map(([id, key]) => [id, t(key)] as const)} onChange={onScale} />
          </View>
        </View>
        <HScroll onWidth={setFretWidth}>
          <View style={{ gap: 4, paddingRight: 2 }}>
            <View style={styles.fretRow}>
              <Text style={[styles.fretHeader, styles.stringLabel]}>{guitar ? 'TAB' : tuning}</Text>
              {frets.map((fret) => (
                <Text key={fret} style={[styles.fretHeader, { width: fretCell }]}>{fret === 0 ? 'OPEN' : `F${fret}`}</Text>
              ))}
            </View>
            {strings.map((open, stringIdx) => {
              const stringLabel = guitar ? `S${stringIdx + 1}` : t(`scoreString${stringIdx + 1}`);
              return (
                <View key={stringIdx} style={styles.fretRow}>
                  <Text style={[scoreStyles.muted, styles.stringLabel]}>{stringLabel} {pitchName(open)}</Text>
                  {frets.map((fret) => {
                    const midi = open + semitonesForFret(fret, !guitar);
                    const pc = mod12(midi);
                    const isRoot = pc === (lock?.root ?? mod12(doMidi));
                    const disabled = !!lock && !lock.pitches.includes(pc);
                    const pitch = pitchName(midi);
                    return (
                      <ScoreButton key={fret} label={pitch} accessibilityLabel={`${stringLabel} ${fret === 0 ? 'OPEN' : `F${fret}`} · ${pitch}`}
                        disabled={disabled} tone={isRoot ? 'goldSoft' : 'plain'} style={[
                          styles.fret, { width: fretCell },
                          !isRoot && scoreStyles.inset, !!lock && !disabled && { borderColor: T.accentBorder },
                          isRoot && { borderColor: T.accent }, disabled && { opacity: 0.24 },
                        ]} onPress={() => onNote(midi, { stringIdx, fret })}>
                        <Text style={[scoreStyles.title, { color: isRoot ? T.accent : T.text }]}>{thaiPitch(midi, doMidi)}</Text>
                        <Text style={styles.fretHeader}>{pitch}</Text>
                      </ScoreButton>
                    );
                  })}
                </View>
              );
            })}
          </View>
        </HScroll>
      </View>}
      {input === 'piano' && <View style={scoreStyles.card}>
        <Text style={scoreStyles.title}>{t('pianoTitle')}</Text>
        <HScroll onWidth={setPianoWidth}>
          <View style={styles.pianoRow}>
            {pianoKeys.map(([key, midi]) => {
              const pitch = pitchName(midi);
              const sharp = pitch.includes('#');
              const ink = sharp ? T.text : T.accentInk;
              return (
                <Pressable key={midi} accessibilityRole="button" accessibilityLabel={`${thaiPitch(midi, doMidi)} ${pitch}${touch ? '' : ` · ${key}`}`}
                  onPress={() => onNote(midi)} style={({ pressed }) => [
                    styles.piano, { width: pianoCell }, sharp && styles.sharp,
                    pressed && { backgroundColor: T.accent },
                  ]}>
                  <Text style={[scoreStyles.title, { color: ink }]}>{thaiPitch(midi, doMidi)}</Text>
                  <Text style={[styles.fretHeader, { color: ink, opacity: 0.85 }]}>{touch ? pitch : `${pitch} · ${key}`}</Text>
                </Pressable>
              );
            })}
          </View>
        </HScroll>
      </View>}
      {input === 'pad' && <View style={scoreStyles.card}>
        <Text style={scoreStyles.title}>{t('padTitle')}</Text>
        <View style={scoreStyles.row}>
          {thaiPad.map(([key, pitch]) => {
            const midi = pitch + doMidi - 60;
            const label = thaiPitch(midi, doMidi);
            return <ScoreButton key={key} label={touch ? label : `${label} (${key})`} onPress={() => onNote(midi)} />;
          })}
        </View>
        <View style={scoreStyles.row}>
          {chordPad.map(([key, chord]) => (
            <ScoreButton key={key} label={touch ? chord : `${chord} (${key})`} tone="goldSoft" onPress={() => onChord(chord)} />
          ))}
        </View>
        {!touch && <Text style={scoreStyles.muted}>{t(scoreStrings.keyboardHint)}</Text>}
      </View>}
    </>
  );
});

const styles = StyleSheet.create({
  edge: {
    position: 'absolute', right: 0, top: 0, bottom: 0, width: 32, alignItems: 'flex-end', justifyContent: 'center',
    backgroundColor: 'rgba(10, 12, 18, 0.72)', borderTopRightRadius: 9, borderBottomRightRadius: 9,
  },
  fretRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fret: { paddingHorizontal: 0, borderRadius: 8 },
  fretHeader: { color: T.text3, fontFamily: F.num, fontSize: 10, textAlign: 'center' },
  stringLabel: { width: 110, flexShrink: 0 },
  pianoRow: { flexDirection: 'row', gap: 4, paddingVertical: 4 },
  piano: {
    height: 92, borderRadius: 9, backgroundColor: '#e5e8ed', borderWidth: 1,
    borderColor: T.borderStrong, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 8, gap: 3,
  },
  sharp: { backgroundColor: '#1c212c', height: 76 },
});
