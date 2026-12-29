// Builds the film from the takes, the voice and edit.js.
//   node film/cut.mjs                       film/signfield-demo.mp4, thumb.jpg, captions.srt
//   node film/cut.mjs sound                 only the voice again, on the picture that is there
//   node film/cut.mjs sheet OUT.jpg [every] [from] [to]    a contact sheet instead (COLS=5)
// The film is a page (film.html) that draws any moment you ask for. Each frame is a screenshot sent straight to ffmpeg.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { CHROME } from '../test/lib.mjs';
const here = import.meta.dirname, root = path.join(here, '..'), FPS = 30;
const work = process.env.WORK || path.join(here, 'takes', 'work'); fs.mkdirSync(work, { recursive: true });
const sheet = process.argv[2] === 'sheet', thumbOnly = process.argv[2] === 'thumb', soundOnly = process.argv[2] === 'sound', ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);

// 1. Every take as pictures, 30 a second. Nothing is sped up: a picture stays until the next one was really shown.
const takes = {};
for (const t of ['main', 'friday', 'contact', 'error', 'phone', 'library']) {
  const src = path.join(here, 'takes', t + '.webm'), dir = path.join(work, t), stamp = path.join(dir, 'done');
  if (!fs.existsSync(stamp) || fs.statSync(stamp).mtimeMs < fs.statSync(src).mtimeMs) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); ff('-i', src, '-vf', `fps=30:start_time=0,scale=${t === 'phone' ? '780:1688' : '2560:1440'}:in_color_matrix=bt709:in_range=tv:out_color_matrix=bt601:out_range=pc,format=yuvj420p`, '-q:v', '2', path.join(dir, '%05d.jpg')); fs.writeFileSync(stamp, ''); console.log(t, 'unpacked'); }
  takes[t] = { n: fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).length };
}

