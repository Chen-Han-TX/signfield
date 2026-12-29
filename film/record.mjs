// Films the real page against the real Sign-Speak API, in real time. Nothing is staged in the page.
//   node film/record.mjs --yes main|contact|error|phone|library|smoke [--name=main-2] [--site=https://...]
// Writes film/takes/NAME.webm (30 fps, 2x pixels) and NAME.json (what happened, and when). Spends credits: about 1 for "main".
// The tab records itself, so what you see is what a viewer of the page sees. The only thing added is a drawn mouse pointer,
// because a headless browser has none. Every call is hung up at the end, twice.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/node.js';
import { CHROME, sleep } from '../test/lib.mjs';

if (!process.argv.includes('--yes')) { console.log('This spends real credits. Add --yes.'); process.exit(1); }
const flag = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const take = process.argv.slice(2).find((a) => !a.startsWith('--')), name = flag('name') || take;
const KEY = process.env.SIGN_SPEAK_API_KEY || execFileSync('security', ['find-generic-password', '-a', 'signfield', '-s', 'sign-speak-api', '-w']).toString().trim();
const API = 'https://api.sign-speak.com/v1', auth = { Authorization: `Bearer ${KEY}` };
const again = async (fn) => { for (let i = 0; ; i++) try { return await fn(); } catch (e) { if (i === 5) throw e; await sleep(1000); } };
const credits = () => again(async () => (await (await fetch(`${API}/usage?start_time=${Math.floor(Date.now() / 1000) - 86400 * 29}`, { headers: auth })).json()).data.reduce((s, r) => s + r.credits, 0));

const out = path.join(import.meta.dirname, 'takes'); fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signfield-film-'));
const before = await credits();
const local = flag('site') ? null : await startServer({ port: 0, env: { SIGN_SPEAK_API_KEY: KEY, SESSIONS_PER_HOUR: '50', SESSIONS_PER_DAY: '200' } });
const SITE = flag('site') || `http://localhost:${local.port}`;
const phone = take === 'phone', view = phone ? { width: 390, height: 844, deviceScaleFactor: 2 } : { width: 1280, height: 720, deviceScaleFactor: 2 };
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, protocolTimeout: 120000, args: ['--autoplay-policy=no-user-gesture-required', '--auto-accept-this-tab-capture', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--disable-features=WebRtcHideLocalIpsWithMdns', '--disable-renderer-backgrounding'] });
const calls = new Set(), events = [];
let page, file, over = false, bytes = 0;

async function finish(code) {
  if (over) return; over = true;
  await page?.evaluate(() => new Promise((ok) => { if (!window.__rec) return ok(); __rec.onstop = () => setTimeout(ok, 600); __rec.stop(); })).catch(() => {});
  file?.end();
  await browser.close().catch(() => {}); // first, so the page cannot open another call
  for (const u of calls) await again(() => fetch(u, { method: 'DELETE', headers: auth })).then((r) => console.log('hang up', r.status)).catch(() => console.log('hang up failed', u));
  local?.server.close(); local?.server.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ take, site: flag('site') || 'local', at: new Date().toISOString(), ok: code === 0, events }, null, 1));
  await sleep(4000);
  const now = await credits();
  console.log(`${name}: ${(bytes / 1e6).toFixed(1)} MB, credits ${(now - before).toFixed(3)} this take, ${now.toFixed(3)} in all`);
  process.exit(code);
}
setTimeout(() => { console.log('time is up'); finish(1); }, Number(flag('max') || 240) * 1000);
process.on('SIGINT', () => finish(1)); process.on('SIGTERM', () => finish(1));

