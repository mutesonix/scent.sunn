// scent.sunn Worker: serves /public plus a small JSON API.
// Storage: KV binding SCENT. Secret SYNC_KEY is used once, to authorise creating the first admin.
//
// KV keys
//   user:<u>   {u, name, role:'admin'|'user', salt, hash, created}
//   sess:<t>   {u}            (expires after 30 days)
//   state:<u>  {updated, data} (each user's own formulas, bottles, stock…)
//   fail:<u>   failed login count (expires after 15 min)
//   state      legacy single-user state, copied to the first admin on setup

const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), {
  status: s,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...h }
});
const SESSION_TTL = 60 * 60 * 24 * 30;
const ITER = 100000;
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const okName = u => typeof u === 'string' && /^[a-z0-9._-]{3,32}$/.test(u);
const okPass = p => typeof p === 'string' && p.length >= 8 && p.length <= 128;

function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function hashPass(p, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(p), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return { salt: b64(salt), hash: b64(bits) };
}

const getUser = (env, u) => env.SCENT.get('user:' + u, 'json');
const pub = x => ({ u: x.u, name: x.name || x.u, role: x.role, created: x.created });

async function listUsers(env) {
  const out = [];
  let cursor;
  do {
    const r = await env.SCENT.list({ prefix: 'user:', cursor });
    for (const k of r.keys) { const x = await env.SCENT.get(k.name, 'json'); if (x) out.push(pub(x)); }
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out.sort((a, b) => a.u.localeCompare(b.u));
}

function cookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
const setSid = t => `sid=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL}`;
const clearSid = 'sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';

async function session(req, env) {
  const t = cookie(req, 'sid');
  if (!t) return null;
  const s = await env.SCENT.get('sess:' + t, 'json');
  if (!s) return null;
  const user = await getUser(env, s.u);
  return user ? { t, user } : null;
}

async function newSession(env, u) {
  const t = b64(crypto.getRandomValues(new Uint8Array(24))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
  await env.SCENT.put('sess:' + t, JSON.stringify({ u }), { expirationTtl: SESSION_TTL });
  return t;
}

async function body(req) { try { return await req.json(); } catch { return null; } }

async function api(req, env, path) {
  if (!env.SCENT) return J({ error: 'not_configured' }, 503);
  const m = req.method;

  if (path === '/api/me' && m === 'GET') {
    const s = await session(req, env);
    if (s) return J(pub(s.user));
    const any = await env.SCENT.list({ prefix: 'user:', limit: 1 });
    return J({ error: 'auth', setup: any.keys.length === 0 }, 401);
  }

  if (path === '/api/setup' && m === 'POST') {
    const any = await env.SCENT.list({ prefix: 'user:', limit: 1 });
    if (any.keys.length) return J({ error: 'already_set_up' }, 409);
    if (!env.SYNC_KEY) return J({ error: 'not_configured' }, 503);
    const b = await body(req);
    if (!b || !same(String(b.key || ''), env.SYNC_KEY)) return J({ error: 'bad_key' }, 401);
    const u = String(b.u || '').toLowerCase();
    if (!okName(u)) return J({ error: 'bad_username' }, 400);
    if (!okPass(b.p)) return J({ error: 'weak_password' }, 400);
    const h = await hashPass(b.p);
    const user = { u, name: b.name || u, role: 'admin', ...h, created: Date.now() };
    await env.SCENT.put('user:' + u, JSON.stringify(user));
    const legacy = await env.SCENT.get('state');
    if (legacy) await env.SCENT.put('state:' + u, legacy);
    const t = await newSession(env, u);
    return J(pub(user), 200, { 'set-cookie': setSid(t) });
  }

  if (path === '/api/login' && m === 'POST') {
    const b = await body(req);
    const u = String((b && b.u) || '').toLowerCase();
    if (!okName(u) || typeof b.p !== 'string') return J({ error: 'bad_login' }, 401);
    const fails = +(await env.SCENT.get('fail:' + u)) || 0;
    if (fails >= 10) return J({ error: 'locked' }, 429);
    const user = await getUser(env, u);
    const h = user ? await hashPass(b.p, user.salt) : await hashPass(b.p);
    if (!user || !same(h.hash, user.hash)) {
      await env.SCENT.put('fail:' + u, String(fails + 1), { expirationTtl: 900 });
      return J({ error: 'bad_login' }, 401);
    }
    await env.SCENT.delete('fail:' + u);
    const t = await newSession(env, u);
    return J(pub(user), 200, { 'set-cookie': setSid(t) });
  }

  if (path === '/api/logout' && m === 'POST') {
    const t = cookie(req, 'sid');
    if (t) await env.SCENT.delete('sess:' + t);
    return J({ ok: true }, 200, { 'set-cookie': clearSid });
  }

  // everything below needs a session
  const s = await session(req, env);
  if (!s) return J({ error: 'auth' }, 401);
  const me = s.user;

  if (path === '/api/password' && m === 'POST') {
    const b = await body(req);
    if (!b || !okPass(b.p)) return J({ error: 'weak_password' }, 400);
    const cur = await hashPass(String(b.old || ''), me.salt);
    if (!same(cur.hash, me.hash)) return J({ error: 'bad_login' }, 401);
    await env.SCENT.put('user:' + me.u, JSON.stringify({ ...me, ...(await hashPass(b.p)) }));
    return J({ ok: true });
  }

  if (path === '/api/state') {
    const key = 'state:' + me.u;
    const cur = await env.SCENT.get(key, 'json');
    if (m === 'GET') return J(cur || { updated: 0, data: null });
    if (m === 'PUT') {
      const b = await body(req);
      if (!b || typeof b.updated !== 'number' || !b.data) return J({ error: 'bad_body' }, 400);
      if (cur && cur.updated > b.updated) return J(cur, 409);
      await env.SCENT.put(key, JSON.stringify({ updated: b.updated, data: b.data }));
      return J({ updated: b.updated });
    }
  }

  if (path.startsWith('/api/users')) {
    if (me.role !== 'admin') return J({ error: 'forbidden' }, 403);
    const target = decodeURIComponent(path.slice('/api/users/'.length) || '').toLowerCase();
    if (path === '/api/users' && m === 'GET') return J(await listUsers(env));
    if (path === '/api/users' && m === 'POST') {
      const b = await body(req);
      const u = String((b && b.u) || '').toLowerCase();
      if (!okName(u)) return J({ error: 'bad_username' }, 400);
      if (!okPass(b.p)) return J({ error: 'weak_password' }, 400);
      if (await getUser(env, u)) return J({ error: 'exists' }, 409);
      const user = { u, name: b.name || u, role: b.role === 'admin' ? 'admin' : 'user', ...(await hashPass(b.p)), created: Date.now() };
      await env.SCENT.put('user:' + u, JSON.stringify(user));
      return J(pub(user));
    }
    if (target && (m === 'PUT' || m === 'DELETE')) {
      const x = await getUser(env, target);
      if (!x) return J({ error: 'not_found' }, 404);
      const admins = (await listUsers(env)).filter(y => y.role === 'admin');
      const lastAdmin = x.role === 'admin' && admins.length <= 1;
      if (m === 'DELETE') {
        if (target === me.u) return J({ error: 'self' }, 400);
        if (lastAdmin) return J({ error: 'last_admin' }, 400);
        await env.SCENT.delete('user:' + target);
        await env.SCENT.delete('state:' + target);
        return J({ ok: true });
      }
      const b = await body(req) || {};
      const nx = { ...x };
      if (typeof b.name === 'string' && b.name.trim()) nx.name = b.name.trim().slice(0, 60);
      if (b.role === 'admin' || b.role === 'user') {
        if (lastAdmin && b.role !== 'admin') return J({ error: 'last_admin' }, 400);
        nx.role = b.role;
      }
      if (b.p) { if (!okPass(b.p)) return J({ error: 'weak_password' }, 400); Object.assign(nx, await hashPass(b.p)); }
      await env.SCENT.put('user:' + target, JSON.stringify(nx));
      return J(pub(nx));
    }
  }

  return J({ error: 'not_found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(request, env, url.pathname); }
      catch (e) { return J({ error: 'server', detail: String(e && e.message || e) }, 500); }
    }
    return env.ASSETS.fetch(request);
  }
};
