// Vercel serverless entry: every /api/* request is routed here (see vercel.json) and handled by the same code as the standalone server.
import { createHandler } from '../server/lib/http.js';
import { init, serializable } from '../server/lib/db.js';
import { CONFIG_ERROR } from '../server/lib/auth.js';
import { authenticate } from '../server/routes/core.js';
import '../server/routes/projects.js';
import '../server/routes/meetings.js';
import '../server/routes/notes.js';
import '../server/routes/admin.js';
import '../server/routes/client.js';
import '../server/routes/collab.js';

const handle = createHandler({ authenticate, ready: init, atomic: serializable, configError: CONFIG_ERROR, allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean) });

export default function handler(req, res) {
  // The rewrite passes the original path as ?__path=… — restore it so the router sees /api/<path>.
  const u = new URL(req.url, 'http://x'); const p = u.searchParams.get('__path');
  if (p !== null) { u.searchParams.delete('__path'); const qs = u.searchParams.toString(); req.url = `/api/${p.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`; }
  return handle(req, res);
}
