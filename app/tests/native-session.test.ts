/// <reference types="jest" />
import { Platform } from 'react-native';

const mockGet = jest.fn();
const mockSet = jest.fn();
const mockDelete = jest.fn();
jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockGet(...args),
  setItemAsync: (...args: unknown[]) => mockSet(...args),
  deleteItemAsync: (...args: unknown[]) => mockDelete(...args),
}));

beforeEach(() => {
  jest.resetModules();
  process.env.EXPO_PUBLIC_MELODIFY_API_BASE = 'https://api.example.org';
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  mockGet.mockReset(); mockSet.mockReset(); mockDelete.mockReset();
  mockSet.mockResolvedValue(undefined); mockDelete.mockResolvedValue(undefined);
});

test('remembers only the opaque session and restores it only on its original server', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ email: 'a@example.org', token: 'mn_secret' }) });
  const api = require('../src/lib/api') as typeof import('../src/lib/api');
  await api.verifyNativeGoogleSession('google-id-token', true);
  expect(mockSet).toHaveBeenCalledWith('melodify.native.session', JSON.stringify({ server: 'https://api.example.org', token: 'mn_secret' }));
  expect(JSON.stringify(mockSet.mock.calls)).not.toContain('google-id-token');
  mockGet.mockResolvedValue(JSON.stringify({ server: 'https://other.example.org', token: 'mn_secret' }));
  expect(await api.restoreNativeGoogleSession()).toBeNull();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});

test('does not persist session when remember is off and removes an expired session', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ email: 'a@example.org', token: 'mn_secret' }) })
    .mockResolvedValueOnce({ ok: false, status: 401 });
  const api = require('../src/lib/api') as typeof import('../src/lib/api');
  await api.verifyNativeGoogleSession('google-id-token', false);
  expect(mockSet).not.toHaveBeenCalled();
  mockGet.mockResolvedValue(JSON.stringify({ server: 'https://api.example.org', token: 'mn_secret' }));
  expect(await api.restoreNativeGoogleSession()).toBeNull();
  expect(mockDelete).toHaveBeenCalledTimes(2);
});
