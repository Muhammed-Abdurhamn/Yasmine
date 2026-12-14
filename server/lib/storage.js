// Storage adapter for uploaded files and generated documents.
//
//   STORAGE_DRIVER=db    (default) files are kept in the database — works on Vercel with no extra service.
//   STORAGE_DRIVER=disk  files are kept in STORAGE_DIR on the server's disk — for your own server.
//   STORAGE_DRIVER=s3    files go to any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces…):
//                        S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, optional S3_ENDPOINT (path-style).
//                        With S3, browsers upload straight to the bucket through a signed link, so the 4 MB Vercel request limit no longer applies.
//
// Every stored file gets a key with its driver as prefix ("db:12", "disk:2026/12/ab…", "s3:2026/12/ab…"), so files saved under one
// driver keep working after you switch to another. No code change is needed to move: set the variables and redeploy.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, run } from './db.js';

export const DRIVER = (process.env.STORAGE_DRIVER || 'db').toLowerCase();
const DISK_DIR = process.env.STORAGE_DIR || path.resolve('data', 'files');
const S3 = { bucket: process.env.S3_BUCKET, region: process.env.S3_REGION || 'us-east-1', key: process.env.S3_ACCESS_KEY_ID, secret: process.env.S3_SECRET_ACCESS_KEY, endpoint: (process.env.S3_ENDPOINT || '').replace(/\/$/, '') };
export const s3Ready = () => DRIVER === 's3' && !!(S3.bucket && S3.key && S3.secret);
export const storageInfo = () => ({ driver: DRIVER, direct_upload: s3Ready() });

const newKey = () => { const d = new Date(); return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomBytes(16).toString('hex')}`; };
const missing = () => Object.assign(new Error('Stored file missing'), { status: 404 });

export async function saveBlob(buf) {
  if (DRIVER === 'disk') { const k = newKey(); const f = path.join(DISK_DIR, k); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(buf)); return `disk:${k}`; }
  if (DRIVER === 's3') { if (!s3Ready()) throw new Error('S3 storage is selected but S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY are not set'); const k = newKey(); await s3('PUT', k, Buffer.from(buf)); return `s3:${k}`; }
  return `db:${(await run('INSERT INTO blobs(data) VALUES(?)', Buffer.from(buf))).id}`;
}
export async function readBlob(key) {
  key = String(key);
  if (key.startsWith('db:')) { const r = await get('SELECT data FROM blobs WHERE id=?', Number(key.slice(3))); if (!r) throw missing(); return r.data; }
  if (key.startsWith('disk:')) { const f = safeDiskPath(key.slice(5)); if (!fs.existsSync(f)) throw missing(); return fs.readFileSync(f); }
  if (key.startsWith('s3:')) { const r = await s3('GET', key.slice(3)); if (r.status === 404) throw missing(); return r.body; }
  if (!fs.existsSync(key)) throw missing(); return fs.readFileSync(key); // legacy absolute path from a disk-based install
}
export async function removeBlob(key) {
  key = String(key || '');
  if (key.startsWith('db:')) await run('DELETE FROM blobs WHERE id=?', Number(key.slice(3)));
  else if (key.startsWith('disk:')) { try { fs.unlinkSync(safeDiskPath(key.slice(5))); } catch { /* already gone */ } }
  else if (key.startsWith('s3:')) await s3('DELETE', key.slice(3)).catch(() => {});
}
function safeDiskPath(k) { const f = path.resolve(DISK_DIR, k); if (!f.startsWith(path.resolve(DISK_DIR) + path.sep)) throw missing(); return f; }

/** Direct browser upload (S3 only): a signed PUT link valid for 15 minutes, and the key to confirm afterwards. */
export function presignUpload(type = 'application/octet-stream') {
  if (!s3Ready()) return null; const k = newKey();
  return { key: `s3:${k}`, url: presign('PUT', k, 900), headers: { 'Content-Type': type } };
}
export async function blobSize(key) { if (!String(key).startsWith('s3:')) return null; const r = await s3('HEAD', key.slice(3)); return r.status === 200 ? Number(r.headers.get('content-length') || 0) : null; }

// ---- minimal AWS Signature V4 (no SDK dependency) ----
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
function target(k) {
  const pathKey = k.split('/').map(enc).join('/');
  if (S3.endpoint) { const u = new URL(S3.endpoint); return { host: u.host, base: `${u.protocol}//${u.host}`, path: `/${S3.bucket}/${pathKey}` }; }
  const host = `${S3.bucket}.s3.${S3.region}.amazonaws.com`; return { host, base: `https://${host}`, path: `/${pathKey}` };
}
function signingKey(date) { return hmac(hmac(hmac(hmac(`AWS4${S3.secret}`, date), S3.region), 's3'), 'aws4_request'); }
async function s3(method, k, body) {
  const t = target(k); const now = new Date(); const amz = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); const date = amz.slice(0, 8);
  const hash = sha(body || ''); const headers = { host: t.host, 'x-amz-content-sha256': hash, 'x-amz-date': amz };
  const names = Object.keys(headers).sort(); const canon = [method, t.path, '', names.map((n) => `${n}:${headers[n]}\n`).join(''), names.join(';'), hash].join('\n');
  const scope = `${date}/${S3.region}/s3/aws4_request`; const sts = ['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n');
  const sig = hmac(signingKey(date), sts).toString('hex');
  const res = await fetch(t.base + t.path, { method, body: method === 'PUT' ? body : undefined, headers: { ...headers, Authorization: `AWS4-HMAC-SHA256 Credential=${S3.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` } });
  if (method === 'GET') return { status: res.status, body: res.ok ? Buffer.from(await res.arrayBuffer()) : null };
  if (!res.ok && res.status !== 404 && method !== 'HEAD') throw new Error(`S3 ${method} failed: ${res.status}`);
  return { status: res.status, headers: res.headers };
}
function presign(method, k, expires) {
  const t = target(k); const amz = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); const date = amz.slice(0, 8); const scope = `${date}/${S3.region}/s3/aws4_request`;
  const q = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${S3.key}/${scope}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'host' };
  const qs = Object.keys(q).sort().map((n) => `${enc(n)}=${enc(q[n])}`).join('&');
  const canon = [method, t.path, qs, `host:${t.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const sig = hmac(signingKey(date), ['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n')).toString('hex');
  return `${t.base}${t.path}?${qs}&X-Amz-Signature=${sig}`;
}
