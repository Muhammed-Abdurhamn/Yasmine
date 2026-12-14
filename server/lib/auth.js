// Password hashing (scrypt), signed session cookies, and role checks. No external dependencies.
import crypto from 'node:crypto';

const WEAK = process.env.NODE_ENV === 'production' && String(process.env.SESSION_SECRET || '').length < 32;
/** Set when the deployment is missing required configuration; requests answer 503 with this message instead of failing obscurely. */
export const CONFIG_ERROR = WEAK ? 'Server not configured: set the SESSION_SECRET environment variable to a random value of at least 32 characters, then redeploy.' : null;
if (WEAK) { console.error(CONFIG_ERROR); if (!process.env.VERCEL) process.exit(1); }
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'); // development fallback: sessions reset on restart
if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET not set: using an ephemeral secret (sessions reset on restart)');

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16); const h = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$'); if (alg !== 'scrypt') return false;
  const h = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
}
const b64 = (b) => Buffer.from(b).toString('base64url');
export function signSession(userId, days = 7) {
  const body = b64(JSON.stringify({ u: userId, e: Date.now() + days * 864e5 }));
  return `${body}.${crypto.createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}
export function readSession(token) {
  const [body, sig] = String(token || '').split('.'); if (!body || !sig) return null;
  const exp = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.e > Date.now() ? p.u : null;
}
// Share-link tokens: 256-bit random, only the SHA-256 hash is stored.
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
export const ROLES = { admin: 'super_admin', pm: 'project_manager', viewer: 'internal_viewer' };
// Client links can be copied again later: the raw token is also kept encrypted (AES-256-GCM, key derived from SESSION_SECRET).
// A database copy on its own therefore cannot open any client link.
const LINK_KEY = crypto.createHash('sha256').update(`${SECRET}:share-links`).digest();
export function sealToken(t) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', LINK_KEY, iv);
  const enc = Buffer.concat([c.update(String(t), 'utf8'), c.final()]);
  return `v1.${b64(iv)}.${b64(enc)}.${b64(c.getAuthTag())}`;
}
export function openToken(s) {
  try {
    const [v, iv, enc, tag] = String(s || '').split('.'); if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', LINK_KEY, Buffer.from(iv, 'base64url')); d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; } // secret changed or value tampered with: the link must be regenerated
}
