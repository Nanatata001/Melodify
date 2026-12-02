/// <reference types="jest" />
import { isVideoFile } from '../src/components/source/source-utils';

// source-utils also reads clip lengths with expo-audio, a native module Jest cannot load.
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn() }));

test('the picker MIME type decides when it is given', () => {
  expect(isVideoFile('clip.mp4', 'video/mp4')).toBe(true);
  expect(isVideoFile('song.mp4', 'audio/mp4')).toBe(false); // audio-only MP4 (M4A renamed)
  expect(isVideoFile('take.webm', 'VIDEO/WEBM')).toBe(true);
});

test('without a MIME type, the extension decides', () => {
  for (const name of ['a.mp4', 'b.MOV', 'c.m4v', 'd.webm', 'e.mkv', 'f.3gp']) expect(isVideoFile(name)).toBe(true);
  for (const name of ['a.mp3', 'b.m4a', 'c.wav', 'mp4-notes.txt', 'noext']) expect(isVideoFile(name, null)).toBe(false);
});
