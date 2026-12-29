// SignField token service.
//
// One standard fetch handler: (Request) -> Promise<Response>. It runs unchanged in Node 20+
// (server/node.js) and on Cloudflare Workers (server/worker.js).
//
// It does two small things, because they need the secret key:
//   POST /api/session   trade the secret key for a one-use client secret
//   POST /api/feedback  pass a "this was read wrong" rating to Sign-Speak
//
// The camera never touches this server. Video goes from the browser to Sign-Speak over WebRTC.

const API = 'https://api.sign-speak.com/v1';
const AVATARS = ['v2-subject-1', 'v2-subject-2', 'v2-subject-3'];

/** The session is fixed here, so a page cannot ask for a dearer one. */
export function sessionConfig({ avatar, model, watch } = {}) {
  const slg = {
    model: 'slg.3.md',
    avatar: AVATARS.includes(avatar) ? avatar : 'v2-subject-2',
    background: 'transparent',
    quality: 'fast',
    bitrate: 1500000, // plenty for one person on a plain background, and it leaves room for the camera going up
    fps: 25,
    // The avatar must sign back exactly what will be written in the form, so it may not shorten it.
    discourse_management: false,
  };
  if (watch) return { modalities: ['slg'], slg };
  return {
    modalities: ['slr', 'slg'],
    slr: {
      model: model || 'iris.5.view',
      fps: 30,
      interim: { model: 'iris.5.glimpse', rate_hz: 3 },
      // The widget opens and closes each stretch of signing itself, and uses this as a second opinion.
      sign_activity_detection: { enabled: true, autotrigger: false },
    },
    slg,
  };
}

/** Counts in memory. On Workers this is per isolate, so bind a KV namespace as LIMITS as well. */
export function memoryStore() {
  const m = new Map();
  return {
    async get(k) {
      const v = m.get(k);
      if (!v || v.until < Date.now()) { m.delete(k); return null; }
      return v.value;
    },
    async put(k, value, ttlSeconds) {
      if (m.size > 5000) for (const [key, v] of m) if (v.until < Date.now()) m.delete(key);
      m.set(k, { value, until: Date.now() + ttlSeconds * 1000 });
    },
  };
}

export function kvStore(kv) {
  return {
    async get(k) { return kv.get(k, 'json'); },
    async put(k, value, ttlSeconds) { await kv.put(k, JSON.stringify(value), { expirationTtl: Math.max(60, ttlSeconds) }); },
  };
}

/**
 * env:
 *   SIGN_SPEAK_API_KEY  secret key, required
 *   ALLOWED_ORIGINS     comma list of sites that may ask for sessions, or "*" (default: same origin only)
 *   SESSIONS_PER_HOUR   per visitor, default 12
 *   SESSIONS_PER_DAY    per visitor, default 40
 *   CREDIT_CAP          stop minting once this many credits were used in 30 days (default 330)
 *   SLR_MODEL           recognition model, default iris.5.view
 *   SIGN_SPEAK_BASE     another API base, for the local mock
 */