const mark = (what, more = '') => page.evaluate((w, m) => __mark(w, m), what, more);
const panel = (fn, ...a) => page.evaluate(`(${fn})(document.querySelector('signfield-panel')?.shadowRoot, ...${JSON.stringify(a)})`);
const until = async (fn, ms, ...a) => { const end = Date.now() + ms; while (Date.now() < end) { if (await panel(fn, ...a).catch(() => false)) return; await sleep(40); } throw new Error('Timed out: ' + fn + JSON.stringify(a) + '\n' + await panel((r) => r?.querySelector('.panel').innerText)); };
const chip = (text, ms = 40000) => until((r, t) => r && new RegExp(t).test(r.querySelector('.chip').textContent), ms, text);
const stage = (v, ms = 60000) => until((r, t) => new RegExp(t).test(r?.querySelector('.stage').dataset.view), ms, v);
const body = () => panel((r) => r.querySelector('.body').innerText.replace(/\n+/g, ' | '));
let at = { x: 900, y: 620 };
async function go(x, y, ms = 650) { // a hand moves fast, then slows down
  const from = { ...at }, n = Math.round(ms / 25);
  for (let i = 1; i <= n; i++) { const k = 1 - (1 - i / n) ** 3; await page.mouse.move(from.x + (x - from.x) * k, from.y + (y - from.y) * k); await sleep(18); }
  at = { x, y };
}
async function click(x, y) { await go(x, y); await sleep(180); await page.evaluate(() => __press()); await page.mouse.click(x, y, { delay: 70 }); }
const mid = (r) => [r.x + r.width / 2, r.y + r.height / 2];
async function press(label, ms = 15000) { // a button in the panel
  const find = (r, l) => { const b = [...r.querySelectorAll('button')].find((x) => x.offsetParent && !x.disabled && x.textContent.trim().startsWith(l)); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height }; };
  await until((r, l) => [...r.querySelectorAll('button')].some((x) => x.offsetParent && x.textContent.trim().startsWith(l)), ms, label);
  await click(...mid(await panel(find, label)));
  await mark('press', label);
}
async function asl(sel) { // the ASL button of a field
  const box = await page.evaluate((s) => { const el = document.querySelector(s), host = el.localName === 'fieldset' ? el.querySelector(':scope > signfield-button') : el.parentNode.querySelector(':scope > signfield-button') || el.closest('td')?.querySelector('signfield-button'); const q = host.shadowRoot.querySelector('button').getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height }; }, sel);
  await click(...mid(box)); await mark('open', sel);
}
const scrollTo = (sel, block = 'center') => page.evaluate((s, b) => document.querySelector(s).scrollIntoView({ block: b, behavior: 'smooth' }), sel, block);
const sign = async (clip) => { await page.evaluate((c) => { SampleSigner.play(c); }, clip); await mark('sign', clip); };
const readBack = async () => { await stage('check|pick'); await mark('read', await body()); await chip('This is what I read', 40000); await mark('signback'); await chip('Sign YES', 40000); await mark('verdict'); };

