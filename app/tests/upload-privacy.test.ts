/// <reference types="jest" />
import { Platform } from 'react-native';
import { transcribeSection } from '../src/lib/transcribe';

const mockSubmit = jest.fn();
jest.mock('@/components/source/source-utils', () => ({ fmtEta: () => '', estimateSec: () => 1 }));
jest.mock('@/lib/api', () => ({
  isDemoMode: () => false,
  hasToken: () => true,
  getApiBase: () => 'http://localhost',
  transcribe: (...args: unknown[]) => mockSubmit(...args),
}));
jest.mock('@/state/store', () => ({
  getState: () => ({
    sections: { s: { id: 's', projectId: 'p', name: 'intro', audioUri: 'blob:test', a: 4, b: 10 } },
    projects: { p: { instrument: 'phin' } },
    draft: { separation: 'off', lai: 'yai', tuning: 'yai' },
  }),
  updateSection: jest.fn(),
}));

test('web cannot upload a whole recording when audio range cannot be cut', async () => {
  const original = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
  try {
    expect(typeof AudioContext).toBe('undefined');
    await expect(transcribeSection('s', () => {})).rejects.toThrow('ตัดช่วงเสียงที่เลือกไม่ได้');
    expect(mockSubmit).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(Platform, 'OS', { value: original, configurable: true });
  }
});
