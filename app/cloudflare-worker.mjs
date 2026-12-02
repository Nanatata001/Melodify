const API_ORIGIN = 'https://melodify-api-x8z0.onrender.com';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }
    const target = new URL(url.pathname + url.search, API_ORIGIN);
    return fetch(new Request(target, request), { redirect: 'manual' });
  },

  async scheduled(_controller, _env, ctx) {
    const ping = fetch(`${API_ORIGIN}/api/health`, {
      method: 'GET',
      headers: { 'user-agent': 'melodify-keepalive/1.0' },
    }).catch(() => undefined);
    if (ctx?.waitUntil) ctx.waitUntil(ping);
    else await ping;
  },
};
