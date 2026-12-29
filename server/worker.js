// Cloudflare Workers entry. Static files come from the ASSETS binding (see wrangler.toml).
import { createHandler, kvStore, memoryStore } from './handler.js';

// Safari plays a video only from a server that can send a part of it. Workers' static files cannot, so cut it here.
async function part(request, whole) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!range || whole.status !== 200) return whole;
  const data = await whole.arrayBuffer();
  const start = Number(range[1]);
  const end = Math.min(range[2] ? Number(range[2]) : data.byteLength - 1, data.byteLength - 1);
  const headers = new Headers(whole.headers);
  headers.delete('content-length');
  headers.set('Accept-Ranges', 'bytes');
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${data.byteLength}` } });
  headers.set('Content-Range', `bytes ${start}-${end}/${data.byteLength}`);
  return new Response(data.slice(start, end + 1), { status: 206, headers });
}

let handler;
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      handler ??= createHandler(env, { store: env.LIMITS ? kvStore(env.LIMITS) : memoryStore() });
      return handler(request);
    }
    return part(request, await env.ASSETS.fetch(request));
  },
};
