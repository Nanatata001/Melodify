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
  createV13Share,
  describeSignInReadiness,
  getV13AuthHeaders,
  getV13SharedScore,
  listV13Shares,
  pitchEventsToCompositionItems,
  pollTranscription,
  revokeV13Share,
  transcribeClipOnBackend,
  validateTranscribeRequest,
} from '@/lib/v13/backend-bridge';
import { clampMasterVolume, clampPlaybackRate, createStarterProject, getV13State, setV13Projects } from '@/state/v13-store';
import type { CompositionItem, StudioLayer } from '@/types/v13';

test('clip submission retries keep the same ID and new submissions get a new ID', async () => {
  setApiBase('https://api.example.com');
  setWebSession('queue-session');
  const ids: FormDataEntryValue[] = [];
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('blob:')) return new Response(new Blob(['RIFF']));
    if (init?.method === 'POST') {
      ids.push((init.body as FormData).get('submission_id')!);
      if (ids.length === 1) throw new TypeError('Network request failed');
      return new Response(null, { status: 422 });
    }
    return Response.json({ status: 'error', step: 'error' });
  });
  const req = { uri: 'blob:clip', fileName: 'clip.wav', instrument: 'phin' as const, consentAudio: true };
  try {
    await transcribeClipOnBackend(req).catch(() => undefined);
    await transcribeClipOnBackend(req).catch(() => undefined);
    expect(ids).toHaveLength(3);
    expect(ids[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  } finally {
    fetch.mockRestore();
    setToken(null);
  }
});

test('uses the returned queue ID and signed-in session to cancel a running clip', async () => {
  setApiBase('https://api.example.com');
  setWebSession('queue-session');
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('blob:')) return new Response(new Blob(['RIFF']));
    if (init?.method === 'POST') {
      return Response.json({ queue_id: 'q_42', status: 'queued', step: 'queued', position: 2, eta_s: 10 });
    }
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ status: 'error', step: 'cancelled' });
  });
  const progress = jest.fn();
  let cancelRequest: Promise<void> | undefined;
  try {
    await expect(transcribeClipOnBackend({
      uri: 'blob:clip', fileName: 'clip.wav', instrument: 'phin', consentAudio: true,
    }, progress, undefined, (cancel) => { cancelRequest = cancel(); })).rejects.toMatchObject({ name: 'AbortError' });
    await cancelRequest;
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ position: 2, eta_s: 10 }));
    expect(fetch).toHaveBeenCalledWith('https://api.example.com/api/queue/jobs/q_42', expect.objectContaining({
      method: 'DELETE',
      headers: { 'X-Melodify-Session': 'queue-session' },
    }));
  } finally {
    fetch.mockRestore();
    setToken(null);
  }
});

