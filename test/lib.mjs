// Shared by the tests: starts the servers and a real Chrome, and drives the panel the way a person would.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import { startServer } from '../server/node.js';
import { startMock } from '../mock/server.js';

export const CHROME = process.env.CHROME_PATH || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
export const SHOTS = new URL('./shots/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(extra = []) {
  return puppeteer.launch({ executablePath: CHROME, headless: process.env.HEADED ? false : true, args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--allow-loopback-in-peer-connection', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', ...extra] });
}

export async function setup({ env = {} } = {}) {
  const mock = await startMock({ port: 0 });
  const base = `http://localhost:${mock.port}`;
  const site = await startServer({ port: 0, env: { SIGN_SPEAK_BASE: base + '/v1', SIGN_SPEAK_API_KEY: 'mock-key', SESSIONS_PER_HOUR: '1000', SESSIONS_PER_DAY: '1000', ...env } });
  const browser = await launch();
  const wctx = await browser.createBrowserContext();
  await wctx.overridePermissions(base, ['camera']);
  const worker = await wctx.newPage();
  await worker.goto(base + '/mock/worker.html');
  const post = (p, b) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
  return {
    browser, worker, url: `http://localhost:${site.port}`,
    script: (s) => post('/mock/script', s), patch: (s) => post('/mock/patch', s), cause: (j) => post('/mock/do', j),
    log: () => fetch(base + '/mock/log').then((r) => r.json()),
    async why() { return JSON.stringify({ worker: await worker.evaluate(() => [...live.values()].map((f) => ({ state: f.state, bright: f.bright | 0, diff: f.lastDiff, reading: Boolean(f.item), admitted: f.admitted, pc: f.pc?.connectionState }))).catch((e) => e.message), log: (await this.log()).slice(-14) }); },
    async clean() { for (const c of this.open || []) await c.close().catch(() => {}); this.open?.clear(); await worker.reload({ waitUntil: 'domcontentloaded' }); },
    async stop() { await browser.close(); mock.server.close(); site.server.close(); mock.server.closeAllConnections(); site.server.closeAllConnections(); },
  };
}

/** A fresh visitor: own cookies, own page. */
export async function visit(t, path = '/?noworker', { width = 1280, height = 860, mobile = false, sample = true } = {}) {
  const ctx = await t.browser.createBrowserContext();
  await ctx.overridePermissions(t.url, ['camera']);
  (t.open ??= new Set()).add(ctx);
  const page = await ctx.newPage();
  await page.setViewport({ width, height, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(t.url + path, { waitUntil: 'load' });
  await page.waitForFunction(() => window.SignField && document.querySelector('signfield-button'));
  if (sample) await page.evaluate(() => document.querySelector('#sample')?.click() ?? window.SampleSigner?.on());
  const P = {
    page, errors, ctx,
    panel: (fn, ...a) => page.evaluate(`(${fn})(document.querySelector('signfield-panel')?.shadowRoot, ...${JSON.stringify(a)})`),
    chip: () => P.panel((r) => r?.querySelector('.chip').textContent),
    text: () => P.panel((r) => r?.querySelector('.panel').innerText),
    open: (sel) => page.evaluate((s) => SignField.open(document.querySelector(s)), sel),
    press: async (label, ms = 12000) => {
      await P.until((r, l) => [...r.querySelectorAll('button')].some((b) => b.offsetParent && (b.textContent.trim() === l || b.textContent.trim().startsWith(l))), ms, label);
      return P.panel((r, l) => { const all = [...r.querySelectorAll('button')].filter((b) => b.offsetParent); (all.find((b) => b.textContent.trim() === l) || all.find((b) => b.textContent.trim().startsWith(l))).click(); }, label);
    },
    until: async (fn, ms = 15000, ...a) => {
      const end = Date.now() + ms * (os.loadavg()[0] > os.cpus().length ? 3 : 1); // a busy computer gets more time
      while (Date.now() < end) { if (await P.panel(fn, ...a).catch(() => false)) return true; await sleep(60); }
      throw new Error(`Timed out: ${fn} ${JSON.stringify(a)}\n--- panel ---\n${await P.text()}`);
    },
    says: (text, ms) => P.until((r, x) => r && r.querySelector('.panel').innerText.includes(x), ms, text),
    shot: (name) => page.screenshot({ path: SHOTS + name + '.png' }),
    value: (sel) => page.$eval(sel, (e) => e.value),
    done: () => { t.open.delete(ctx); return ctx.close(); },
  };
  return P;
}