const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.css': 'text/css', '.mp4': 'video/mp4' };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/plain') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(fs.readFileSync(root + '/public/index.html', 'utf8').replace('<script src="signfield.js"></script>', '').replace('<head>', '<head><base href="/public/">')); }
  const f = u.startsWith('/work/') ? path.join(work, u.slice(6)) : path.join(root, u);
  if (!f.startsWith(work) && !f.startsWith(root)) return r.writeHead(403).end();
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signfield-cut-'));
const b = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: tmp + '/p', protocolTimeout: 600000, args: ['--hide-scrollbars', '--force-color-profile=srgb'] });
let code = 0;
try {
  const p = await b.newPage(); p.on('pageerror', (e) => { console.log('PAGE ERROR', e.stack || e); code = 1; });
  // 2. The opening stills: the form without the one line, and with it.
  await p.setViewport({ width: 1280, height: 720, deviceScaleFactor: 3 });
  for (const [name, url] of [['plain', '/plain'], ['with', '/public/index.html']]) {
    await p.goto(base + url, { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await new Promise((r) => setTimeout(r, 700));
    await p.evaluate(() => document.querySelector('#form').scrollIntoView({ block: 'start' })); await new Promise((r) => setTimeout(r, 300));
    await p.screenshot({ path: `${work}/${name}.jpg`, type: 'jpeg', quality: 96 });
  }
  takes.buttons = await p.evaluate(() => [...document.querySelectorAll('signfield-button')].map((h) => h.shadowRoot.querySelector('button').getBoundingClientRect()).filter((r) => r.top < 720).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
  takes.caret = await p.evaluate(() => { const r = document.querySelector('#problem').getBoundingClientRect(); return { x: r.x + 2, y: r.y + 9, h: 26 }; });
  fs.writeFileSync(work + '/takes.json', JSON.stringify(takes));

  await p.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await p.goto(base + '/film/film.html'); await p.waitForFunction('window.ready');
  const total = await p.evaluate('TOTAL'), cues = await p.evaluate('CUES'), tick = (t) => p.evaluate((t) => tick(t), t), N = Math.round(total * FPS);
  if (sheet) {
    const every = +(process.argv[4] || 3), from = +(process.argv[5] || 0), to = Math.min(total - .04, +(process.argv[6] || total)), cols = +(process.env.COLS || 4); let k = 0;
    for (let t = from; t <= to; t += every) { await tick(t); fs.writeFileSync(`${tmp}/s${String(k++).padStart(4, '0')}.jpg`, await p.screenshot({ type: 'jpeg', quality: 88 })); }
    ff('-start_number', '0', '-i', tmp + '/s%04d.jpg', '-vf', `scale=${Math.floor(2000 / cols / 2) * 2}:-2,tile=${cols}x${Math.ceil(k / cols)}:padding=4`, '-frames:v', '1', '-q:v', '3', process.argv[3]); console.log(k, 'pictures of', total.toFixed(2), 's');
  } else {
    if (!thumbOnly) {
      // 3. Captions as a file too, for players that can show them.
      const clock = (t) => { const ms = Math.round(t * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
      fs.writeFileSync(here + '/captions.srt', cues.map((c, i) => `${i + 1}\n${clock(c.start)} --> ${clock(c.end)}\n${c.text}\n`).join('\n'));
      // 4. The voice. Each caption's piece of speech goes to its own moment.
      for (const [i, c] of cues.entries()) if (cues[i + 1] && c.start + c.voice > cues[i + 1].start + .02) console.log('VOICE OVERLAP', c.text, (c.start + c.voice - cues[i + 1].start).toFixed(2));
      const files = [...new Set(cues.map((c) => c.key))], args = files.flatMap((k) => ['-i', `${here}/voice/${k}.wav`]);
      const graph = cues.map((c, i) => `[${files.indexOf(c.key)}:a]atrim=${c.from}:${c.to},asetpts=PTS-STARTPTS,afade=t=in:d=0.015,afade=t=out:st=${Math.max(0, c.voice - .03).toFixed(3)}:d=0.03,aresample=48000,adelay=${Math.round(c.start * 1000)}:all=1[a${i}]`).join(';') + ';' + cues.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${cues.length}:normalize=0,highpass=f=70,apad,atrim=0:${total}[v]`;
      ff(...args, '-filter_complex', graph, '-map', '[v]', '-ac', '2', tmp + '/v.wav');
      const loud = (f, af) => { const s = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', f, '-af', af + ',ebur128=peak=true', '-f', 'null', '-']).stderr.toString().split('Summary:').pop(); return { I: +s.match(/I:\s+(-?[\d.]+)/)[1], TP: +s.match(/Peak:\s+(-?[\d.]+)/)[1] }; };
      const gain = -16 - loud(tmp + '/v.wav', 'anull').I, chain = `volume=${gain.toFixed(2)}dB,alimiter=limit=0.8:attack=3:release=80:level=false`;
      if (soundOnly) { ff('-i', here + '/signfield-demo.mp4', '-i', tmp + '/v.wav', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', chain, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', tmp + '/film.mp4'); fs.copyFileSync(tmp + '/film.mp4', here + '/signfield-demo.mp4'); console.log('new sound, loudness', loud(here + '/signfield-demo.mp4', 'anull')); } else {
      // 5. The picture.
      const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-i', tmp + '/v.wav', '-vf', 'scale=in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p', '-af', chain, '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-g', '60', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', String(N / FPS), tmp + '/film.mp4'], { stdio: ['pipe', 'inherit', 'inherit'] });
      const done = new Promise((r) => enc.on('close', r)), t0 = Date.now();
      for (let f = 0; f < N; f++) { await tick(f / FPS + 1e-4); if (!enc.stdin.write(await p.screenshot({ type: 'jpeg', quality: 95, optimizeForSpeed: true }))) await new Promise((r) => enc.stdin.once('drain', r)); if (f % 450 === 449) console.log((f + 1) / FPS, 's drawn in', Math.round((Date.now() - t0) / 1000), 's'); }
      enc.stdin.end(); if (await done) throw Error('ffmpeg failed');
      fs.copyFileSync(tmp + '/film.mp4', here + '/signfield-demo.mp4');
      console.log(total.toFixed(2), 's, loudness', loud(here + '/signfield-demo.mp4', 'anull'));
      }
    }
    await p.evaluate(() => thumb()); fs.writeFileSync(tmp + '/t.jpg', await p.screenshot({ type: 'jpeg', quality: 97 })); ff('-i', tmp + '/t.jpg', '-vf', 'scale=1280:720:flags=lanczos', '-q:v', '2', here + '/thumb.jpg');
  }
} catch (e) { console.log(e.stack); code = 1; } finally { await b.close(); srv.close(); srv.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(code); }
