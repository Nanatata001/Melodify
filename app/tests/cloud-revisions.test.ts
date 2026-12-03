import { Platform } from 'react-native';

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { document: 'documents' },
  File: class {
    path: string;
    constructor(root: string, path: string) { this.path = `${root}/${path}`; }
    get exists() { return mockFiles.has(this.path); }
    async text() { return mockFiles.get(this.path)!; }
    async write(value: string) { mockFiles.set(this.path, value); }
  },
}));

beforeEach(() => { jest.resetModules(); mockFiles.clear(); });

test('native revisions stay isolated by account and survive concurrent updates', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  const { cloudRevisions } = require('../src/lib/cloud-revisions') as typeof import('../src/lib/cloud-revisions');
  await Promise.all([cloudRevisions.set('server:owner-a', 'p1', 1), cloudRevisions.set('server:owner-b', 'p1', 3)]);
  expect(await cloudRevisions.get('server:owner-a', 'p1')).toBe(1);
  expect(await cloudRevisions.get('server:owner-b', 'p1')).toBe(3);
  expect(await cloudRevisions.get('server:owner-a', 'p2')).toBeNull();
});

test('corrupt native revision files fail closed without overwriting them', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  const { cloudRevisions } = require('../src/lib/cloud-revisions') as typeof import('../src/lib/cloud-revisions');
  const path = 'documents/melodify-cloud-revisions-v1.json';
  mockFiles.set(path, 'not json');
  await expect(cloudRevisions.get('server:owner-a', 'p1')).rejects.toThrow();
  await expect(cloudRevisions.set('server:owner-a', 'p1', 1)).rejects.toThrow();
  expect(mockFiles.get(path)).toBe('not json');
});

test('web rejects an invalid saved revision and never overwrites it', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  const { cloudRevisions } = require('../src/lib/cloud-revisions') as typeof import('../src/lib/cloud-revisions');
  await cloudRevisions.set('server:owner-a', 'p1', 1);
  expect(await cloudRevisions.get('server:owner-b', 'p1')).toBeNull();
  const savedKey = [...values.keys()][0];
  values.set(savedKey, '{"key":"wrong","revision":1}');
  await expect(cloudRevisions.set('server:owner-a', 'p1', 2)).rejects.toThrow();
  expect(values.get(savedKey)).toBe('{"key":"wrong","revision":1}');
});
