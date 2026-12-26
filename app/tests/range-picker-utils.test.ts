/// <reference types="jest" />
import { formatPreciseTime, nudgeEdge, parseTimeInput } from '../src/components/source/range-picker';

jest.mock('expo', () => ({ useEvent: jest.fn(() => ({ status: 'idle' })), useEventListener: jest.fn(), requireNativeModule: jest.fn(() => ({})) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn(), setAudioModeAsync: jest.fn() }));
jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(() => ({ status: 'idle', playing: false })) }));
jest.mock('@/components/source/video-preview', () => ({ VideoPreview: () => null }));

describe('parseTimeInput', () => {
  test('parses mm:ss and plain seconds', () => {
    expect(parseTimeInput('00:00')).toBe(0);
    expect(parseTimeInput('01:05')).toBe(65);
    expect(parseTimeInput('1:30')).toBe(90);
    expect(parseTimeInput(' 10:00 ')).toBe(600);
    expect(parseTimeInput('45')).toBe(45);
    expect(parseTimeInput('12.5')).toBe(12.5);
  });

  test('returns null for invalid inputs', () => {
    expect(parseTimeInput('')).toBeNull();
    expect(parseTimeInput('   ')).toBeNull();
    expect(parseTimeInput('abc')).toBeNull();
    expect(parseTimeInput('-5')).toBeNull();
    expect(parseTimeInput('1:60')).toBeNull();
    expect(parseTimeInput('1:02:03')).toBeNull();
    expect(parseTimeInput('1:ab')).toBeNull();
  });
});

describe('formatPreciseTime', () => {
  test('formats seconds as zero-padded mm:ss', () => {
    expect(formatPreciseTime(0)).toBe('00:00');
    expect(formatPreciseTime(5)).toBe('00:05');
    expect(formatPreciseTime(65)).toBe('01:05');
    expect(formatPreciseTime(600)).toBe('10:00');
  });

  test('handles negative and non-finite values safely', () => {
    expect(formatPreciseTime(-10)).toBe('00:00');
    expect(formatPreciseTime(Number.NaN)).toBe('00:00');
  });
});

describe('nudgeEdge', () => {
  test('nudges start and end within duration', () => {
    expect(nudgeEdge(10, 30, 'start', -1, 60)).toEqual({ start: 9, end: 30 });
    expect(nudgeEdge(10, 30, 'start', 1, 60)).toEqual({ start: 11, end: 30 });
    expect(nudgeEdge(10, 30, 'end', -1, 60)).toEqual({ start: 10, end: 29 });
    expect(nudgeEdge(10, 30, 'end', 1, 60)).toEqual({ start: 10, end: 31 });
  });

  test('clamps at 0, duration, minLen, and MAX_SEL', () => {
    expect(nudgeEdge(0, 20, 'start', -5, 60)).toEqual({ start: 0, end: 20 });
    expect(nudgeEdge(10, 60, 'end', 5, 60)).toEqual({ start: 10, end: 60 });
    expect(nudgeEdge(10, 12, 'start', 1, 60, 2)).toEqual({ start: 10, end: 12 });
    expect(nudgeEdge(10, 12, 'end', -1, 60, 2)).toEqual({ start: 10, end: 12 });
    expect(nudgeEdge(0, 600, 'end', 10, 900)).toEqual({ start: 0, end: 600 });
    expect(nudgeEdge(0, 120, 'end', 10, 900, 2, 120)).toEqual({ start: 0, end: 120 });
  });
});
