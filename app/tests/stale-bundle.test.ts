import { claimAutoReload, isStaleBundleError } from '@/lib/v13/stale-bundle';

test('detects stale-bundle errors and allows one auto-reload per 30 s', () => {
  for (const message of ['Requiring unknown module "765".', 'Loading chunk 3 failed.', 'Failed to fetch dynamically imported module: /a.js']) {
    expect(isStaleBundleError(new Error(message))).toBe(true);
  }
  expect(isStaleBundleError(Object.assign(new Error('x'), { name: 'AsyncRequireError' }))).toBe(true);
  expect(isStaleBundleError(new Error('Network request failed'))).toBe(false);

  const session = new Map<string, string>();
  const storage = { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => { session.set(k, v); } };
  const start = 1_000_000;
  expect(claimAutoReload(storage, start)).toBe(true);
  expect(claimAutoReload(storage, start + 30_000)).toBe(false);
  expect(claimAutoReload(storage, start + 30_001)).toBe(true);
});
