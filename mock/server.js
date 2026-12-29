// A local stand-in for the parts of the Sign-Speak API that SignField uses.
//
// The HTTP side is here. The WebRTC side runs in a browser page (mock/worker.html), because browsers
// already know how to do WebRTC. The page takes the calls this server hands it, so SignField talks real
// HTTP, real SDP, a real data channel and real video. Only the reading of ASL is scripted.
//
// Script it with POST /mock/script. See test/flow.mjs for examples.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendFile } from '../server/files.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const id = (p) => p + randomUUID().replace(/-/g, '');

// Without camera permission Chrome hides this computer's address behind a random name, xxxx.local.
// Looking that name up fails on some networks. Both ends of the call are on this computer, so say where it is.
// A VPN's own address does not loop back, so take a real network card first.
const localAddress = () => {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.filter((a) => a.family === 'IPv4' && !a.internal).map((a) => ({ name, at: a.address })));
  return (all.find((a) => !/tun|tap|ppp|wg|docker|bridge|veth|vmnet/i.test(a.name)) || all[0])?.at || '127.0.0.1';
};

const DEFAULT_ANSWERS = [
  { text: 'The kitchen sink is leaking and there is water on the floor.', confidence: 0.97 },
  { text: 'It is in the kitchen.', confidence: 0.99 },
  { text: 'It started yesterday morning.', confidence: 0.99 },
  { text: 'You can come on Friday morning.', confidence: 0.97 },
  { text: 'Yes, you can come in when I am not home.', confidence: 0.96 },
  { text: 'Please text me, do not call me.', confidence: 0.95 },
];

function checkSession(s, beta) {
  const bad = (param, message) => ({ status: 400, code: 'invalid_parameter', param, message });
  const only = (o, keys, at) => { const k = Object.keys(o || {}).find((x) => !keys.includes(x)); return k && bad(`${at}.${k}`, `Unknown field ${k}`); };
  let e = only(s, ['modalities', 'slr', 'slg', 'asr', 'metadata'], 'session'); if (e) return e;
  if (!Array.isArray(s.modalities) || !s.modalities.length || s.modalities.some((m) => !['slr', 'slg', 'asr'].includes(m))) return bad('session.modalities', 'Bad modalities');
  if (s.slr) {
    e = only(s.slr, ['model', 'fps', 'interim', 'sign_activity_detection', 'hotsign', 'eagerness', 'continuous'], 'session.slr') || only(s.slr.interim, ['model', 'rate_hz'], 'session.slr.interim') || only(s.slr.sign_activity_detection, ['enabled', 'autotrigger'], 'session.slr.sign_activity_detection'); if (e) return e;
    if (s.slr.fps && ![15, 30].includes(s.slr.fps)) return bad('session.slr.fps', 'fps must be 15 or 30');
    if (s.slr.sign_activity_detection && !beta.includes('sign-activity-detection')) return { status: 403, code: 'beta_required', message: 'Send Sign-Speak-Beta: sign-activity-detection' };
    if (s.slr.continuous && !beta.includes('slr-continuous')) return { status: 403, code: 'beta_required', message: 'Send Sign-Speak-Beta: slr-continuous' };
  }
  if (s.slg) {
    e = only(s.slg, ['model', 'avatar', 'fps', 'size', 'width', 'height', 'bitrate', 'discourse_management', 'background', 'background_color', 'quality'], 'session.slg'); if (e) return e;
    if (s.slg.fps && (s.slg.fps < 1 || s.slg.fps > 29)) return bad('session.slg.fps', 'fps must be 1 to 29');
    if (s.slg.bitrate && (s.slg.bitrate < 250000 || s.slg.bitrate > 4000000)) return bad('session.slg.bitrate', 'bitrate out of range');
    if (s.slg.quality && !['standard', 'fast', 'veryfast', 'superfast', 'ultrafast'].includes(s.slg.quality)) return bad('session.slg.quality', 'Unknown quality');
  }
  return null;
}

