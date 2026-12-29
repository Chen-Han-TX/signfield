// Runs the demo page against the REAL API in a real Chrome. Spends credits, so it asks for --yes.
// Usage: node scripts/live.mjs --yes problem room visit     (field ids, in order)
// Every call is hung up at the end, and again with the secret key in case the page died.
import { execFileSync } from 'node:child_process';
import { startServer } from '../server/node.js';
import { launch, visit, sleep } from '../test/lib.mjs';
if (!process.argv.includes('--yes')) { console.log('This spends real credits. Add --yes.'); process.exit(1); }
const KEY = process.env.SIGN_SPEAK_API_KEY || execFileSync('security', ['find-generic-password', '-a', 'signfield', '-s', 'sign-speak-api', '-w']).toString().trim();
const fields = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const API = 'https://api.sign-speak.com/v1';
const again = async (fn) => { for (let i = 0; ; i++) try { return await fn(); } catch (e) { if (i === 5) throw e; await sleep(1000); } };
const credits = () => again(async () => (await (await fetch(`${API}/usage?start_time=${Math.floor(Date.now() / 1000) - 86400 * 29}`, { headers: { Authorization: `Bearer ${KEY}` } })).json()).data.reduce((s, r) => s + r.credits, 0));
const before = await credits();
const site = await startServer({ port: 0, env: { SIGN_SPEAK_API_KEY: KEY, SESSIONS_PER_HOUR: '20', SLR_MODEL: flag('model') } });
const browser = await launch();
const calls = new Set();
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6);
let over = false;
async function finish(code) {
  if (over) return; over = true;
  await browser.close(); // first, so the page cannot open another call
  for (const u of calls) await again(() => fetch(u, { method: 'DELETE', headers: { Authorization: `Bearer ${KEY}` } })).then((r) => console.log(at(), 'hang up', r.status)).catch(() => {});
  site.server.close(); site.server.closeAllConnections();
  await sleep(4000);
  console.log(`credits: ${(await credits() - before).toFixed(3)} for this run, ${(await credits()).toFixed(3)} so far`);
  process.exit(code);
}
setTimeout(() => { console.log('time is up'); finish(1); }, Number(flag('max') || 150) * 1000);
try {
  const p = await visit({ browser, url: flag("site") || `http://localhost:${site.port}` }, '/', flag('mobile') ? { width: 390, height: 844, mobile: true } : {});
  p.page.on('response', (r) => { if (r.url().endsWith('/realtime/calls') && r.status() === 201) calls.add(new URL(r.headers().location, API).href); });
  await p.page.evaluate(() => { const C = RTCPeerConnection.prototype.createDataChannel; RTCPeerConnection.prototype.createDataChannel = function (...a) { const c = C.apply(this, a); c.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (/usage|session.created/.test(m.type)) return; console.log('EV', m.type.replace('sign_activity_detection.activity','SAD'), m.state || m.text || m.error?.code || m.reason || m.queue_position || '', m.confidence ? 'conf ' + m.confidence.toFixed(3) : ''); }); return c; }; const S = RTCPeerConnection.prototype.setLocalDescription; RTCPeerConnection.prototype.setLocalDescription = function (...a) { this.addEventListener('iceconnectionstatechange', () => console.log('EV ice', this.iceConnectionState)); this.addEventListener('connectionstatechange', () => console.log('EV pc', this.connectionState)); let was = 0; setInterval(async () => { if (this.connectionState !== 'connected') return; for (const x of (await this.getStats()).values()) if (x.type === 'outbound-rtp' && x.kind === 'video') { console.log('EV up', x.frameWidth + 'x' + x.frameHeight, x.framesPerSecond + ' fps', Math.round((x.bytesSent - was) * 8 / 2000) + ' kbps', x.qualityLimitationReason, 'qp ' + Math.round(x.qpSum / x.framesEncoded), x.encoderImplementation); was = x.bytesSent; } }, 2000); return S.apply(this, a); }; });
  p.page.on('console', (m) => m.text().startsWith('EV') && console.log(at(), m.text()));
  let first = true;
  for (const f of fields) {
    await p.open('#' + f).then((ok) => ok || p.page.evaluate((n) => SignField.open(document.querySelector(`[name=${n}]`)), f));
    console.log(at(), '== open', f);
    if (first) await sleep(2500);
    if (await p.panel((r) => r.querySelector('.stage').dataset.view === 'ask')) await p.press('Answer in ASL', 20000).catch(() => {});
    first = false;
    await p.until((r) => /check|pick/.test(r.querySelector('.stage').dataset.view), 60000);
    console.log(at(), 'READ', JSON.stringify(await p.panel((r) => r.querySelector('.body').innerText.replace(/\n+/g, ' | '))));
    await p.until((r) => /Sign YES|Which one|Is that right/.test(r.querySelector('.chip').textContent), 40000);
    await p.shot(`live-${f}`);
    if (await p.panel((r) => r.querySelector('.stage').dataset.view === 'pick')) { await p.panel((r) => r.querySelector('.choice').click()); await p.says('Sign YES', 30000); }
    if (flag('no') === f) { await p.page.evaluate(() => SampleSigner.play('no')); console.log(at(), 'signing no'); await p.until((r) => r.querySelector('.stage').dataset.view === 'answer', 25000); await p.until((r) => r.querySelector('.stage').dataset.view === 'check', 60000); console.log(at(), 'READ', JSON.stringify(await p.panel((r) => r.querySelector('.body').innerText.replace(/\n+/g, ' | ')))); await p.says('Sign YES', 30000); await p.shot(`live-${f}-again`); }
    if (flag('sign') && f === fields[0]) { await p.page.evaluate(() => SampleSigner.play('yes')); console.log(at(), 'signing yes'); await p.until((r) => /done|ask/.test(r.querySelector('.stage').dataset.view), 25000).catch((e) => console.log('verdict not taken')); }
    if (await p.panel((r) => r.querySelector('.stage').dataset.view === 'check')) await p.press('Yes, write it');
    console.log(at(), 'WROTE', await p.page.evaluate((n) => document.querySelector('#form').elements[n].value, f));
    await sleep(300);
  }
  console.log('page errors', p.errors);
  await finish(0);
} catch (e) { console.log(e.message.slice(0, 900)); await finish(1); }
