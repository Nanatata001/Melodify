// Experimental adapter, not enabled in the deployed Worker. The upstream URL
// and expected browser origin are fixed by trusted deployment configuration.
const DIGEST = /^[a-f0-9]{64}$/;
const SESSION = /^[a-zA-Z0-9._-]{20,8192}$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
export class StorageAuthUnavailable extends Error {}

// Local development only: plain http on a loopback host, given verbatim.
function localHttpOrigin(url, raw) {
  return url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname) && url.origin === raw;
}

function cookieSession(header) {
  const values = header.split(';').map(part => part.trim()).filter(part => part.startsWith('melodify_session='));
  if (values.length !== 1) return null;
  const value = values[0].slice('melodify_session='.length);
  return SESSION.test(value) && !value.startsWith('mn_') ? value : null;
}

/** Return null for invalid sessions; upstream failures throw a 503-class error. */
export function createStorageAuthenticator({ upstream, browserOrigin, allowLocalhost = false, edgeHeaders = {}, fetchImpl = fetch }) {
  const api = new URL(upstream);
  if ((api.protocol !== 'https:' && !(allowLocalhost && localHttpOrigin(api, upstream))) || api.pathname !== '/' || api.search || api.hash || api.username || api.password) throw new TypeError('Invalid upstream');
  const browser = new URL(browserOrigin);
  if ((browser.protocol !== 'https:' && !(allowLocalhost && localHttpOrigin(browser, browserOrigin))) || browser.origin !== browserOrigin) throw new TypeError('Invalid browser origin');
  const identityUrl = new URL('/api/auth/storage-identity', api);
  return async request => {
    const authorization = request.headers.get('authorization');
    const headers = new Headers({ Accept: 'application/json', ...edgeHeaders });
    let kind;
    if (authorization !== null) {
      if (!/^Bearer mn_[A-Za-z0-9._-]{20,8192}$/i.test(authorization)) return null;
      headers.set('Authorization', authorization);
      kind = 'native';
    } else {
      const cookie = cookieSession(request.headers.get('cookie') || '');
      const digest = request.headers.get('x-melodify-session') || '';
      if (!cookie || !DIGEST.test(digest)) return null;
      if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') !== browserOrigin) return null;
      headers.set('Cookie', `melodify_session=${cookie}`);
      headers.set('X-Melodify-Session', digest);
      kind = 'cookie';
    }
    try {
      const response = await fetchImpl(identityUrl, { method: 'GET', headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new StorageAuthUnavailable('authentication unavailable');
      const identity = await response.json();
      if (!identity || identity.kind !== kind || typeof identity.owner !== 'string' || identity.owner.length < 1 || identity.owner.length > 256) throw new StorageAuthUnavailable('invalid authentication response');
      return { owner: identity.owner, mutationAllowed: true };
    } catch { throw new StorageAuthUnavailable('authentication unavailable'); }
  };
}
