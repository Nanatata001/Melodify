import { createAudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import { V13AudioEngine } from '@/lib/v13/audio-engine';
import { buildDemucsStemLayer } from '@/lib/v13/backend-bridge';

jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn() }));

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('native Studio seeks to the trim at time zero and ends on the clip timeline', async () => {
  jest.useFakeTimers();
  jest.replaceProperty(Platform, 'OS', 'ios');
  const player = {
    setPlaybackRate: jest.fn(), seekTo: jest.fn(), play: jest.fn(), pause: jest.fn(), remove: jest.fn(), addListener: jest.fn(),
    duration: 30, currentTime: 7,
  };
  jest.mocked(createAudioPlayer).mockReturnValue(player as unknown as ReturnType<typeof createAudioPlayer>);
  const layer = buildDemucsStemLayer('Section', 'file:///original.m4a', 4);
  layer.clips[0].trimStart = 7;
  const engine = new V13AudioEngine();
  const onEnded = jest.fn();
  try {
    await engine.playLayers({ layers: [layer], onEnded });
    expect(player.seekTo).toHaveBeenCalledWith(7, 0, 0);
    expect(player.play).toHaveBeenCalledTimes(1);
    player.currentTime = 9;
    jest.advanceTimersByTime(33);
    expect(engine.getCurrentTime()).toBe(2);
    await engine.seek(1);
    expect(player.seekTo).toHaveBeenLastCalledWith(8, 0, 0);
    player.currentTime = 11;
    jest.advanceTimersByTime(33);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledTimes(1);
  } finally {
    engine.stop();
  }
});

test('first web gesture resumes the context before ranged playback', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  const doc = new EventTarget();
  const source = { start: jest.fn(), stop: jest.fn(), connect: jest.fn(), disconnect: jest.fn(), playbackRate: { value: 1 } };
  const ctx = {
    state: 'suspended', currentTime: 0,
    resume: jest.fn(async () => { ctx.state = 'running'; }),
    decodeAudioData: jest.fn(async () => ({ duration: 30 })),
    createBufferSource: () => source,
    createGain: () => ({ gain: { value: 1 }, connect: jest.fn(), disconnect: jest.fn() }),
  };
  const AudioContext = jest.fn(() => ctx);
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new ArrayBuffer(8)));
  const globals = { document: doc, window: { AudioContext } };
  const descriptors = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const engine = new V13AudioEngine();
  try {
    doc.dispatchEvent(new Event('touchend'));
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    doc.dispatchEvent(new Event('click'));
    await engine.play({ uri: 'blob:section', trimStart: 7, duration: 4, startSec: 1 });
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(source.start).toHaveBeenCalledWith(0, 8, 3);
    expect(engine.getCurrentTime()).toBe(1);
  } finally {
    engine.stop();
    for (const key of Object.keys(globals)) {
      if (descriptors[key]) Object.defineProperty(globalThis, key, descriptors[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
