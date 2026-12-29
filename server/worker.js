// Cloudflare Workers entry. Static files come from the ASSETS binding (see wrangler.toml).
import { createHandler, kvStore, memoryStore } from './handler.js';

let handler;
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      handler ??= createHandler(env, { store: env.LIMITS ? kvStore(env.LIMITS) : memoryStore() });
      return handler(request);
    }
    return env.ASSETS.fetch(request);
  },
};
