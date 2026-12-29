// Runs SignField on your computer: node server/node.js  (add --mock to use the local stand-in, no key needed)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from './handler.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };

export async function sendFile(req, res, file) {
  const data = await readFile(file);
  const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' };
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ''); // Safari will not play video without ranges
  if (range) {
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : data.length - 1, data.length - 1);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end - start + 1 });
    return res.end(data.subarray(start, end + 1));
  }
  res.writeHead(200, { ...headers, 'Content-Length': data.length });
  res.end(data);
}

export function startServer({ port = 8787, env = process.env, publicDir = path.join(root, 'public') } = {}) {
  const handle = createHandler(env);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        const chunks = [];
        let size = 0;
        for await (const c of req) { size += c.length; if (size > 65536) { res.writeHead(413); return res.end(); } chunks.push(c); }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !k.startsWith('x-signfield') && k !== 'cf-connecting-ip') headers.set(k, v);
        headers.set('x-signfield-ip', req.socket.remoteAddress || 'local');
        const out = await handle(new Request(url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
        res.writeHead(out.status, Object.fromEntries(out.headers));
        return res.end(Buffer.from(await out.arrayBuffer()));
      }
      let file = path.normalize(path.join(publicDir, decodeURIComponent(url.pathname)));
      if (!file.startsWith(publicDir)) { res.writeHead(403); return res.end(); }
      if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
      await sendFile(req, res, file).catch(() => { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); });
    } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  return new Promise((ok) => server.listen(port, () => ok({ server, port: server.address().port })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = { ...process.env };
  const port = Number(process.env.PORT || 8787);
  if (process.argv.includes('--mock')) {
    const { startMock } = await import('../mock/server.js');
    const mock = await startMock({ port: Number(process.env.MOCK_PORT || 8788) });
    env.SIGN_SPEAK_BASE = `http://localhost:${mock.port}/v1`;
    env.SIGN_SPEAK_API_KEY = 'mock-key';
    console.log('Using the local stand-in for Sign-Speak. No key, no credits.');
  } else if (!env.SIGN_SPEAK_API_KEY) {
    console.error('Set SIGN_SPEAK_API_KEY, or run with --mock.');
    process.exit(1);
  }
  await startServer({ port, env });
  console.log(`SignField is at http://localhost:${port}`);
}
