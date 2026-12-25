import { act, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { useScorePlayback as UseScorePlayback } from '@/components/v13/score/score-playback-bar';
import type { ScoreEntry } from '@/components/v13/score/score-model';
import { V13AudioEngine, v13AudioEngine } from '@/lib/v13/audio-engine';
import { createV13Project, patchV13Transport, resetV13Store } from '@/state/v13-store';

Platform.OS = 'web'; // read when the module loads
const { useScorePlayback } = jest.requireActual('@/components/v13/score/score-playback-bar') as { useScorePlayback: typeof UseScorePlayback };

const project = createV13Project({ title: 'Test' });
// One note every 0.5 s for 4 s; the pitch names the note.
const entries = Array.from({ length: 8 }, (_, i) => ({
  item: { id: `n${i}`, type: 'note', midi: 60 + i, dur: 1 }, startMs: i * 500, endMs: i * 500 + 480,
})) as unknown as ScoreEntry[];

/** Every note still booked or already sounding: which one, and when on the clock (s). */
let heard: { midi: number; at: number }[];
const audition = (pitches: number[], _duration: number, delaySec = 0) => {
  heard.push({ midi: pitches[0], at: Date.now() / 1000 + delaySec });
};
const run = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const noop = () => {};

beforeEach(async () => {
  jest.useFakeTimers({ now: 0 });
  heard = [];
  jest.spyOn(v13AudioEngine, 'cancelBookedNotes').mockImplementation(() => {
    heard = heard.filter(({ at }) => at <= Date.now() / 1000);
  });
  await act(async () => resetV13Store());
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

async function play(patch: Parameters<typeof patchV13Transport>[0] = {}) {
  const view = await renderHook(() => useScorePlayback(project, entries, audition, noop));
  await act(async () => patchV13Transport({ playing: true, audioSource: 'synth', currentTimeSec: 0, speed: 1, loopOn: false, ...patch }));
  return view;
}
const expectHeard = (want: [number, number][]) => {
  expect(heard.map(({ midi }) => midi)).toEqual(want.map(([midi]) => midi));
  want.forEach(([, at], i) => expect(heard[i].at).toBeCloseTo(at, 2));
};

test('notes land exactly on time, once each, although the loop ticks every 35 ms', async () => {
  await play();
  await run(1700);
  expectHeard([[60, 0], [61, 0.5], [62, 1], [63, 1.5]]);
});

test('a loop never sounds the note at its end point and starts again at A', async () => {
  await play({ loopOn: true, loopA: 0.5, loopB: 1.5 });
  await run(1200);
  expect(heard.map(({ midi }) => midi)).toEqual([61, 62, 61]);
});

test('seek, speed change and pause drop what was booked', async () => {
  await play();
  await run(420); // the 0.5 s note is booked, not yet heard
  expect(heard.at(-1)?.midi).toBe(61);
  await act(async () => patchV13Transport({ currentTimeSec: 2.9 }));
  await run(35);
  expect(heard.map(({ midi }) => midi)).toEqual([60, 66]);
  await act(async () => patchV13Transport({ speed: 0.5 }));
  await run(400);
  expect(heard.map(({ midi }) => midi)).toEqual([60, 66]);
  await act(async () => patchV13Transport({ currentTimeSec: 3.45 }));
  await run(35);
  expect(heard.at(-1)?.midi).toBe(67);
  await act(async () => patchV13Transport({ playing: false }));
  expect(heard.map(({ midi }) => midi)).toEqual([60, 66]);
});

test('decoded files are shared while loading, retried after a failure, and the oldest leave first', async () => {
  const engine = new V13AudioEngine() as unknown as {
    fetchAndDecodeWebBuffer(uri: string, ctx: unknown): Promise<unknown>;
    decodeWebBuffer(uri: string): Promise<unknown>;
    cachedBuffers: Map<string, unknown>;
    activePlaybackOpts: { uri: string } | null;
  };
  const decode = jest.spyOn(engine, 'decodeWebBuffer').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ length: 10 * 1024 * 1024, numberOfChannels: 2 }); // 80 MB
  const load = (uri: string) => engine.fetchAndDecodeWebBuffer(uri, {});
  await expect(load('a')).rejects.toThrow('offline');
  await Promise.all([load('a'), load('a')]);
  expect(decode).toHaveBeenCalledTimes(2);
  engine.activePlaybackOpts = { uri: 'a' };
  await load('b');
  await load('c'); // 240 MB: 'a' is playing, so 'b' goes
  expect([...engine.cachedBuffers.keys()]).toEqual(['a', 'c']);
});
