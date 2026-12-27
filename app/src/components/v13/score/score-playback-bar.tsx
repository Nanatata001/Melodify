import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { FadeIn } from '@/components/ui/motion';
import { GlassIconButton, GlassSegmented } from '@/components/v13/glass/controls';
import { GlassButton } from '@/components/v13/glass/primitives';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { useI18n } from '@/lib/v13/i18n';
import { chordPitches } from '@/lib/v13/score-bridge';
import { getActiveV13Project, getV13State, patchV13Transport, patchV13Ui, useV13Store, useV13StoreLive } from '@/state/v13-store';
import type { AudioSourceMode, StudioProject } from '@/types/v13';

import { ScoreButton, ScoreSelect, scoreStyles } from './score-controls';
import type { ScoreEntry } from './score-model';
import { scoreStrings } from './strings';

export const speeds = [0.5, 0.75, 1, 1.25].map((speed) => ({ key: String(speed), label: `${speed}×` }));

function audioUri(project: StudioProject | null, source: AudioSourceMode) {
  if (!project) return null;
  const original = project.sourceAudioUri ?? project.layers[0]?.clips[0]?.uri ?? null;
  if (source === 'synth') return null;
  return source === 'separated' ? project.separatedAudioUri ?? original : original;
}

/** Audio sources this song has. A leftover choice it has not shows as what audioUri plays instead. */
export function useAudioSources(guitar: boolean) {
  const { t } = useI18n();
  const original = useV13Store((s) => !!audioUri(getActiveV13Project(s), 'original'));
  const separated = useV13Store((s) => !!getActiveV13Project(s)?.separatedAudioUri);
  const source = useV13Store((s) => s.transport.audioSource);
  const options: [AudioSourceMode, string][] = [
    ...(original ? [['original', t('originalAudio')] as [AudioSourceMode, string]] : []),
    ...(separated ? [['separated', t(guitar ? 'separatedGuitar' : 'separatedPhin')] as [AudioSourceMode, string]] : []),
    ['synth', t('synthAudio')],
  ];
  return { options, source: options.some(([id]) => id === source) ? source : original ? 'original' as const : 'synth' as const };
}

export function stopScorePlayback() {
  v13AudioEngine.stop();
  patchV13Transport({ playing: false, currentTimeSec: 0 });
}

/** Move the playhead; the audio engine restarts there, the synth loop picks the new time up on its next tick. */
export function seekScorePlayback(sec: number) {
  const at = Math.max(0, sec);
  patchV13Transport({ currentTimeSec: at });
  void v13AudioEngine.seek(at);
}

const BEATS_PER_BAR = 4;
/** Web books synth notes this far ahead on the audio clock, so a busy page cannot make them late. Native plays at once. */
const LOOK_AHEAD_SEC = Platform.OS === 'web' ? 0.12 : 0;
const CLICK_MIDI = [96, 84]; // bar-start accent, other beats

