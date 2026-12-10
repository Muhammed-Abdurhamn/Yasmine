// PostgreSQL data layer.
//  • Production (Vercel/any host): DATABASE_URL → a hosted Postgres such as Neon (node-postgres pool).
//  • Local development and tests: no DATABASE_URL → PGlite (real Postgres compiled to WASM, runs in-process; data in DATA_DIR/pgdata).
// SQL in the app is written with `?` placeholders; they are converted to $1..$n here. Every call is async.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';
import { hashPassword } from './auth.js';
import { DEFAULT_MANIFEST } from './xlsxTemplate.js';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
export const ASSET_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data'); // files bundled with the code
const NO_ID = new Set(['project_members', 'settings']);
const als = new AsyncLocalStorage(); const boot = new AsyncLocalStorage(); // boot: queries made by init() itself must not wait for init()
let driver = null; let ready = null;

async function connect() {
  if (process.env.DATABASE_URL || process.env.POSTGRES_URL) {
    const { default: pg } = await import('pg');
    pg.types.setTypeParser(20, (v) => parseInt(v, 10)); pg.types.setTypeParser(1700, (v) => parseFloat(v));
    const cs = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    const pool = new pg.Pool({ connectionString: cs, max: Number(process.env.PG_POOL_MAX || 5), idleTimeoutMillis: 10000, ssl: /localhost|127\.0\.0\.1/.test(cs) ? false : { rejectUnauthorized: false } });
    return {
      kind: 'postgres', query: (sql, p) => pool.query(sql, p).then((r) => ({ rows: r.rows, count: r.rowCount })),
      async transaction(fn, iso) { const c = await pool.connect(); try { await c.query(iso ? `BEGIN ISOLATION LEVEL ${iso}` : 'BEGIN'); const conn = { query: (s, p) => c.query(s, p).then((r) => ({ rows: r.rows, count: r.rowCount })) }; const r = await als.run(conn, fn); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); } },
      exec: (sql) => pool.query(sql), close: () => pool.end(),
    };
  }
  if (process.env.VERCEL) throw Object.assign(new Error('Database not configured: connect a Postgres database (Vercel → Storage → Neon) so DATABASE_URL is set, then redeploy.'), { status: 503 });
  const PGLITE = '@electric-sql/pglite'; // variable specifier: serverless bundlers must not pull PGlite in
  const { PGlite } = await import(PGLITE);
  const dir = process.env.PGLITE_DIR || (process.env.NODE_ENV === 'test' ? 'memory://' : path.join(DATA_DIR, 'pgdata'));
  if (!dir.startsWith('memory://')) fs.mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir); await lite.waitReady;
  const wrap = (c) => ({ query: (s, p) => c.query(s, p).then((r) => ({ rows: r.rows, count: r.affectedRows ?? r.rows.length })) });
  return { kind: 'pglite', ...wrap(lite), exec: (sql) => lite.exec(sql), transaction: (fn) => lite.transaction((t) => als.run(wrap(t), fn)), close: () => lite.close() };
}

const toPg = (sql) => { let i = 0; return sql.replace(/'(?:[^']|'')*'|\?/g, (m) => (m === '?' ? `$${++i}` : m)); };
const param = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
const fixRow = (r) => { for (const k in r) { const v = r[k]; if (typeof v === 'bigint') r[k] = Number(v); else if (v instanceof Uint8Array && !Buffer.isBuffer(v)) r[k] = Buffer.from(v.buffer, v.byteOffset, v.byteLength); } return r; };
async function q(sql, params) {
  if (!boot.getStore()) { if (!ready) init(); await ready; }
  const c = als.getStore() || driver; const r = await c.query(toPg(sql), params.map(param)); r.rows.forEach(fixRow); return r;
}
export const all = async (sql, ...p) => (await q(sql, p)).rows;
export const get = async (sql, ...p) => (await q(sql, p)).rows[0];
export async function run(sql, ...p) {
  let s = sql.trim(); const ins = /^insert\s+into\s+(\w+)/i.exec(s);
  if (ins && !NO_ID.has(ins[1].toLowerCase()) && !/\breturning\b/i.test(s)) s += ' RETURNING id';
  const r = await q(s, p); return { id: r.rows[0]?.id, changes: r.count };
}
/** Run fn atomically. Inside fn, all/get/run automatically use the transaction's connection. Nested calls join the outer transaction. */
export async function tx(fn) { if (!boot.getStore()) { if (!ready) init(); await ready; } if (als.getStore()) return fn(); return driver.transaction(fn); }
/**
 * Run a whole request atomically at SERIALIZABLE isolation, retrying on write conflicts (40001) and deadlocks (40P01).
 * This prevents lost updates when two people save the same record at the same moment.
 */
