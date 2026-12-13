import { Platform } from 'react-native';

import { CONSENT_VERSION, setApiBase, setToken, setWebSession } from '@/lib/api';
import {
  V13AudioEngine,
  extractPeaksFromSamples,
  resolvePlayableClips,
  syntheticPeaks,
} from '@/lib/v13/audio-engine';
import {
  buildDemucsStemLayer,
  buildShareSnapshot,
  buildTeamCorrectionPayload,
  compositionItemsToPitchEvents,
  pitchEventsToCompositionItems,
  signOutV13Backend,
  transcribeClipOnBackend,
  validateTranscribeRequest,
} from '@/lib/v13/backend-bridge';
import { clampMasterVolume, clampPlaybackRate, createStarterProject } from '@/state/v13-store';
import type { CompositionItem, StudioLayer } from '@/types/v13';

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

  test('buildDemucsStemLayer uses provided instrument instead of hardcoding phin', () => {
    const guitarStem = buildDemucsStemLayer('Guitar Stem', 'http://localhost:8000/api/jobs/7/separated-audio', 24, 1, 'guitar');
    expect(guitarStem.instrument).toBe('guitar');
    expect(guitarStem.clips[0].uri).toBe('http://localhost:8000/api/jobs/7/separated-audio');

    const defaultStem = buildDemucsStemLayer('Phin Stem', 'http://localhost:8000/api/jobs/8/separated-audio', 12);
    expect(defaultStem.instrument).toBe('phin');
  });

  test('transcribeClipOnBackend sends consent_version, consent_at, start/end, and returns real Demucs/audio routes', async () => {
    const origFetch = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    setApiBase('http://localhost:8000');
    setToken(null);

    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ ok: true, dev_login: true }), { status: 200 });
      }
      if (url.startsWith('blob:') || url.startsWith('file:')) {
        return new Response(new Blob(['RIFF'], { type: 'audio/wav' }), { status: 200 });
      }
      if (url.endsWith('/api/queue/jobs')) {
        return new Response(JSON.stringify({ queue_id: 'q_123' }), { status: 200 });
      }
      if (url.endsWith('/api/queue/jobs/q_123')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            step: 'done',
            step_th: 'เสร็จสิ้น',
            position: null,
            eta_s: 0,
            result: {
              job_id: 42,
              sha: 'abcdef123456',
              cached: false,
              result: {
                estimated_bpm: 120,
                instrument: 'guitar',
                detected_root_midi: 64,
                timings_ms: {},
                events: [
                  { start_ms: 0, end_ms: 500, midi_pitch: 64, confidence: 0.95, legato_marker: null },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    try {
      const res = await transcribeClipOnBackend({
        uri: 'blob:http://localhost/clip',
        fileName: 'riff.wav',
        instrument: 'guitar',
        tuning: 'standard',
        consentAudio: true,
        consentStoreAudio: true,
        startSec: 1.5,
        endSec: 12.25,
      });

      const postCall = calls.find((c) => c.url.endsWith('/api/queue/jobs'));
      expect(postCall).toBeDefined();
      expect(postCall?.init?.credentials).toBe('include');
      const form = postCall?.init?.body as FormData;
      expect(form.get('consent_version')).toBe(CONSENT_VERSION);
      expect(typeof form.get('consent_at')).toBe('string');
      expect(Number.isNaN(Date.parse(String(form.get('consent_at'))))).toBe(false);
      expect(form.get('start')).toBe('1.5');
      expect(form.get('end')).toBe('12.25');
      expect(form.get('start_s')).toBeNull();
      expect(form.get('end_s')).toBeNull();

      expect(res.jobId).toBe(42);
      expect(res.separatedAudioUrl).toBe('http://localhost:8000/api/jobs/42/separated-audio');
      expect(res.sourceAudioUrl).toBe('http://localhost:8000/api/audio/abcdef123456');
    } finally {
      globalThis.fetch = origFetch;
      await signOutV13Backend();
    }
  });

  test('transcribeClipOnBackend does not hardcode Bearer dev-login when dev_login is false', async () => {
    const origFetch = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    setApiBase('https://api.example.com');
    setWebSession('sess_abc');

    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ ok: true, dev_login: false }), { status: 200 });
      }
      if (url.endsWith('/api/auth/me')) {
        return new Response(JSON.stringify({ email: 'u@example.com', session_id: 'sess_abc' }), { status: 200 });
      }
      if (url.startsWith('blob:')) {
        return new Response(new Blob(['RIFF'], { type: 'audio/wav' }), { status: 200 });
      }
      if (url.endsWith('/api/queue/jobs')) {
        return new Response(JSON.stringify({ queue_id: 'q_prod' }), { status: 200 });
      }
      if (url.endsWith('/api/queue/jobs/q_prod')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            step: 'done',
            step_th: 'เสร็จสิ้น',
            position: null,
            eta_s: 0,
            result: {
              job_id: 99,
              sha: 'deadbeef00',
              cached: false,
              result: { estimated_bpm: 112, instrument: 'phin', detected_root_midi: 64, timings_ms: {}, events: [] },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    try {
      await transcribeClipOnBackend({
        uri: 'blob:https://api.example.com/clip',
        fileName: 'test.wav',
        instrument: 'phin',
        consentAudio: true,
        consentStoreAudio: false,
      });

      const postCall = calls.find((c) => c.url.endsWith('/api/queue/jobs'));
      const headers = (postCall?.init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
      expect(postCall?.init?.credentials).toBe('include');
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
    }
  });
});