export function useScorePlayback(
  project: StudioProject, entries: ScoreEntry[], audition: (pitches: number[], duration: number, delaySec?: number) => void, onError: () => void,
) {
  const playing = useV13StoreLive((s) => s.transport.playing);
  const source = useV13StoreLive((s) => s.transport.audioSource);
  const uri = audioUri(project, source);
  const metronome = useV13StoreLive((s) => !!s.ui.metronome);
  const countIn = useRef<ReturnType<typeof setTimeout>[]>([]);
  const beatMs = 60000 / (project.bpm || 108);
  const cancelCountIn = () => { countIn.current.forEach(clearTimeout); countIn.current = []; };
  // Leaving the song ends its sound too, wherever the next one was opened from.
  useEffect(() => () => { cancelCountIn(); v13AudioEngine.stop(); }, []);
  // shortcut: setInterval clicks drift a few ms against the synth loop; move to a shared clock if tight sync is needed
  useEffect(() => {
    if (!playing || !metronome) return;
    let beat = 0;
    const click = () => audition([CLICK_MIDI[beat++ % BEATS_PER_BAR ? 1 : 0]], 0.05);
    click();
    const timer = setInterval(click, beatMs / getV13State().transport.speed);
    return () => clearInterval(timer);
  }, [playing, metronome, beatMs, audition]);
  const clip = uri ? project.layers.flatMap((layer) => layer.clips).find((clip) => clip.uri === uri) : undefined;

  useEffect(() => v13AudioEngine.onTimeUpdate((sec) => {
    if (uri && getV13State().transport.playing) patchV13Transport({ currentTimeSec: sec });
  }), [uri]);

  useEffect(() => {
    if (!playing || uri || !entries.length) return;
    const ordered = [...entries].sort((a, b) => a.startMs - b.startMs);
    const total = ordered.reduce((end, entry) => Math.max(end, entry.endMs / 1000), 0);
    const initial = getV13State().transport;
    let position = initial.loopOn ? Math.min(total, initial.loopA) : initial.currentTimeSec;
    if (position >= total) position = 0;
    let previousTime = Date.now();
    let next = 0;
    let speed = initial.speed;

    const seek = (sec: number) => {
      v13AudioEngine.cancelBookedNotes();
      position = sec;
      next = ordered.findIndex((entry) => entry.startMs / 1000 >= sec - 0.001);
      if (next < 0) next = ordered.length;
    };
    /** Play what starts from `now` up to the look-ahead, but nothing from `end` (the loop point) on. */
    const trigger = (now: number, end: number) => {
      while (next < ordered.length && ordered[next].startMs / 1000 <= now + LOOK_AHEAD_SEC * speed && ordered[next].startMs / 1000 < end) {
        const { item, startMs, endMs } = ordered[next++];
        const pitches = item.type === 'note' ? [item.midi] : item.type === 'chord' ? chordPitches(item.chord) : [];
        const duration = Math.max(0.12, (Math.min(endMs / 1000, end) - startMs / 1000) / speed);
        audition(pitches, duration, Math.max(0, (startMs / 1000 - now) / speed));
      }
    };

    v13AudioEngine.setMasterVolume(initial.masterVol);
    seek(position);
    patchV13Transport({ currentTimeSec: position });
    trigger(position, initial.loopOn && initial.loopA < total ? Math.min(total, initial.loopB) : total);
    const timer = setInterval(() => {
      const transport = getV13State().transport;
      if (!transport.playing) return;
      if (transport.currentTimeSec !== position) seek(transport.currentTimeSec);
      const now = Date.now();
      const nextPosition = position + ((now - previousTime) / 1000) * transport.speed;
      previousTime = now;
      const loop = transport.loopOn && transport.loopA < total;
      const end = loop ? Math.min(total, transport.loopB) : total;
      if (transport.speed !== speed) {
        speed = transport.speed;
        if (LOOK_AHEAD_SEC) seek(nextPosition); // booked at the old speed: book again
      }
      trigger(nextPosition, end);
      if (nextPosition >= end) {
        if (loop) {
          seek(transport.loopA);
          trigger(position, end);
        } else {
          clearInterval(timer);
          patchV13Transport({ playing: false, currentTimeSec: 0 });
          return;
        }
      } else {
        position = nextPosition;
      }
      patchV13Transport({ currentTimeSec: position });
    }, 35);
    return () => {
      clearInterval(timer);
      v13AudioEngine.cancelBookedNotes();
    };
  }, [audition, entries, playing, uri]);

  const togglePlayback = () => {
    const transport = getV13State().transport;
    if (transport.playing) {
      v13AudioEngine.stop();
      patchV13Transport({ playing: false });
      return;
    }
    if (countIn.current.length) { cancelCountIn(); return; }
    if (!uri && !entries.some(({ item }) => item.type !== 'rest')) return;
    if (!metronome) { start(); return; }
    const gap = beatMs / transport.speed;
    countIn.current = Array.from({ length: BEATS_PER_BAR }, (_, i) =>
      setTimeout(() => audition([CLICK_MIDI[i ? 1 : 0]], 0.05), i * gap));
    countIn.current.push(setTimeout(() => { countIn.current = []; start(); }, BEATS_PER_BAR * gap));
  };

  const start = () => {
    const transport = getV13State().transport;
    const from = transport.loopOn ? transport.loopA : transport.currentTimeSec;
    patchV13Transport({ playing: true });
    if (uri) {
      void v13AudioEngine.play({
        uri,
        trimStart: clip ? Math.max(0, clip.trimStart || 0) : undefined,
        duration: clip && clip.duration > 0 ? clip.duration * (clip.stretchRate || 1) : undefined,
        startSec: clip && from >= clip.duration - 0.05 ? 0 : from,
        speed: transport.speed,
        masterVol: transport.masterVol,
        loopOn: transport.loopOn,
        loopA: transport.loopA,
        loopB: transport.loopB,
        // back to the start, as the synth does, or the next press would play the last instant only
        onEnded: () => patchV13Transport({ playing: false, currentTimeSec: 0 }),
      }).catch(() => {
        patchV13Transport({ playing: false });
        onError();
      });
    }
  };

  return { playing, togglePlayback, canPlay: !!uri || entries.some(({ item }) => item.type !== 'rest') };
}

