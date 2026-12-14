// scent.sunn — Worker: serves static assets from /public, plus /api/state for cross-device sync.
// Sync needs a KV binding named SCENT (see wrangler.jsonc) and a secret named SYNC_KEY.
const J = (o, s = 200) => new Response(JSON.stringify(o), {
  status: s,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function state(request, env) {
  if (!env.SCENT || !env.SYNC_KEY) return J({ error: 'not_configured' }, 503);
  if (!same(request.headers.get('x-sync-key') || '', env.SYNC_KEY)) return J({ error: 'bad_key' }, 401);
  const cur = await env.SCENT.get('state', 'json');
  if (request.method === 'GET') return J(cur || { updated: 0, data: null });
  if (request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return J({ error: 'bad_json' }, 400); }
    if (!body || typeof body.updated !== 'number' || !body.data) return J({ error: 'bad_body' }, 400);
    if (cur && cur.updated > body.updated) return J(cur, 409);
    await env.SCENT.put('state', JSON.stringify({ updated: body.updated, data: body.data }));
    return J({ updated: body.updated });
  }
  return J({ error: 'method' }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/state') return state(request, env);
    return env.ASSETS.fetch(request);
  }
};