export function startMock({ port = 8788 } = {}) {
  const fresh = () => ({ mint: null, call: null, queue: [], answers: DEFAULT_ANSWERS.map((a) => ({ ...a })), end: null, credits: 1 });
  let script = fresh();
  const secrets = new Map(), calls = new Map(), log = [];
  const jobs = [], waiters = [];
  const give = (job) => { const w = waiters.shift(); if (w) w(job); else jobs.push(job); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Sign-Speak-Beta', 'Access-Control-Expose-Headers': '*' };
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...cors, ...headers }); res.end(body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body)); };
    const fail = (status, code, message = code, param = null) => send(status, { error: { type: 'invalid_request_error', code, message, param }, request_id: id('req_') });
    if (req.method === 'OPTIONS') return send(204, null);
    let raw = ''; for await (const c of req) raw += c;
    if (raw.includes('.local')) raw = raw.replace(/[\w-]+\.local\b/g, localAddress()); // see below
    const bearer = (req.headers.authorization || '').replace('Bearer ', '');
    const p = url.pathname;
    try {
      // ---- the part that imitates the API ----
      if (p === '/v1/realtime/client_secrets' && req.method === 'POST') {
        if (bearer !== 'mock-key') return fail(401, 'invalid_api_key');
        const body = JSON.parse(raw || '{}');
        log.push({ at: 'mint', session: body.session });
        const m = script.mint; if (m) { if (m.once) script.mint = null; return fail(m.status, m.code); }
        const e = checkSession(body.session || {}, String(req.headers['sign-speak-beta'] || '')); if (e) return fail(e.status, e.code, e.message, e.param);
        const value = id('s8k_cs_');
        secrets.set(value, { session: body.session, used: false });
        return send(200, { id: id('cs_'), object: 'realtime.client_secret', client_secret: { value, expires_at: Math.floor(Date.now() / 1000) + 60 }, session: body.session, ice_servers: [] });
      }
      if (p === '/v1/realtime/calls' && req.method === 'POST') {
        const s = secrets.get(bearer);
        if (!s || s.used) return fail(401, 'invalid_api_key');
        if (req.headers['content-type'] !== 'application/sdp') return fail(400, 'invalid_content_type');
        if (!raw.startsWith('v=0')) return fail(400, 'invalid_sdp');
        const media = [...raw.matchAll(/^m=(\w+)/gm)].map((x) => x[1]).filter((x) => x !== 'application');
        if (media[0] !== 'audio' || media[1] !== 'video') return fail(400, 'invalid_sdp', 'Audio section must come before video.');
        const c = script.call; if (c) { if (c.once) script.call = null; return fail(c.status, c.code); }
        s.used = true;
        const callId = id('call_');
        const call = { secret: bearer, live: true, open: Date.now() };
        calls.set(callId, call);
        log.push({ at: 'call', id: callId });
        const answer = new Promise((ok) => { call.answer = ok; });
        give({ type: 'offer', id: callId, sdp: raw, session: s.session, queue: script.queue });
        const sdp = await Promise.race([answer, new Promise((ok) => setTimeout(() => ok(null), 8000))]);
        if (!sdp) return fail(503, 'overloaded', 'Open mock/worker.html in a browser first.');
        return send(201, sdp, { 'Content-Type': 'application/sdp', Location: '/v1/realtime/calls/' + callId });
      }
      const m = /^\/v1\/realtime\/calls\/(call_\w+)$/.exec(p);
      if (m) {
        const call = calls.get(m[1]);
        if (!call || call.secret !== bearer) return fail(404, 'not_found');
        if (!call.live) return fail(401, 'invalid_api_key');
        if (req.method === 'PATCH') { if (req.headers['content-type'] !== 'application/trickle-ice-sdpfrag') return fail(400, 'invalid_content_type'); give({ type: 'candidates', id: m[1], frag: raw }); return send(204, null); }
        if (req.method === 'DELETE') { call.live = false; log.push({ at: 'hangup', id: m[1], seconds: (Date.now() - call.open) / 1000 }); give({ type: 'hangup', id: m[1] }); return send(200, { id: m[1], object: 'realtime.call', deleted: true }); }
        return fail(405, 'method_not_allowed');
      }
      if (p === '/v1/feedback' && req.method === 'POST') {
        const b = JSON.parse(raw);
        if (!b.segment_id) return fail(400, 'invalid_parameter', 'segment_id is required', 'segment_id');
        if (!['good', 'bad'].includes(b.rating)) return fail(400, 'invalid_parameter', 'rating', 'rating');
        log.push({ at: 'feedback', ...b });
        return send(201, { id: id('fb_'), object: 'feedback', segment_id: b.segment_id, created_at: Math.floor(Date.now() / 1000) });
      }
      if (p === '/v1/usage') return url.searchParams.get('start_time') ? send(200, { object: 'usage_report', data: [{ line: null, credits: script.credits, input_seconds: 0, requests: 0 }], quota: { period: 'rolling_30d', input_seconds: { limit_seconds: 36000, used_seconds: 0 } } }) : fail(400, 'invalid_parameter', '`start_time` is required.', 'start_time');

      // ---- the part that runs the show ----
      if (p === '/mock/script') { script = { ...fresh(), ...JSON.parse(raw || '{}') }; log.length = 0; return send(200, { ok: true }); }
      if (p === '/mock/patch') { Object.assign(script, JSON.parse(raw)); return send(200, { ok: true }); }
      if (p === '/mock/log') return send(200, log);
      if (p === '/mock/do') { give(JSON.parse(raw)); return send(200, { ok: true }); }
      if (p === '/mock/next') {
        const job = jobs.shift() || await new Promise((ok) => { waiters.push(ok); const t = setTimeout(() => { const i = waiters.indexOf(ok); if (i >= 0) { waiters.splice(i, 1); ok({ type: 'nothing' }); } }, 20000); res.on('close', () => { clearTimeout(t); const i = waiters.indexOf(ok); if (i >= 0) waiters.splice(i, 1); }); });
        return send(200, job);
      }
      if (p === '/mock/answer') { const b = JSON.parse(raw); calls.get(b.id)?.answer(b.sdp); return send(200, {}); }
      if (p === '/mock/read') { const none = { text: 'I need help.', confidence: 0.5 }; if (JSON.parse(raw || '{}').peek) return send(200, script.answers[0] || none); const a = script.answers.shift() || none; log.push({ at: 'read', text: a.text }); return send(200, a); }
      if (p === '/mock/note') { log.push(JSON.parse(raw)); return send(200, {}); }
      if (p.startsWith('/clips/')) return await sendFile(req, res, path.join(here, '..', 'public', 'clips', path.basename(p)));
      if (p === '/mock/worker.html') return await sendFile(req, res, path.join(here, 'worker.html'));
      return fail(404, 'not_found');
    } catch (e) { if (!res.headersSent) fail(500, 'internal_error', e.message); }
  });
  return new Promise((ok) => server.listen(port, () => ok({ server, port: server.address().port, log })));
}