describe('v13 audio-engine multi-layer & auth fetch', () => {
  test('resolvePlayableClips honors solo, muted, startSec, gain, and stretchRate', () => {
    const layers: StudioLayer[] = [
      {
        id: 'l1',
        name: 'Layer 1',
        color: '#fff',
        instrument: 'phin',
        volume: 0.5,
        muted: false,
        solo: false,
        channelMode: 'stereo',
        waveMode: 'wave',
        missingMedia: false,
        clips: [
          {
            id: 'c1',
            name: 'Clip 1',
            startSec: 2,
            duration: 5,
            trimStart: 0.5,
            gain: 0.8,
            stretchRate: 1.1,
            fadeIn: false,
            fadeOut: false,
            mediaId: 'm1',
            uri: 'blob:1',
            peaks: [],
            synthNotes: null,
          },
        ],
      },
      {
        id: 'l2',
        name: 'Layer 2 (Solo)',
        color: '#0f0',
        instrument: 'guitar',
        volume: 0.8,
        muted: false,
        solo: true,
        channelMode: 'stereo',
        waveMode: 'wave',
        missingMedia: false,
        clips: [
          {
            id: 'c2',
            name: 'Clip 2',
            startSec: 1.5,
            duration: 6,
            trimStart: 0,
            gain: 1.0,
            stretchRate: 0.9,
            fadeIn: false,
            fadeOut: false,
            mediaId: 'm2',
            uri: 'blob:2',
            peaks: [],
            synthNotes: null,
          },
        ],
      },
      {
        id: 'l3',
        name: 'Layer 3 (Muted Solo)',
        color: '#f00',
        instrument: 'phin',
        volume: 1,
        muted: true,
        solo: true,
        channelMode: 'stereo',
        waveMode: 'wave',
        missingMedia: false,
        clips: [
          {
            id: 'c3',
            name: 'Clip 3',
            startSec: 0,
            duration: 4,
            trimStart: 0,
            gain: 1,
            stretchRate: 1,
            fadeIn: false,
            fadeOut: false,
            mediaId: 'm3',
            uri: 'blob:3',
            peaks: [],
            synthNotes: null,
          },
        ],
      },
    ];

    const soloOnly = resolvePlayableClips(layers);
    expect(soloOnly).toHaveLength(1);
    expect(soloOnly[0]).toMatchObject({
      layerId: 'l2',
      clipId: 'c2',
      startSec: 1.5,
      gain: 0.8,
      stretchRate: 0.9,
    });

    layers[1].solo = false;
    const unmutedMix = resolvePlayableClips(layers);
    expect(unmutedMix).toHaveLength(2);
    expect(unmutedMix[0].gain).toBeCloseTo(0.4);
    expect(unmutedMix[1].gain).toBeCloseTo(0.8);
  });

  test('V13AudioEngine fetches protected API audio with credentials: include on web', async () => {
    const origOS = Platform.OS;
    const origFetch = globalThis.fetch;
    const origWin = (globalThis as unknown as { window?: unknown }).window;
    Platform.OS = 'web';

    const decodeAudioData = jest.fn(async () => ({
      duration: 2,
      getChannelData: () => new Float32Array([0.1, -0.5, 0.3, 0]),
    }));
    (globalThis as unknown as { window: unknown }).window = {
      AudioContext: jest.fn(() => ({
        state: 'running',
        currentTime: 0,
        decodeAudioData,
      })),
    };

    const fetchMock = jest.fn(async () => new Response(new ArrayBuffer(16), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const engine = new V13AudioEngine();
      setApiBase('http://localhost:8000');
      const res = await engine.decodePeaks('http://localhost:8000/api/jobs/42/separated-audio', 4);
      expect(res.duration).toBe(2);
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:8000/api/jobs/42/separated-audio',
        expect.objectContaining({ credentials: 'include' }),
      );
    } finally {
      Platform.OS = origOS;
      globalThis.fetch = origFetch;
      (globalThis as unknown as { window?: unknown }).window = origWin;
    }
  });
});
