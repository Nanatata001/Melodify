import { V13AudioEngine, extractPeaksFromSamples, syntheticPeaks } from '@/lib/v13/audio-engine';
import {
  buildShareSnapshot,
  buildTeamCorrectionPayload,
  compositionItemsToPitchEvents,
  pitchEventsToCompositionItems,
  validateTranscribeRequest,
} from '@/lib/v13/backend-bridge';
import { clampMasterVolume, clampPlaybackRate, createStarterProject } from '@/state/v13-store';
import type { CompositionItem } from '@/types/v13';

describe('v13 audio-engine invariants', () => {
  test('clamps playback rate to 0.5x..1.25x', () => {
    expect(clampPlaybackRate(0.2)).toBe(0.5);
    expect(clampPlaybackRate(1.5)).toBe(1.25);
    expect(clampPlaybackRate(1.0)).toBe(1.0);
  });

  test('allows master volume = 0 (mute) without falling back to default', () => {
    expect(clampMasterVolume(0)).toBe(0);
    expect(clampMasterVolume(-1)).toBe(0);
    expect(clampMasterVolume(2)).toBe(1);
    expect(clampMasterVolume(Number.NaN)).toBe(0.82);
  });

  test('computeBufferSpan uses source-buffer seconds without dividing by playbackRate', () => {
    expect(V13AudioEngine.computeBufferSpan(10, 2, 1)).toBe(8);
    expect(V13AudioEngine.computeBufferSpan(10, 2, 1.25)).toBe(10);
  });

  test('extractPeaksFromSamples and syntheticPeaks return normalized values', () => {
    const samples = new Float32Array([0, 0.5, -1, 0.25, 0.1, -0.5, 0.8, 0.2]);
    const peaks = extractPeaksFromSamples(samples, 4);
    expect(peaks).toHaveLength(4);
    expect(Math.max(...peaks)).toBe(1);
    expect(syntheticPeaks('demo-clip', 16)).toHaveLength(16);
  });
});

describe('v13 backend-bridge', () => {
  test('validateTranscribeRequest bypasses server consent for local ONNX', () => {
    expect(() =>
      validateTranscribeRequest({
        uri: 'file://a.wav',
        fileName: 'a.wav',
        instrument: 'phin',
        consentAudio: false,
        useLocalOnnx: true,
      }),
    ).not.toThrow();

    expect(() =>
      validateTranscribeRequest({
        uri: 'file://a.wav',
        fileName: 'a.wav',
        instrument: 'phin',
        consentAudio: false,
        useLocalOnnx: false,
      }),
    ).toThrow();
  });

  test('compositionItemsToPitchEvents skips chords without advancing cursor', () => {
    const items: CompositionItem[] = [
      { id: 'c1', type: 'chord', chord: 'Am', dur: 4 },
      { id: 'n1', type: 'note', midi: 64, dur: 1 },
      { id: 'n2', type: 'note', midi: 67, dur: 1 },
    ];
    const events = compositionItemsToPitchEvents(items, 120);
    expect(events).toHaveLength(2);
    expect(events[0].start_ms).toBe(0);
    expect(events[1].start_ms).toBe(500);
  });

  test('buildShareSnapshot populates instrument, lai, tuning, bpm and edited_events', () => {
    const proj = createStarterProject('ลายทดสอบ');
    const snap = buildShareSnapshot(proj);
    expect(snap.instrument).toBe('phin');
    expect(snap.bpm).toBe(proj.bpm);
    expect(snap.edited_events.length).toBeGreaterThan(0);
    expect(snap.studio.id).toBe(proj.id);
  });

  test('buildTeamCorrectionPayload emits valid FastAPI CorrectionIn serverPayload', () => {
    const proj = createStarterProject('ลายแก้โน้ต');
    const res = buildTeamCorrectionPayload(proj, [], [{ op: 'pitch', index: 0, detail: '+2' }]);
    expect(res.serverPayload.edited_events.length).toBeGreaterThan(0);
    expect(res.serverPayload.edit_ops).toHaveLength(1);
    expect(res.serverPayload.meta.instrument).toBe('phin');
  });

  test('pitchEventsToCompositionItems round-trips note count and midi', () => {
    const proj = createStarterProject();
    const events = compositionItemsToPitchEvents(proj.compositionItems, 112);
    const back = pitchEventsToCompositionItems(events, 112);
    expect(back).toHaveLength(events.length);
    expect(back[0].type === 'note' ? back[0].midi : -1).toBe(events[0].midi_pitch);
  });
});