export function ScorePlaybackSettings({ guitar, mobile }: {
  guitar: boolean;
  mobile: boolean;
}) {
  const { t } = useI18n();
  const [advanced, setAdvanced] = useState(false);
  const advancedLabel = t('scorePlaybackAdvanced', 'ขั้นสูง');
  const transport = useV13Store((s) => s.transport);
  const metronome = useV13Store((s) => !!s.ui.metronome);
  const time = Math.max(0, Math.floor(transport.currentTimeSec));
  const { options: sourceOptions, source } = useAudioSources(guitar);
  const setLoop = (loopOn: boolean, loopA: number, loopB: number) => {
    v13AudioEngine.setLoop(loopOn, loopA, loopB);
    patchV13Transport({ loopOn, loopA, loopB });
  };
  const setSpeed = (key: string) => {
    const speed = Number(key);
    v13AudioEngine.setSpeed(speed);
    patchV13Transport({ speed });
  };

  return (
    <>
      <Text style={styles.clock}>{Math.floor(time / 60)}:{String(time % 60).padStart(2, '0')}</Text>
      <ScoreSelect label={t(scoreStrings.audioSource)} value={source} options={sourceOptions}
        onChange={(audioSource) => {
          if (audioSource === source) return;
          if (transport.playing) stopScorePlayback();
          patchV13Transport({ audioSource });
        }} />
      {mobile ? (
        <ScoreSelect label={t('practiceSpeedLbl')} options={speeds.map(({ key, label }) => [key, label] as const)}
          value={String(transport.speed)} onChange={setSpeed} />
      ) : (
        <GlassSegmented label={t('practiceSpeedLbl')} options={speeds} value={String(transport.speed)} style={styles.speed}
          onChange={setSpeed} />
      )}
      <ScoreButton label={t('scoreMetronome')} selected={metronome} tone={metronome ? 'goldSoft' : 'plain'}
        onPress={() => patchV13Ui({ metronome: !metronome })} />
      <Pressable accessibilityRole="button" accessibilityLabel={advancedLabel} aria-expanded={advanced}
        onPress={() => setAdvanced((open) => !open)} style={styles.disclosure}>
        <Text style={scoreStyles.title}>{advancedLabel} {advanced ? '⌃' : '⌄'}</Text>
      </Pressable>
      {advanced && (
        <FadeIn style={[scoreStyles.row, styles.advanced]}>
          <View style={scoreStyles.row}>
            <Text style={scoreStyles.muted}>{t('audioOffset')}</Text>
            <View style={styles.stepper}>
              <GlassIconButton style={styles.step} icon={<Text style={scoreStyles.title}>−</Text>} label={`${t('audioOffset')} -20 ms`}
                disabled={transport.offsetMs <= -500}
                onPress={() => patchV13Transport({ offsetMs: Math.max(-500, transport.offsetMs - 20) })} />
              <Text style={styles.offset}>{transport.offsetMs >= 0 ? '+' : ''}{transport.offsetMs} ms</Text>
              <GlassIconButton style={styles.step} icon={<Text style={scoreStyles.title}>+</Text>} label={`${t('audioOffset')} 20 ms`}
                disabled={transport.offsetMs >= 500}
                onPress={() => patchV13Transport({ offsetMs: Math.min(500, transport.offsetMs + 20) })} />
            </View>
          </View>
          <View style={scoreStyles.row}>
            <ScoreButton label={transport.loopOn ? `${t('loopRange')} (${transport.loopA}s–${transport.loopB}s)` : t('loopRange')}
              selected={transport.loopOn} tone={transport.loopOn ? 'goldSoft' : 'plain'}
              onPress={() => setLoop(!transport.loopOn, transport.loopA, transport.loopB)} />
            {transport.loopOn && (
              <>
                <GlassButton label={t('setA')} variant="ghost" onPress={() => setLoop(true, time, Math.max(time + 1, transport.loopB))} />
                <GlassButton label={t('setB')} variant="ghost" onPress={() => setLoop(true, transport.loopA, Math.max(transport.loopA + 1, Math.ceil(transport.currentTimeSec)))} />
              </>
            )}
          </View>
        </FadeIn>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  clock: { ...scoreStyles.mono, color: '#d4a857', paddingHorizontal: 8 },
  speed: { flexWrap: 'wrap', maxWidth: '100%' },
  disclosure: { minWidth: 44, minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  advanced: { width: '100%' },
  step: { width: 44, height: 44 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  offset: { ...scoreStyles.mono, minWidth: 58, textAlign: 'center' },
});
