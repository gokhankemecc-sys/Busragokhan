// Cloudflare Workers girişi: /api ve /uploads isteklerini işler, gerisi public/ klasöründen sunulur
import { handle } from './app.js';
export default {
  async fetch(req, env) {
    const p = new URL(req.url).pathname;
    if (p.startsWith('/api/') || p.startsWith('/uploads/')) return handle(req, env);
    return env.ASSETS.fetch(req);
  }
};
