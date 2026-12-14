// Cloudflare Pages Function: GET/PUT /api/state
// Needs a KV binding named SCENT and a secret named SYNC_KEY (Pages → Settings).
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

export async function onRequest({ request, env }) {
  if (!env.SCENT || !env.SYNC_KEY) return J({ error: 'not_configured' }, 503);
  const key = request.headers.get('x-sync-key') || '';
  if (!same(key, env.SYNC_KEY)) return J({ error: 'bad_key' }, 401);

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
