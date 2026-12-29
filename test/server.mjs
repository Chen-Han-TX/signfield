// The token service on its own, with a pretend Sign-Speak behind it.
import { createHandler, memoryStore, sessionConfig } from '../server/handler.js';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
let seen = [], reply = () => null, credits = 5, clock = Date.UTC(2026, 11, 30, 3, 0, 5);
const fetchFake = async (url, init = {}) => {
  seen.push({ url, init });
  const r = reply(url); if (r) return r;
  if (url.includes('/usage')) return Response.json({ data: [{ credits }] });
  if (url.endsWith('/client_secrets')) return Response.json({ client_secret: { value: 's8k_cs_x', expires_at: 1 }, ice_servers: [{ urls: ['stun:x'] }] });
  return Response.json({ id: 'fb_1' }, { status: 201 });
};
const make = (env = {}) => createHandler({ SIGN_SPEAK_API_KEY: 's8k_sk_secret', ...env }, { store: memoryStore(), fetch: fetchFake, now: () => clock });
const ask = (h, path, body = {}, headers = {}, method = 'POST') => h(new Request('https://demo.example' + path, { method, headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '1.2.3.4', ...headers }, body: method === 'POST' ? JSON.stringify(body) : undefined }));
const checks = {
  async 'mints a session and never leaks the key'() {
    const r = await ask(make(), '/api/session', { avatar: 'v2-subject-3', model: 'iris.5.gaze', session: { slg: { bitrate: 9 } } });
    const text = await r.text();
    assert.equal(r.status, 200); assert.ok(text.includes('s8k_cs_x')); assert.ok(!text.includes('s8k_sk_'));
    const sent = seen.find((s) => s.url.endsWith('/client_secrets'));
    assert.equal(sent.init.headers['Sign-Speak-Beta'], 'sign-activity-detection');
    const s = JSON.parse(sent.init.body).session;
    assert.equal(s.slg.avatar, 'v2-subject-3'); assert.equal(s.slr.model, 'iris.5.view'); assert.equal(s.slg.discourse_management, false);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  },
  async 'watching only does not pay for recognition'() { assert.deepEqual(sessionConfig({ watch: true }).modalities, ['slg']); },
  async 'limits each visitor per hour'() {
    const h = make({ SESSIONS_PER_HOUR: '2' });
    assert.equal((await ask(h, '/api/session')).status, 200); assert.equal((await ask(h, '/api/session')).status, 200);
    const r = await ask(h, '/api/session'); assert.equal(r.status, 429); assert.equal((await r.json()).error.code, 'visitor_limit'); assert.ok(Number(r.headers.get('retry-after')) > 0);
    assert.equal((await ask(h, '/api/session', {}, { 'cf-connecting-ip': '9.9.9.9' })).status, 200);
    clock += 3600e3; assert.equal((await ask(h, '/api/session')).status, 200);
  },
  async 'stops before the free credits run out'() { credits = 331; const r = await ask(make(), '/api/session'); assert.equal(r.status, 402); assert.equal((await r.json()).error.code, 'credit_cap'); assert.ok(!seen.some((s) => s.url.endsWith('/client_secrets'))); credits = 5; },
  async 'passes on "out of credits" without details'() { reply = (u) => (u.endsWith('/client_secrets') ? Response.json({ error: { code: 'insufficient_credits', message: 'account 123' } }, { status: 402 }) : null); const r = await ask(make(), '/api/session'); assert.equal(r.status, 402); const b = await r.json(); assert.equal(b.error.code, 'insufficient_credits'); assert.ok(!JSON.stringify(b).includes('123')); reply = () => null; },
  async 'answers when Sign-Speak is down'() { reply = () => { throw new TypeError('network'); }; const r = await ask(make({ CREDIT_CAP: '0' }), '/api/session'); assert.equal(r.status, 503); reply = () => null; },
  async 'other sites are refused unless listed'() {
    const o = { origin: 'https://other.example' };
    assert.equal((await ask(make(), '/api/session', {}, o)).status, 403);
    const ok = await ask(make({ ALLOWED_ORIGINS: 'https://other.example' }), '/api/session', {}, o); assert.equal(ok.status, 200); assert.equal(ok.headers.get('access-control-allow-origin'), 'https://other.example');
    assert.equal((await ask(make({ ALLOWED_ORIGINS: '*' }), '/api/session', undefined, o, 'OPTIONS')).status, 204);
  },
  async 'feedback is checked, and a correction is only sent when given'() {
    const h = make();
    assert.equal((await ask(h, '/api/feedback', { segment_id: '../x', rating: 'bad' })).status, 400);
    assert.equal((await ask(h, '/api/feedback', { segment_id: 'seg_12345', rating: 'meh' })).status, 400);
    assert.equal((await ask(h, '/api/feedback', { segment_id: 'seg_12345', rating: 'bad' })).status, 201);
    assert.deepEqual(JSON.parse(seen.at(-1).init.body), { segment_id: 'seg_12345', rating: 'bad' });
  },
  async 'npm run demo starts, and works without a key'() {
    const { SIGN_SPEAK_API_KEY, ...env } = process.env;
    const child = spawn(process.execPath, [new URL('../server/node.js', import.meta.url).pathname, '--mock'], { env: { ...env, PORT: '18787', MOCK_PORT: '18788' } });
    try {
      for (let i = 0; i < 50 && !(await fetch('http://localhost:18787/api/health').catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 100));
      const r = await fetch('http://localhost:18787/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.match((await r.json()).client_secret.value, /^s8k_cs_/);
      const clip = await fetch('http://localhost:18787/clips/problem.mp4', { headers: { Range: 'bytes=0-9' } });
      assert.equal(clip.status, 206); assert.equal((await clip.arrayBuffer()).byteLength, 10);
    } finally { child.kill(); }
  },
  async 'unknown paths and methods'() { const h = make(); assert.equal((await ask(h, '/api/x')).status, 404); assert.equal((await ask(h, '/api/session', {}, {}, 'GET')).status, 405); assert.equal((await ask(h, '/api/health', {}, {}, 'GET')).status, 200); },
};
let bad = 0;
for (const [name, fn] of Object.entries(checks)) { seen = []; try { await fn(); console.log('ok   ' + name); } catch (e) { bad++; console.log('FAIL ' + name + '\n     ' + e.message.split('\n').slice(0, 6).join('\n     ')); } }
process.exit(bad ? 1 : 0);
