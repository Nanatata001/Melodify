jest.mock('expo-secure-store', () => ({ deleteItemAsync: jest.fn() }));

beforeEach(() => {
  jest.resetModules();
  process.env.EXPO_PUBLIC_MELODIFY_API_BASE = 'https://api.example.org';
  globalThis.fetch = jest.fn().mockResolvedValue({ status: 200, ok: true });
});

test('cookie requests use the session digest and never use a submitted owner', async () => {
  const api = require('../src/lib/api') as typeof import('../src/lib/api');
  api.setWebSession('session-digest');
  await api.cloudStorageRequest('/api/private-projects/p1', { method: 'PUT', body: '{}' });
  const [url, init] = (globalThis.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe('https://api.example.org/api/private-projects/p1');
  expect(init.headers.get('X-Melodify-Session')).toBe('session-digest');
  expect(init.credentials).toBe('include');
  expect(init.redirect).toBe('error');
});

test('native storage uses bearer; dev and invalid paths are rejected', async () => {
  const api = require('../src/lib/api') as typeof import('../src/lib/api');
  api.setToken('dev-login');
  expect(() => api.cloudStorageRequest('/api/private-projects')).toThrow();
  api.setToken('mn_session');
  await api.cloudStorageRequest('/api/auth/storage-identity');
  const init = (globalThis.fetch as jest.Mock).mock.calls[0][1];
  expect(init.headers.get('Authorization')).toBe('Bearer mn_session');
  expect(init.credentials).toBe('omit');
  expect(() => api.cloudStorageRequest('/api/private-projects/../other')).toThrow();
});

test('401 invalidates session generation and cannot retain a cloud request context', async () => {
  const api = require('../src/lib/api') as typeof import('../src/lib/api');
  api.setWebSession('session-digest');
  const before = api.getSessionGeneration();
  (globalThis.fetch as jest.Mock).mockResolvedValueOnce({ status: 401, ok: false });
  await expect(api.cloudStorageRequest('/api/private-projects')).rejects.toThrow();
  expect(api.getSessionGeneration()).toBeGreaterThan(before);
  expect(api.hasToken()).toBe(false);
});

test('503 leaves the current session and account intact', async () => {
  const api = require('../src/lib/api') as typeof import('../src/lib/api');
  api.setWebSession('session-digest');
  const before = api.getSessionGeneration();
  (globalThis.fetch as jest.Mock).mockResolvedValueOnce({ status: 503, ok: false });
  const response = await api.cloudStorageRequest('/api/private-projects');
  expect(response.status).toBe(503);
  expect(api.getSessionGeneration()).toBe(before);
  expect(api.hasToken()).toBe(true);
});