async function start(url, edit) {
  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(SITE, ['camera']);
  page = await ctx.newPage();
  await page.setViewport({ ...view, isMobile: phone, hasTouch: phone });
  page.on('response', (r) => { if (r.url().endsWith('/realtime/calls') && r.status() === 201) calls.add(new URL(r.headers().location, API).href); });
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await page.exposeFunction('__chunk', (s) => { const d = Buffer.from(s, 'base64'); bytes += d.length; file.write(d); });
  await page.exposeFunction('__note', (t, what, more) => { events.push([+t.toFixed(3), what, more]); console.log(t.toFixed(1).padStart(6), what, more ?? ''); });
  await page.evaluateOnNewDocument((touch) => {
    window.__mark = (w, m) => __note((performance.now() - (window.__t0 || performance.now())) / 1000, w, m);
    const make = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...a) { const c = make.apply(this, a), pc = this; let was = 0;
      c.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (/admitted|transcript.done|render.started|error|ended/.test(m.type)) __mark(m.type, { text: m.text, confidence: m.confidence, code: m.error?.code || m.reason }); });
      setInterval(async () => { if (pc.connectionState !== 'connected') return; for (const x of (await pc.getStats()).values()) { if (x.type === 'outbound-rtp' && x.kind === 'video') { const k = Math.round((x.bytesSent - was) * 8 / 3000); was = x.bytesSent; if (k > 5) __mark('up', `${x.frameWidth}x${x.frameHeight} ${x.framesPerSecond} fps ${k} kbps ${x.qualityLimitationReason}`); } if (x.type === 'inbound-rtp' && x.kind === 'video') __mark('down', `${x.frameWidth}x${x.frameHeight} ${x.framesPerSecond} fps, freezes ${x.freezeCount}`); } }, 3000);
      return c; };
    addEventListener('DOMContentLoaded', () => {
      const c = document.createElement('div'); // outside <body>, so the page's own watchers do not see it
      c.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;transform:translate(900px,620px)`;
      c.innerHTML = touch ? '<i style="position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%;background:rgba(16,20,24,.38);opacity:0;transition:opacity .15s"></i>'
        : '<i style="position:absolute;left:-19px;top:-19px;width:38px;height:38px;border-radius:50%;background:rgba(242,193,78,.75);opacity:0;transition:opacity .15s"></i><svg width="24" height="32" viewBox="0 0 24 32" style="position:absolute;left:-2px;top:-2px"><path d="M2 2v22l5.4-5 3.8 9 4.6-2-3.8-8.700h7.500z" fill="#101418" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
      document.documentElement.append(c);
      let rest; c.style.transition = 'opacity .25s'; c.style.opacity = 0;
      addEventListener('mousemove', (e) => { c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; c.style.opacity = 1; clearTimeout(rest); rest = setTimeout(() => { c.style.opacity = 0; }, 1100); }, true);
      window.__press = () => { const i = c.querySelector('i'); i.style.opacity = 1; setTimeout(() => { i.style.opacity = 0; }, 260); };
    });
  }, phone);
  if (edit) { await page.setRequestInterception(true); page.on('request', async (q) => { if (q.isNavigationRequest()) q.respond({ contentType: 'text/html; charset=utf-8', body: edit(await (await fetch(q.url())).text()) }); else q.continue(); }); }
  await page.goto(SITE + url, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await sleep(1200);
}
async function roll() {
  file = fs.createWriteStream(path.join(out, name + '.webm'));
  await page.evaluate(async (w, h) => {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30, max: 30 } }, preferCurrentTab: true, selfBrowserSurface: 'include' });
    window.__rec = new MediaRecorder(s, { mimeType: 'video/webm;codecs=h264', videoBitsPerSecond: 45e6 });
    __rec.ondataavailable = async (e) => { const u = new Uint8Array(await e.data.arrayBuffer()); let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode(...u.subarray(i, i + 32768)); __chunk(btoa(t)); };
    await new Promise((ok) => { __rec.onstart = ok; __rec.start(1000); });
    window.__t0 = performance.now();
  }, view.width * view.deviceScaleFactor, view.height * view.deviceScaleFactor);
  await mark('roll');
}
const sampleOn = () => page.evaluate(() => { const b = document.querySelector('#sample'); if (b) { b.click(); b.blur(); } });

/** Connect before the camera rolls. The line stays open for 15 seconds after the panel closes. */
async function warm(sel) {
  await page.evaluate((s) => { SignField.open(document.querySelector(s)); }, sel);
  for (let i = 0; i < 600 && !events.some((e) => e[1] === 'session.admitted'); i++) await sleep(100);
  await page.evaluate(() => SignField.close()); await sleep(400);
}

/** One field, as a person would do it: open, watch the question, sign, watch it signed back. */
async function answer(sel) {
  await asl(sel);
  await chip('Your turn next', 30000); await mark('asked');
  await sleep(500);
  await press('Answer in ASL');
  await chip('Your turn. Sign now', 60000); await mark('turn');
  await chip('I see you signing', 20000); await mark('seen');
  await readBack();
}

try {
  if (take === 'main') {
    await start('/'); await sampleOn(); await page.evaluate(() => document.querySelector('#form').scrollIntoView({ block: 'start' })); await warm('#problem'); await page.evaluate(() => { document.activeElement.blur(); document.querySelector('#form').scrollIntoView({ block: 'start' }); }); await sleep(600);
    await roll(); await sleep(1500);
    await answer('#problem');
    await sleep(1300); await press('Yes, write it'); await sleep(2600);
    for (let round = 1; round <= Number(flag('rounds') || 3); round++) {
      await answer('#visit');
      const got = events.filter((e) => e[1] === 'read').at(-1)[2];
      if (/Friday/.test(got)) { await mark('read right', got); await press('Yes, write it'); await sleep(1500); await page.evaluate(() => { document.querySelector('#visit').value = ''; SampleSigner.on(); }); continue; }
      await sleep(1000); await sign('no');
      await stage('answer', 14000).catch(async () => { await mark('NO not read'); await press('No, sign again'); await stage('answer'); });
      await mark('again');
      await chip('I see you signing', 30000); await mark('seen');
      await readBack(); await sleep(800); await sign('yes');
      await stage('done', 14000).catch(async () => { await mark('YES not read'); await press('Yes, write it'); });
      await mark('written'); await sleep(2300);
      await page.evaluate(() => SignField.close()); await sleep(1500);
      break;
    }
  } else if (take === 'contact') {
    await start('/'); await sampleOn();
    await page.evaluate(() => { const f = document.querySelector('#form'); f.problem.value = 'The kitchen sink is leaking, and there is water on the floor.'; f.visit.value = '2027-01-01'; document.querySelector('[data-sample=contact]').scrollIntoView({ block: 'center' }); }); await warm('[data-sample=contact] input'); await sleep(300);
    await roll(); await sleep(800);
    await answer('[data-sample=contact]');
    await sleep(900); await press('Yes, write it'); await sleep(3000);
  } else if (take === 'error') {
    await start('/'); await page.evaluate(() => document.querySelector('.send').scrollIntoView({ block: 'end' })); await sleep(300);
    await roll(); await sleep(700);
    const b = await page.$eval('.send button', (e) => { const q = e.getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height }; });
    await click(...mid(b)); await mark('send'); await sleep(1800);
    const e = await page.$eval('#visit-err signfield-button', (n) => { const q = n.shadowRoot.querySelector('button').getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height }; });
    await click(...mid(e)); await mark('see'); await chip('^Signing', 60000); await mark('signback'); await chip('Done', 30000); await mark('done'); await sleep(1500);
  } else if (take === 'phone') {
    await start('/'); await sampleOn(); await page.evaluate(() => document.querySelector('#room').scrollIntoView({ block: 'center' })); at = { x: 200, y: 700 }; await warm('#room'); await sleep(300);
    await roll(); await sleep(800);
    await answer('#room'); await sleep(900); await press('Yes, write it'); await sleep(1500); await press('Close'); await sleep(2000);
  } else if (take === 'library') {
    // The page as it was before anyone thought of ASL: the same file without its script line. Then that one line is added.
    await start('/library.html', (html) => html.replace('<script src="signfield.js"></script>', '').replace(/<p class="small">This is a made-up library\.[^<]*<\/p>/, '<p class="small">This is a made-up library.</p>').replace(/<span class="small">No ASL button here\.[^<]*<\/span>/, ''));
    await roll(); await sleep(2500);
    await page.evaluate(() => { const s = document.createElement('script'); s.src = 'signfield.js'; document.body.append(s); }); await mark('one line');
    await sleep(2600); await asl('#b'); await chip('^Signing', 60000); await mark('signback'); await chip('Your turn next', 30000); await mark('done'); await sleep(1500);
  } else if (take === 'smoke') {
    await start('/'); await sampleOn(); await roll(); await scrollTo('#problem'); await sleep(900); await asl('#problem'); await sleep(5000);
  }
  await finish(0);
} catch (e) { console.log(e.message.slice(0, 900)); await finish(1); }