test('creates and manages share links with the requested expiry', async () => {
  setApiBase('https://api.example.com');
  setWebSession('share-session');
  const previous = getV13State();
  const project = { ...createStarterProject(), sourceAudioUri: 'file:///private.wav' };
  setV13Projects([project]);
  const link = { id: 's1', token: 'a'.repeat(43), expires_at: null };
  const score = { title: project.title, compositionItems: project.compositionItems };
  const fetch = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ owner: 'alice' }))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ id: 'server-id', snapshot: project, revision: 'a'.repeat(32) }))
    .mockResolvedValueOnce(Response.json(link))
    .mockResolvedValueOnce(Response.json([link]))
    .mockResolvedValueOnce(Response.json({ version: 'v13', snapshot: score }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  try {
    await expect(createV13Share(project.id, null)).resolves.toEqual(link);
    expect(fetch).toHaveBeenNthCalledWith(3, `https://api.example.com/api/projects/v13/${project.id}`,
      expect.objectContaining({ method: 'PUT' }));
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).not.toHaveProperty('sourceAudioUri');
    expect(fetch).toHaveBeenNthCalledWith(4, 'https://api.example.com/api/projects/server-id/shares',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ expires_in_seconds: null }) }));
    await expect(listV13Shares(project.id)).resolves.toEqual([link]);
    await expect(getV13SharedScore(link.token)).resolves.toEqual(score);
    expect(fetch).toHaveBeenLastCalledWith(`https://api.example.com/api/share/${link.token}`,
      expect.objectContaining({ credentials: 'omit' }));
    await revokeV13Share('s1');
    expect(fetch).toHaveBeenLastCalledWith('https://api.example.com/api/shares/s1', expect.objectContaining({ method: 'DELETE' }));
    await expect(createV13Share(project.id)).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledTimes(8);
  } finally {
    fetch.mockRestore();
    setToken(null);
    setV13Projects(previous.projects, previous.activeProjectId);
  }
});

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
    // A real Google session, also on localhost (no dev-login mock account).
    setWebSession('sess_local');

    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ ok: true, dev_login: false, auth_configured: true }), { status: 200 });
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
      expect((postCall?.init?.headers as Record<string, string>)['X-Melodify-Session']).toBe('sess_local');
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
      setToken(null);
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
      sampleRate: 2,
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
      // A range keeps only the part of the file a clip plays: the last second is [0.3, 0].
      const part = await engine.decodePeaks('http://localhost:8000/api/jobs/42/separated-audio', 2, { start: 1, end: 2 });
      expect(part.peaks).toEqual([1, 0.05]);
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
  test('never signs in as the dev-login mock account on localhost, even when the worker allows it', async () => {
    const origFetch = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    setApiBase('http://localhost:8000');
    setToken(null);
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ ok: true, dev_login: true }), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      await expect(
        transcribeClipOnBackend({
          uri: 'blob:http://localhost/clip',
          fileName: 'riff.wav',
          instrument: 'phin',
          consentAudio: true,
        }),
      ).rejects.toThrow('Google');
      // No upload, no /api/auth/me probe and never `Bearer dev-login`.
      expect(calls.some((c) => c.url.endsWith('/api/queue/jobs'))).toBe(false);
      expect(calls.some((c) => c.url.endsWith('/api/auth/me'))).toBe(false);
      calls.forEach((c) => {
        const headers = (c.init?.headers ?? {}) as Record<string, string>;
        expect(headers.Authorization).toBeUndefined();
      });
      expect(getV13AuthHeaders()).toEqual({});
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('describeSignInReadiness explains a missing client ID, worker config and localhost origin', () => {
    setApiBase('http://localhost:8000');
    const missing = describeSignInReadiness({ ok: true, auth_configured: false, dev_login: true }, { clientId: '', base: 'http://localhost:8000' });
    expect(missing.ok).toBe(false);
    expect(missing.problems.join('\n')).toContain('EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID');
    expect(missing.problems.join('\n')).toContain('MELODIFY_GOOGLE_CLIENT_ID');
    expect(missing.problems.join('\n')).toContain('MELODIFY_DEV_LOGIN_EMAIL');
    expect(missing.problems.join('\n')).toContain('http://localhost:8081');

    const ready = describeSignInReadiness({ ok: true, auth_configured: true }, { clientId: 'abc.apps.googleusercontent.com', base: 'http://localhost:8000' });
    expect(ready.ok).toBe(true);
  });
});

test('transcribeClipOnBackend backs off and gives up on a job that never finishes', async () => {
  const origFetch = globalThis.fetch;
  let now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  const sleep = jest.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms = 0) => {
    now += ms;
    fn();
    return 0;
  }) as unknown as typeof setTimeout);
  setApiBase('https://api.example.com');
  setWebSession('sess_slow');
  const polls: number[] = [];
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/health')) return Response.json({ ok: true, dev_login: false });
    if (url.endsWith('/api/auth/me')) return Response.json({ email: 'u@example.com', session_id: 'sess_slow' });
    if (url.startsWith('blob:')) return new Response(new Blob(['RIFF'], { type: 'audio/wav' }));
    if (url.endsWith('/api/queue/jobs')) return Response.json({ queue_id: 'q_slow' });
    if (url.endsWith('/api/queue/jobs/q_slow')) {
      polls.push(now);
      return Response.json({ status: 'running', step: 'transcribe' });
    }
    return new Response('Not found', { status: 404 });
  }) as unknown as typeof fetch;
  try {
    const error = await transcribeClipOnBackend({
      uri: 'blob:http://localhost/clip', fileName: 'long.wav', instrument: 'phin', tuning: '',
      consentAudio: true, consentStoreAudio: false,
    }).catch((e: Error) => e);
    expect((error as Error).name).toBe('TimeoutError');
    expect(polls.length).toBeLessThan(400);
    expect(polls.at(-1)! - polls.at(-2)!).toBe(5000);
  } finally {
    globalThis.fetch = origFetch;
    clock.mockRestore();
    sleep.mockRestore();
    setToken(null);
  }
});

test('a dropped connection or a waking server mid-job is ridden out, not reported', async () => {
  jest.useFakeTimers();
  const origFetch = globalThis.fetch;
  const answers = [
    () => Promise.resolve({ ok: false, status: 503 }),
    () => Promise.reject(new TypeError('Failed to fetch')),
    () => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'done', step: 'done', result: { job_id: 7, sha: 's', result: { events: [], estimated_bpm: 100 } } }) }),
  ];
  try {
    setApiBase('https://api.example.org');
    globalThis.fetch = jest.fn(() => answers.shift()!()) as unknown as typeof fetch;
    const done = pollTranscription('q', false);
    await jest.advanceTimersByTimeAsync(10_000);
    expect((await done).jobId).toBe(7);
  } finally {
    globalThis.fetch = origFetch;
    setApiBase('');
    jest.useRealTimers();
  }
});
