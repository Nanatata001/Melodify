import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { FadeIn } from '@/components/ui/motion';
import { GlassIconButton } from '@/components/v13/glass/controls';
import { useI18n } from '@/lib/v13/i18n';
import { getV13State, updateActiveV13Project, useV13Store } from '@/state/v13-store';
import { F } from '@/theme/tokens';
import { V13_DARK as T, V13_RADIUS } from '@/theme/v13-tokens';

import { isOnset, phraseAt, phraseGuide, splitPhrases, type Phrase } from './phrases';
import { ScoreButton, scoreStyles } from './score-controls';
import { barAt, revealBar } from './score-follow';
import type { ScoreEntry } from './score-model';
import { seekScorePlayback } from './score-playback-bar';
import { applyLoop } from './score-transport';

type Transport = ReturnType<typeof getV13State>['transport'];
const near = (x: number, y: number) => Math.abs(x - y) < 1e-3;
/** While a loop plays, it names the phrase, so the wrap at its end does not flash the next one. */
const currentPhrase = (phrases: readonly Phrase[], { playing, loopOn, loopA, currentTimeSec }: Transport) =>
  phraseAt(phrases, playing && loopOn ? loopA : currentTimeSec);
const isLooping = (phrase: Phrase | undefined, { loopOn, loopA, loopB }: Transport) =>
  !!phrase && loopOn && near(loopA, phrase.startSec) && near(loopB, phrase.endSec);

function goTo(phrase: Phrase, bpm: number) {
  if (getV13State().transport.loopOn) applyLoop(true, phrase.startSec, phrase.endSec);
  seekScorePlayback(phrase.startSec);
  revealBar(barAt(phrase.startSec, bpm));
}

export function stepPhrase(phrases: readonly Phrase[], by: -1 | 1, bpm: number) {
  const next = phrases[currentPhrase(phrases, getV13State().transport) + by];
  if (next) goTo(next, bpm);
}

export function togglePhraseLoop(phrases: readonly Phrase[], bpm: number) {
  const { transport } = getV13State();
  const phrase = phrases[currentPhrase(phrases, transport)];
  if (!phrase) return;
  if (isLooping(phrase, transport)) { applyLoop(false, phrase.startSec, phrase.endSec); return; }
  applyLoop(true, phrase.startSec, phrase.endSec);
  goTo(phrase, bpm);
}

