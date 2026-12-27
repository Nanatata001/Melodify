import { Platform } from 'react-native';

import { setApiBase } from '@/lib/api';
import { listenForWebErrors, reportClientError } from '@/lib/v13/error-report';

test('reports boundary and web errors anonymously, with a five-report session limit', async () => {
  const platform = Platform.OS;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const handlers = new Map<string, (event: unknown) => void>();
  const session = new Map<string, string>();
  const removeEventListener = jest.fn((type: string) => { handlers.delete(type); });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
      removeEventListener,
      sessionStorage: { getItem: session.get.bind(session), setItem: session.set.bind(session) },
    },
  });
  const entry = { getAttribute: () => '/_expo/static/js/web/entry-473d7570b7fed2293712b47766330381.js' };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: () => entry } });
  Platform.OS = 'web';
  setApiBase('https://api.example.com');
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  try {
    const remove = listenForWebErrors('/s/[token]');
    const error = new Error('Boundary');
    await reportClientError(error, '/score');
    handlers.get('error')?.({ error });
    handlers.get('error')?.({ message: 'Script error' });
    handlers.get('unhandledrejection')?.({ reason: 'Rejected' });
    for (let index = 0; index < 6; index++) await reportClientError('More', '/studio');
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(fetch).toHaveBeenCalledWith('https://api.example.com/api/client-errors', expect.objectContaining({
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
    }));
    const payloads = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(payloads[0]).toMatchObject({ message: 'Boundary', route: '/score', platform: 'web' });
    expect(payloads[0].stack).toMatch(/^build 473d7570\nError: Boundary/);
    expect(payloads[1]).toMatchObject({ message: 'Script error', route: '/s/[token]' });
    expect(payloads[2]).toMatchObject({ message: 'Rejected', route: '/s/[token]' });
    expect([...session.values()]).toContain('5');
    remove?.();
    expect(handlers.size).toBe(0);
  } finally {
    fetch.mockRestore();
    setApiBase('');
    Platform.OS = platform;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
