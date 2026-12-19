import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { getApiBase } from '@/lib/api';

const COUNT_KEY = 'melodify.client-error-count';
let reports = 0;
const reportedErrors = new WeakSet<Error>();

export async function reportClientError(error: unknown, route: string): Promise<void> {
  try {
    const base = getApiBase();
    if (!base || reports >= 5) return;
    if (error instanceof Error && reportedErrors.has(error)) return;
    let session: Storage | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        session = window.sessionStorage;
        reports = Math.max(reports, Number(session?.getItem(COUNT_KEY)) || 0);
      } catch {
        // Storage can be unavailable in private browsing.
      }
    }
    if (reports >= 5) return;
    reports++;
    try { session?.setItem(COUNT_KEY, String(reports)); } catch {}
    if (error instanceof Error) reportedErrors.add(error);
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    const stack = error instanceof Error ? error.stack?.slice(0, 700) : undefined;
    await fetch(`${base}/api/client-errors`, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: message.slice(0, 512) || 'Uncaught client error',
        stack,
        route: route.slice(0, 100),
        appVersion: Constants.expoConfig?.version ?? 'unknown',
        platform: Platform.OS,
      }),
    });
  } catch {
    // Reporting must never cause an uncaught error.
  }
}

export function listenForWebErrors(route: string) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  const onError = (event: ErrorEvent) => { void reportClientError(event.error ?? event.message, route); };
  const onRejection = (event: PromiseRejectionEvent) => { void reportClientError(event.reason, route); };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