/** Practice phrase by phrase: step, loop, and a card saying how to play it, where the cuts can be moved too. */
export function PhraseBar({ notes, phrases, bpm, custom, maxCardHeight }: {
  notes: readonly ScoreEntry[];
  phrases: readonly Phrase[];
  bpm: number;
  /** the user moved the cuts of this song */
  custom: boolean;
  maxCardHeight: number;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [cutting, setCutting] = useState(false);
  const index = useV13Store((s) => currentPhrase(phrases, s.transport));
  const phrase = phrases[index];
  const looping = useV13Store((s) => isLooping(phrase, s.transport));
  if (!phrase) return null;

  const bars = [barAt(phrase.startSec, bpm) + 1, barAt(notes[phrase.to - 1].startMs / 1000, bpm) + 1];
  const title = t('phTitle', { n: index + 1, total: phrases.length });
  const place = t('tpBar', { n: bars[0] === bars[1] ? bars[0] : `${bars[0]}–${bars[1]}` });
  const guide = open ? phraseGuide(notes.slice(phrase.from, phrase.to)) : null;
  const range = (a: number, b: number) => (a === b ? `${a}` : `${a}–${b}`);
  const lines = guide ? [
    guide.frets ? t('phPosition', { frets: range(...guide.frets), strings: guide.strings.join(', ') })
      : guide.strings.length ? t('phOpen', { strings: guide.strings.join(', ') }) : null,
    guide.shift && t('phShift', { from: guide.shift[0], to: guide.shift[1] }),
    t({ up: 'phUp', down: 'phDown', arch: 'phArch', valley: 'phValley', level: 'phLevel' }[guide.motion]),
    guide.techniques.length ? guide.techniques.map(([key, n]) => `${t(key)} ×${n}`).join(' · ') : null,
    guide.unplaced ? t('phUnplaced', { n: guide.unplaced }) : null,
    guide.unsure ? t('phUnsure', { n: guide.unsure }) : null,
  ].filter((line): line is string => !!line) : [];

  /** Nearest note start before/after `at` that can begin a phrase; strummed notes move together. */
  const onset = (at: number, by: -1 | 1) => {
    let i = at + by;
    while (i > 0 && i < notes.length && !isOnset(notes, i)) i += by;
    return i;
  };
  const starts = phrases.slice(1).map((p) => p.from);
  const save = (cuts: number[] | undefined, keep = index) => {
    const phraseCuts = cuts?.map((i) => notes[i].item.id);
    updateActiveV13Project((p) => ({ ...p, phraseCuts }));
    const next = splitPhrases(notes, bpm, phraseCuts);
    goTo(next[Math.min(keep, next.length - 1)], bpm);
  };
  /** `cut` is a phrase number: cut 1 is where the second phrase starts. */
  const move = (cut: number, by: -1 | 1) => {
    const at = phrases[cut] ? onset(phrases[cut].from, by) : 0;
    const fits = !!phrases[cut] && at > phrases[cut - 1]?.from && at < phrases[cut].to;
    return { disabled: !fits, onPress: () => save(starts.map((start, i) => (i === cut - 1 ? at : start))) };
  };
  const splitHere = () => {
    const now = getV13State().transport.currentTimeSec * 1000;
    const at = notes.findIndex((n, i) => i > phrase.from && i < phrase.to && isOnset(notes, i) && n.startMs >= now - 1);
    if (at > 0) save([...starts, at].sort((a, b) => a - b), index + 1);
  };

  return (
    // opening the card shrinks the score above it, so bring the phrase back into view
    <View style={styles.wrap} onLayout={() => { if (open) revealBar(bars[0] - 1); }}>
      {open && (
        <FadeIn style={styles.card}>
          <ScrollView style={{ maxHeight: maxCardHeight }} contentContainerStyle={styles.cardBody}>
            <Text accessibilityRole="header" style={scoreStyles.title}>{t('phHow')} · {title}</Text>
            <View style={styles.lines}>{lines.map((line) => <Text key={line} style={styles.line}>•  {line}</Text>)}</View>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: cutting }} onPress={() => setCutting((on) => !on)} style={styles.cutToggle}>
              <Text style={styles.how}>{t('phCut')} {cutting ? '⌃' : '⌄'}</Text>
            </Pressable>
            {cutting && <Text style={scoreStyles.muted}>{t('phCutHint')}</Text>}
            {cutting && <View style={scoreStyles.row}>
              <Text style={scoreStyles.muted}>{t('phStart')}</Text>
              <ScoreButton label="‹" accessibilityLabel={t('phStartEarlier')} {...move(index, -1)} />
              <ScoreButton label="›" accessibilityLabel={t('phStartLater')} {...move(index, 1)} />
              <Text style={scoreStyles.muted}>{t('phEnd')}</Text>
              <ScoreButton label="‹" accessibilityLabel={t('phEndEarlier')} {...move(index + 1, -1)} />
              <ScoreButton label="›" accessibilityLabel={t('phEndLater')} {...move(index + 1, 1)} />
              <ScoreButton label={t('phSplit')} disabled={phrase.to - phrase.from < 2} onPress={splitHere} />
              <ScoreButton label={t('phMerge')} disabled={index >= phrases.length - 1}
                onPress={() => save(starts.filter((_, i) => i !== index))} />
              {custom && <ScoreButton label={t('phAuto')} onPress={() => save(undefined)} />}
            </View>}
          </ScrollView>
        </FadeIn>
      )}
      <View style={styles.bar}>
        <GlassIconButton style={styles.step} label={t('phPrev')} disabled={index === 0} onPress={() => stepPhrase(phrases, -1, bpm)}
          icon={<Text style={styles.arrow}>‹</Text>} />
        <Pressable accessibilityRole="button" accessibilityLabel={`${title} · ${place} · ${t('phHow')}`} accessibilityState={{ expanded: open }}
          onPress={() => setOpen((on) => !on)} style={({ pressed }) => [styles.name, pressed && styles.pressed]}>
          <Text numberOfLines={1} style={styles.nameText}>{title} <Text style={scoreStyles.muted}>· {place}</Text></Text>
          <Text numberOfLines={1} style={styles.how}>{t('phHow')} {open ? '⌄' : '⌃'}</Text>
        </Pressable>
        <GlassIconButton style={styles.step} label={t('phNext')} disabled={index >= phrases.length - 1} onPress={() => stepPhrase(phrases, 1, bpm)}
          icon={<Text style={styles.arrow}>›</Text>} />
        <ScoreButton label={t('phLoop')} selected={looping} tone={looping ? 'goldSoft' : 'plain'} onPress={() => togglePhraseLoop(phrases, bpm)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginBottom: 8 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  step: { width: 44, height: 44 },
  arrow: { color: T.text, fontFamily: F.semibold, fontSize: 20, lineHeight: 24 },
  name: {
    flexGrow: 1, flexShrink: 1, minHeight: 44, maxWidth: 420, justifyContent: 'center', paddingHorizontal: 12,
    borderRadius: V13_RADIUS.sm, borderWidth: 1, borderColor: T.border, backgroundColor: T.glass1,
  },
  nameText: { color: T.text, fontFamily: F.semibold, fontSize: 14 },
  how: { color: T.accent, fontFamily: F.regular, fontSize: 12 },
  pressed: { opacity: 0.75 },
  card: { backgroundColor: T.glassModal, borderWidth: 1, borderColor: T.border, borderRadius: V13_RADIUS.md },
  cardBody: { padding: 14, gap: 6 },
  line: { color: T.text, fontFamily: F.regular, fontSize: 14, lineHeight: 21 },
  lines: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 2 },
  cutToggle: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
