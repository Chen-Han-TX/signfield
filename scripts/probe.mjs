// Live probe. Spends real credits. Usage: node scripts/probe.mjs plan.json
// The key stays in this process; the page only gets a one-use client secret.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { execFileSync } from 'node:child_process'; import puppeteer from 'puppeteer-core';
const KEY = process.env.SIGN_SPEAK_API_KEY || execFileSync('security', ['find-generic-password','-a','signfield','-s','sign-speak-api','-w']).toString().trim();
const API = 'https://api.sign-speak.com/v1';
const plan = JSON.parse(fs.readFileSync(process.argv[2]));
const HARD_MS = (plan.max_s || 90) * 1000;
const mint = await fetch(API + '/realtime/client_secrets', { method:'POST', headers:{ Authorization:`Bearer ${KEY}`, 'Content-Type':'application/json', 'Sign-Speak-Beta':'sign-activity-detection' }, body: JSON.stringify({ expires_after_seconds: 60, session: plan.session }) });
const secret = await mint.json();
if (!mint.ok) { console.log('MINT FAILED', mint.status, JSON.stringify(secret)); process.exit(1); }
console.log('ice', JSON.stringify(secret.ice_servers.map(s => s.urls)));
const out = plan.out || '.cache/probe'; fs.mkdirSync(out, { recursive:true });
const srv = http.createServer((q, r) => { const f = q.url === '/' ? 'scripts/probe.html' : path.join('.cache', path.basename(q.url)); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, {'content-type': f.endsWith('html')?'text/html':'video/mp4'}); fs.createReadStream(f).pipe(r); }).listen(0);
const port = srv.address().port;
const browser = await puppeteer.launch({ executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true, args:['--autoplay-policy=no-user-gesture-required','--disable-features=WebRtcHideLocalIpsWithMdns'] });
let callUrl = null;
const stop = async (why) => { console.log('stop:', why); if (callUrl) { const d = await fetch(callUrl, { method:'DELETE', headers:{ Authorization:`Bearer ${KEY}` } }).catch(()=>({status:'err'})); console.log('hangup', d.status); } await browser.close().catch(()=>{}); srv.close(); process.exit(0); };
const guard = setTimeout(() => stop('hard timeout'), HARD_MS + 10000);
const page = await browser.newPage();
page.on('console', m => console.log(m.text())); page.on('pageerror', e => console.log('PAGEERR', e.message));
await page.exposeFunction('saveFrame', (name, b64) => fs.writeFileSync(path.join(out, name), Buffer.from(b64.split(',')[1], 'base64')));
await page.exposeFunction('gotCall', u => { callUrl = u; });
await page.goto(`http://localhost:${port}/`);
try { await page.evaluate((s, p) => window.run(s, p), secret, plan); } catch (e) { console.log('run error', e.message); }
clearTimeout(guard); await stop('done');
