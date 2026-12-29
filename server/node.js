// Runs SignField on your computer: node server/node.js  (add --mock to use the local stand-in, no key needed)
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendFile } from './files.js';
import { createHandler } from './handler.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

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