export async function serializable(fn, attempts = 6) {
  if (!boot.getStore()) { if (!ready) init(); await ready; }
  if (als.getStore()) return fn();
  for (let i = 1; ; i++) {
    try { return await driver.transaction(fn, 'SERIALIZABLE'); }
    catch (e) { if (!['40001', '40P01'].includes(e?.code) || i >= attempts) throw e; await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * i)); }
  }
}
export const json = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
export const dbKind = () => driver?.kind;
export async function closeDb() { if (driver) await driver.close(); driver = null; ready = null; }

const NOW = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('super_admin','project_manager','internal_viewer')),
  password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS clients(id SERIAL PRIMARY KEY, name TEXT NOT NULL, code TEXT, industry TEXT, contact_name TEXT, contact_email TEXT, contact_phone TEXT,
  notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS statuses(id SERIAL PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN('project','phase','milestone','task')), name TEXT NOT NULL, color TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'active' CHECK(category IN('not_started','active','on_hold','done','cancelled')), sort_order INTEGER NOT NULL DEFAULT 0, is_default INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS calendars(id SERIAL PRIMARY KEY, name TEXT NOT NULL, weekend TEXT NOT NULL DEFAULT '[5,6]', holidays TEXT NOT NULL DEFAULT '[]', is_default INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS projects(id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), pm_id INTEGER REFERENCES users(id), name TEXT NOT NULL, description TEXT,
  kickoff_date TEXT, planned_start TEXT, planned_end TEXT, expected_completion TEXT, status_id INTEGER REFERENCES statuses(id), calendar_id INTEGER REFERENCES calendars(id),
  note TEXT, status_date TEXT, archived INTEGER NOT NULL DEFAULT 0, is_template INTEGER NOT NULL DEFAULT 0, source_project_id INTEGER, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS project_members(project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(project_id,user_id));
CREATE TABLE IF NOT EXISTS phases(id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, subtitle TEXT,
  sort_order DOUBLE PRECISION NOT NULL DEFAULT 0, status_id INTEGER REFERENCES statuses(id));
CREATE TABLE IF NOT EXISTS tasks(id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, phase_id INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'task' CHECK(kind IN('task','milestone')), name TEXT NOT NULL, description TEXT, sort_order DOUBLE PRECISION NOT NULL DEFAULT 0,
  planned_start TEXT, planned_end TEXT, duration INTEGER, actual_start TEXT, actual_end TEXT, actual_progress DOUBLE PRECISION NOT NULL DEFAULT 0, weight DOUBLE PRECISION,
  status_id INTEGER REFERENCES statuses(id), owner_id INTEGER REFERENCES users(id), owner_name TEXT,
  responsible_party TEXT NOT NULL DEFAULT 'trendlix' CHECK(responsible_party IN('trendlix','client','third_party','joint')), client_visible INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS dependencies(id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  predecessor_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, successor_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'FS' CHECK(type IN('FS','SS','FF')), lag INTEGER NOT NULL DEFAULT 0,
  responsible_party TEXT NOT NULL DEFAULT 'trendlix' CHECK(responsible_party IN('trendlix','client','third_party','joint')),
  third_party_name TEXT, dependency_type TEXT, dep_status TEXT NOT NULL DEFAULT 'pending', note TEXT, client_visible INTEGER NOT NULL DEFAULT 0, UNIQUE(predecessor_id,successor_id));
CREATE TABLE IF NOT EXISTS project_updates(id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, body TEXT NOT NULL,
  client_visible INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS share_links(id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, label TEXT, token_hash TEXT UNIQUE NOT NULL,
  token_hint TEXT, visibility TEXT NOT NULL DEFAULT '{}', expires_at TEXT, revoked_at TEXT, last_viewed_at TEXT, created_by INTEGER, created_at TEXT DEFAULT ${NOW});
-- Binary content (uploads, templates, imports) lives in the database, so the app needs no disk: works on serverless hosts.
CREATE TABLE IF NOT EXISTS blobs(id SERIAL PRIMARY KEY, data BYTEA NOT NULL, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS files(id SERIAL PRIMARY KEY, owner_type TEXT NOT NULL, owner_id INTEGER, name TEXT NOT NULL, path TEXT NOT NULL, size INTEGER, mime TEXT,
  client_visible INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS excel_templates(id SERIAL PRIMARY KEY, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, path TEXT NOT NULL,
  manifest TEXT NOT NULL, sha256 TEXT, is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS meetings(id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, meeting_at TEXT NOT NULL, location TEXT, official_rev_id INTEGER, created_by INTEGER, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS meeting_revisions(id SERIAL PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, rev_no INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN('draft','final','superseded')), kind TEXT NOT NULL DEFAULT 'initial' CHECK(kind IN('initial','rewrite','revision')),
  based_on INTEGER, title TEXT, meeting_at TEXT, data TEXT NOT NULL DEFAULT '{}', content_html TEXT NOT NULL DEFAULT '', content_text TEXT NOT NULL DEFAULT '',
  created_by INTEGER, created_at TEXT DEFAULT ${NOW}, finalized_at TEXT, finalized_by INTEGER, UNIQUE(meeting_id,rev_no));
CREATE TABLE IF NOT EXISTS mom_templates(id SERIAL PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT ${NOW});
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS project_approvals(id SERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL, approved_by TEXT NOT NULL, approved_on TEXT NOT NULL, method TEXT NOT NULL DEFAULT 'email' CHECK(method IN('email','meeting','phone','signed_document','message','other')),
  reference TEXT, note TEXT, client_visible INTEGER NOT NULL DEFAULT 0, recorded_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT ${NOW});
-- Private Notes & To-Dos: every row belongs to exactly one user; no role (including Super Admin) can read another user's rows.
CREATE TABLE IF NOT EXISTS notes(id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, content_html TEXT NOT NULL DEFAULT '', content_text TEXT NOT NULL DEFAULT '', category TEXT, priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN('high','medium','low')),
  color TEXT NOT NULL DEFAULT 'violet', pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS todos(id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT, due_date TEXT, priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN('high','medium','low')), done INTEGER NOT NULL DEFAULT 0, completed_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE OR REPLACE FUNCTION tx_owner_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'record owner cannot change'; END IF; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS notes_owner_immutable ON notes; CREATE TRIGGER notes_owner_immutable BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION tx_owner_immutable();
DROP TRIGGER IF EXISTS todos_owner_immutable ON todos; CREATE TRIGGER todos_owner_immutable BEFORE UPDATE ON todos FOR EACH ROW EXECUTE FUNCTION tx_owner_immutable();
CREATE INDEX IF NOT EXISTS ix_notes_user ON notes(user_id, pinned, updated_at);
CREATE INDEX IF NOT EXISTS ix_todos_user ON todos(user_id, done, due_date);
CREATE INDEX IF NOT EXISTS ix_approvals_project ON project_approvals(project_id, approved_on);
CREATE INDEX IF NOT EXISTS ix_tasks_project ON tasks(project_id, sort_order);
CREATE INDEX IF NOT EXISTS ix_projects_client ON projects(client_id);
CREATE INDEX IF NOT EXISTS ix_meetings_client ON meetings(client_id, meeting_at);
CREATE INDEX IF NOT EXISTS ix_files_owner ON files(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS ix_revisions_meeting ON meeting_revisions(meeting_id, rev_no);
`;
const SCHEMA_VERSION = '2';

export const getSetting = async (k, d) => json((await get('SELECT value FROM settings WHERE key=?', k))?.value, d);
export const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));

/** Connect, create/upgrade the schema and seed defaults. Safe to call many times (serverless cold starts); concurrent callers share one promise. */
export function init() {
  if (ready) return ready;
  ready = boot.run(true, async () => {
    driver = await connect();
    const ver = await driver.query("SELECT value FROM settings WHERE key='schema_version'").then((r) => r.rows[0]?.value, () => null);
    if (ver !== JSON.stringify(SCHEMA_VERSION)) await driver.exec(`BEGIN; SELECT pg_advisory_xact_lock(727001);\n${SCHEMA}\nCOMMIT;`); // one cold start migrates at a time
    await seed();
    if (ver !== JSON.stringify(SCHEMA_VERSION)) await setSetting('schema_version', SCHEMA_VERSION);
  });
  ready.catch(() => { ready = null; });
  return ready;
}

// ---- seed (first run only) ----
export async function seed() {
  await tx(async () => {
    await get('SELECT pg_advisory_xact_lock(727002)');
    if (!(await get('SELECT 1 FROM users LIMIT 1'))) {
      const email = process.env.ADMIN_EMAIL || 'admin@trendlix.local';
      const pw = process.env.ADMIN_PASSWORD || 'ChangeMe!2026';
      await run('INSERT INTO users(email,name,role,password_hash) VALUES(?,?,?,?)', email.trim().toLowerCase(), process.env.ADMIN_NAME || 'Administrator', 'super_admin', hashPassword(pw));
      console.log(`Seeded super admin: ${email} (change the password after first login)`);
    }
    if (!(await get('SELECT 1 FROM calendars LIMIT 1'))) await run("INSERT INTO calendars(name,weekend,holidays,is_default) VALUES('Sun–Thu working week','[5,6]','[]',1)");
    if (!(await get('SELECT 1 FROM statuses LIMIT 1'))) {
      const base = [['Not Started', '#737373', 'not_started', 1], ['In Progress', '#8B5CF6', 'active', 0], ['On Hold', '#60A5FA', 'on_hold', 0], ['Completed', '#22C55E', 'done', 0], ['Cancelled', '#555555', 'cancelled', 0]];
      for (const scope of ['project', 'phase', 'milestone', 'task']) for (const [i, [n, c, cat, def]] of base.entries()) await run('INSERT INTO statuses(scope,name,color,category,sort_order,is_default) VALUES(?,?,?,?,?,?)', scope, n, c, cat, i, def);
    }
    if (!(await getSetting('thresholds'))) await setSetting('thresholds', { atRisk: 0.1, delayed: 0.25 });
    const tpl = path.join(ASSET_DIR, 'default-template.xlsx');
    if (!(await get('SELECT 1 FROM excel_templates WHERE is_default=1')) && fs.existsSync(tpl)) {
      const blob = await run('INSERT INTO blobs(data) VALUES(?)', fs.readFileSync(tpl));
      await run('INSERT INTO excel_templates(name,path,manifest,is_default) VALUES(?,?,?,1)', 'Trendlix Gantt (reference)', `db:${blob.id}`, JSON.stringify(DEFAULT_MANIFEST));
    }
  });
}

// Array helpers for async predicates/mappers (reads run concurrently; use for…of for ordered writes).
export const filterAsync = async (arr, fn) => { const keep = await Promise.all(arr.map(fn)); return arr.filter((_, i) => keep[i]); };
export const mapAsync = (arr, fn) => Promise.all(arr.map(fn));

// ---- binary storage (in the database: no disk needed on serverless hosts). Keys look like "db:<id>". ----
export async function saveBlob(buf) { return `db:${(await run('INSERT INTO blobs(data) VALUES(?)', Buffer.from(buf))).id}`; }
export async function readBlob(key) {
  if (String(key).startsWith('db:')) { const r = await get('SELECT data FROM blobs WHERE id=?', Number(key.slice(3))); if (!r) throw Object.assign(new Error('Stored file missing'), { status: 404 }); return r.data; }
  return fs.readFileSync(key); // legacy path from a disk-based install
}
export async function removeBlob(key) { if (String(key).startsWith('db:')) await run('DELETE FROM blobs WHERE id=?', Number(key.slice(3))); }
