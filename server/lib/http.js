// Tiny HTTP framework: router, JSON/raw bodies, cookies, static files, security headers, rate limiting.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const bad = (m) => new HttpError(400, m), forbidden = (m = 'Forbidden') => new HttpError(403, m), notFound = (m = 'Not found') => new HttpError(404, m);

const routes = [];
export const route = (method, pattern, handler, opts = {}) => {
  const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, opts });
};
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

export const parseCookies = (h = '') => Object.fromEntries(h.split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
async function readBody(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new HttpError(413, 'Payload too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}
const hits = new Map();
export function rateLimit(key, max, windowMs) {
  const now = Date.now(); const a = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (a.length >= max) throw new HttpError(429, 'Too many requests'); a.push(now); hits.set(key, a);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
}
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
};

export function createServer({ authenticate, staticDir, allowedOrigins = [] }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
    const send = (status, body, headers = {}) => { res.writeHead(status, { ...SECURITY_HEADERS, ...headers }); res.end(body); };
    try {
      if (url.pathname.startsWith('/api/')) {
        const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
        if (!r) throw notFound('Unknown endpoint');
        const m = r.re.exec(url.pathname); const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        if (req.method !== 'GET' && req.method !== 'HEAD') { // CSRF: cookie sessions + same-origin check on every mutation
          const origin = req.headers.origin; const host = req.headers.host;
          if (origin && new URL(origin).host !== host && !allowedOrigins.includes(origin)) throw forbidden('Cross-origin request blocked');
        }
        const ctx = { req, res, url, params, query: Object.fromEntries(url.searchParams), ip, cookies: parseCookies(req.headers.cookie), user: null, body: null, raw: null,
          setCookie: (v) => res.setHeader('Set-Cookie', v), headers: {} };
        if (!r.opts.public) { ctx.user = authenticate(ctx); if (!ctx.user) throw new HttpError(401, 'Authentication required'); }
        if (r.opts.raw) ctx.raw = await readBody(req, r.opts.limit || 30e6);
        else if (req.method !== 'GET' && req.method !== 'DELETE') { const b = await readBody(req, 5e6); ctx.body = b.length ? JSON.parse(b.toString()) : {}; }
        const out = await r.handler(ctx);
        if (res.writableEnded) return;
        if (out && out.__file) return send(200, out.buffer, { 'Content-Type': out.type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}`, 'Cache-Control': 'no-store' });
        return send(200, JSON.stringify(out ?? { ok: true }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...ctx.headers });
      }
      // static client build (SPA fallback)
      if (!staticDir) throw notFound();
      let f = path.join(staticDir, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
      if (!f.startsWith(staticDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(staticDir, 'index.html');
      send(200, fs.readFileSync(f), { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': f.endsWith('index.html') ? 'no-store' : 'public, max-age=3600' });
    } catch (e) {
      const status = e.status || (e instanceof SyntaxError ? 400 : 500);
      if (status >= 500) console.error(e);
      send(status, JSON.stringify({ error: status >= 500 ? 'Internal server error' : e.message }), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    }
  });
}