export function createHandler(env, { store = memoryStore(), fetch: f = (...a) => fetch(...a), now = () => Date.now() } = {}) {
  const base = (env.SIGN_SPEAK_BASE || API).replace(/\/$/, '');
  const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
  const perHour = num(env.SESSIONS_PER_HOUR, 12);
  const perDay = num(env.SESSIONS_PER_DAY, 40);
  const cap = num(env.CREDIT_CAP, 330);
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);

  // A dropped connection is tried twice more. A client secret that nobody uses costs nothing.
  const upstream = async (path, init = {}) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await f(base + path, {
          ...init,
          headers: { Authorization: `Bearer ${env.SIGN_SPEAK_API_KEY}`, 'Content-Type': 'application/json', ...init.headers },
          signal: AbortSignal.timeout(8000),
        });
      } catch (e) {
        if (attempt === 2) throw e;
      }
    }
  };

  return async function handle(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const originOk = !origin || origin === url.origin || allowed.includes('*') || allowed.includes(origin);
    const cors = origin && originOk
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' }
      : { Vary: 'Origin' };
    const json = (status, body, extra = {}) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors, ...extra } });
    const fail = (status, code, message, extra) => json(status, { error: { code, message } }, extra);

    if (request.method === 'OPTIONS') return new Response(null, { status: originOk ? 204 : 403, headers: cors });
    if (!originOk) return fail(403, 'origin_not_allowed', 'This site is not on the list for this SignField server.');

    try {
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return json(200, { ok: true, mock: base !== API, mock_port: base === API ? undefined : Number(new URL(base).port) });
      }
      if (request.method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST.');
      if (Number(request.headers.get('content-length') || 0) > 8192) return fail(413, 'too_large', 'The request is too large.');
      const body = await request.json().catch(() => ({}));

      if (url.pathname === '/api/session') {
        if (!env.SIGN_SPEAK_API_KEY) return fail(500, 'not_configured', 'The server has no Sign-Speak key.');
        const limited = await overVisitorLimit(request);
        if (limited) return fail(429, 'visitor_limit', 'You have used SignField many times today. You can still type.', { 'Retry-After': String(limited) });
        if (await overCreditCap()) return fail(402, 'credit_cap', 'This demo has used its free credits. You can still type.');

        const res = await upstream('/realtime/client_secrets', {
          method: 'POST',
          headers: { 'Sign-Speak-Beta': 'sign-activity-detection' },
          body: JSON.stringify({ expires_after_seconds: 120, session: sessionConfig({ avatar: body.avatar, model: env.SLR_MODEL, watch: body.watch === true }) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return fail(res.status >= 500 ? 503 : res.status, data.error?.code || 'upstream_error', 'Sign-Speak could not start a session.');
        return json(200, { client_secret: data.client_secret, ice_servers: data.ice_servers || [], api_base: base });
      }

      if (url.pathname === '/api/feedback') {
        const id = String(body.segment_id || '');
        if (!/^seg_[\w-]{4,80}$/.test(id)) return fail(400, 'invalid_parameter', 'segment_id is missing.');
        if (body.rating !== 'good' && body.rating !== 'bad') return fail(400, 'invalid_parameter', 'rating must be good or bad.');
        const out = { segment_id: id, rating: body.rating };
        // The correction holds the visitor's own words. The widget only sends it when they tick the box.
        if (typeof body.correction === 'string' && body.correction.trim()) out.correction = body.correction.trim().slice(0, 1000);
        const res = await upstream('/feedback', { method: 'POST', body: JSON.stringify(out) });
        return res.ok ? json(201, { ok: true }) : fail(res.status, 'feedback_failed', 'Feedback was not saved.');
      }

      return fail(404, 'not_found', 'No such path.');
    } catch (e) {
      return fail(503, 'unavailable', 'The sign language service did not answer. Try again, or type.');
    }
  };

  /** Seconds to wait if this visitor is over a limit, else 0. Only a hash of the address is kept. */
  async function overVisitorLimit(request) {
    const who = request.headers.get('cf-connecting-ip') || request.headers.get('x-signfield-ip') || 'local';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(who + '|signfield'));
    const id = [...new Uint8Array(digest)].slice(0, 9).map((b) => b.toString(16).padStart(2, '0')).join('');
    const t = Math.floor(now() / 1000);
    const slots = [[`h:${id}:${Math.floor(t / 3600)}`, perHour, 3600 - (t % 3600)], [`d:${id}:${Math.floor(t / 86400)}`, perDay, 86400 - (t % 86400)]];
    const counts = await Promise.all(slots.map(([k]) => store.get(k)));
    for (let i = 0; i < slots.length; i++) if ((counts[i] || 0) >= slots[i][1]) return slots[i][2];
    await Promise.all(slots.map(([k, , ttl], i) => store.put(k, (counts[i] || 0) + 1, ttl)));
    return 0;
  }

  /** Asks Sign-Speak what was spent, at most once a minute. The key's own usage is the only true count. */
  async function overCreditCap() {
    if (cap <= 0) return false;
    let used = await store.get('credits');
    if (used === null || used === undefined) {
      const res = await upstream(`/usage?start_time=${Math.floor(now() / 1000) - 30 * 86400 + 60}`);
      if (!res.ok) return false; // Sign-Speak refuses the session itself when credits are really gone.
      const data = await res.json();
      used = (data.data || []).reduce((s, r) => s + (r.credits || 0), 0);
      await store.put('credits', used, 60);
    }
    return used >= cap;
  }
}
