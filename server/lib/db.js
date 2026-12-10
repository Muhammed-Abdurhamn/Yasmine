// SQLite (WAL) via Node's built-in node:sqlite. Single file => trivial backups; schema is plain SQL and portable to Postgres.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.js';
import { DEFAULT_MANIFEST } from './xlsxTemplate.js';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
export const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'trendlix.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const get = (sql, ...p) => db.prepare(sql).get(...p);
export const run = (sql, ...p) => { const r = db.prepare(sql).run(...p); return { id: Number(r.lastInsertRowid), changes: r.changes }; };
export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export const json = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('super_admin','project_manager','internal_viewer')),
  password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS clients(id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT, industry TEXT, contact_name TEXT, contact_email TEXT, contact_phone TEXT,
  notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS statuses(id INTEGER PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN('project','phase','milestone','task')), name TEXT NOT NULL, color TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'active' CHECK(category IN('not_started','active','on_hold','done','cancelled')), sort_order INTEGER NOT NULL DEFAULT 0, is_default INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS calendars(id INTEGER PRIMARY KEY, name TEXT NOT NULL, weekend TEXT NOT NULL DEFAULT '[5,6]', holidays TEXT NOT NULL DEFAULT '[]', is_default INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), pm_id INTEGER REFERENCES users(id), name TEXT NOT NULL, description TEXT,
  kickoff_date TEXT, planned_start TEXT, planned_end TEXT, expected_completion TEXT, status_id INTEGER REFERENCES statuses(id), calendar_id INTEGER REFERENCES calendars(id),
  note TEXT, status_date TEXT, archived INTEGER NOT NULL DEFAULT 0, is_template INTEGER NOT NULL DEFAULT 0, source_project_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS project_members(project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(project_id,user_id));
CREATE TABLE IF NOT EXISTS phases(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, subtitle TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0, status_id INTEGER REFERENCES statuses(id));
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, phase_id INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'task' CHECK(kind IN('task','milestone')), name TEXT NOT NULL, description TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
  planned_start TEXT, planned_end TEXT, duration INTEGER, actual_start TEXT, actual_end TEXT, actual_progress REAL NOT NULL DEFAULT 0, weight REAL,
  status_id INTEGER REFERENCES statuses(id), owner_id INTEGER REFERENCES users(id), owner_name TEXT,
  responsible_party TEXT NOT NULL DEFAULT 'trendlix' CHECK(responsible_party IN('trendlix','client','third_party','joint')), client_visible INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS dependencies(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  predecessor_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, successor_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'FS' CHECK(type IN('FS','SS','FF')), lag INTEGER NOT NULL DEFAULT 0,
  responsible_party TEXT NOT NULL DEFAULT 'trendlix' CHECK(responsible_party IN('trendlix','client','third_party','joint')),
  third_party_name TEXT, dependency_type TEXT, dep_status TEXT NOT NULL DEFAULT 'pending', note TEXT, client_visible INTEGER NOT NULL DEFAULT 0, UNIQUE(predecessor_id,successor_id));
CREATE TABLE IF NOT EXISTS project_updates(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, body TEXT NOT NULL,
  client_visible INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS share_links(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, label TEXT, token_hash TEXT UNIQUE NOT NULL,
  token_hint TEXT, visibility TEXT NOT NULL DEFAULT '{}', expires_at TEXT, revoked_at TEXT, last_viewed_at TEXT, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, owner_type TEXT NOT NULL, owner_id INTEGER, name TEXT NOT NULL, path TEXT NOT NULL, size INTEGER, mime TEXT,
  client_visible INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS excel_templates(id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, path TEXT NOT NULL,
  manifest TEXT NOT NULL, sha256 TEXT, is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS meetings(id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id), project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, meeting_at TEXT NOT NULL, location TEXT, official_rev_id INTEGER, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS meeting_revisions(id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, rev_no INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN('draft','final','superseded')), kind TEXT NOT NULL DEFAULT 'initial' CHECK(kind IN('initial','rewrite','revision')),
  based_on INTEGER, title TEXT, meeting_at TEXT, data TEXT NOT NULL DEFAULT '{}', content_html TEXT NOT NULL DEFAULT '', content_text TEXT NOT NULL DEFAULT '',
  created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP, finalized_at TEXT, finalized_by INTEGER, UNIQUE(meeting_id,rev_no));
CREATE TABLE IF NOT EXISTS mom_templates(id INTEGER PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS project_approvals(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL, approved_by TEXT NOT NULL, approved_on TEXT NOT NULL, method TEXT NOT NULL DEFAULT 'email' CHECK(method IN('email','meeting','phone','signed_document','message','other')),
  reference TEXT, note TEXT, client_visible INTEGER NOT NULL DEFAULT 0, recorded_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
-- Private Notes & To-Dos: every row belongs to exactly one user; no role (including Super Admin) can read another user's rows.
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, content_html TEXT NOT NULL DEFAULT '', content_text TEXT NOT NULL DEFAULT '', category TEXT, priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN('high','medium','low')),
  color TEXT NOT NULL DEFAULT 'violet', pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS todos(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT, due_date TEXT, priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN('high','medium','low')), done INTEGER NOT NULL DEFAULT 0, completed_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS notes_owner_immutable BEFORE UPDATE OF user_id ON notes BEGIN SELECT RAISE(ABORT, 'note owner cannot change'); END;
CREATE TRIGGER IF NOT EXISTS todos_owner_immutable BEFORE UPDATE OF user_id ON todos BEGIN SELECT RAISE(ABORT, 'to-do owner cannot change'); END;
CREATE INDEX IF NOT EXISTS ix_notes_user ON notes(user_id, pinned, updated_at);
CREATE INDEX IF NOT EXISTS ix_todos_user ON todos(user_id, done, due_date);
CREATE INDEX IF NOT EXISTS ix_approvals_project ON project_approvals(project_id, approved_on);
CREATE INDEX IF NOT EXISTS ix_tasks_project ON tasks(project_id, sort_order);
CREATE INDEX IF NOT EXISTS ix_projects_client ON projects(client_id);
CREATE INDEX IF NOT EXISTS ix_meetings_client ON meetings(client_id, meeting_at);
`);

export const getSetting = (k, d) => json(get('SELECT value FROM settings WHERE key=?', k)?.value, d);
export const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));

// ---- seed (first run only) ----
export function seed() {
  if (!get('SELECT 1 FROM users LIMIT 1')) {
    const email = process.env.ADMIN_EMAIL || 'admin@trendlix.local';
    const pw = process.env.ADMIN_PASSWORD || 'ChangeMe!2026';
    run('INSERT INTO users(email,name,role,password_hash) VALUES(?,?,?,?)', email.trim().toLowerCase(), process.env.ADMIN_NAME || 'Administrator', 'super_admin', hashPassword(pw));
    console.log(`Seeded super admin: ${email} (change the password after first login)`);
  }
  if (!get('SELECT 1 FROM calendars LIMIT 1')) run("INSERT INTO calendars(name,weekend,holidays,is_default) VALUES('Sun–Thu working week','[5,6]','[]',1)");
  if (!get('SELECT 1 FROM statuses LIMIT 1')) {
    const base = [['Not Started', '#737373', 'not_started', 1], ['In Progress', '#8B5CF6', 'active', 0], ['On Hold', '#60A5FA', 'on_hold', 0], ['Completed', '#22C55E', 'done', 0], ['Cancelled', '#555555', 'cancelled', 0]];
    for (const scope of ['project', 'phase', 'milestone', 'task']) base.forEach(([n, c, cat, def], i) => run('INSERT INTO statuses(scope,name,color,category,sort_order,is_default) VALUES(?,?,?,?,?,?)', scope, n, c, cat, i, def));
  }
  if (!getSetting('thresholds')) setSetting('thresholds', { atRisk: 0.1, delayed: 0.25 });
  const tpl = path.resolve('data/default-template.xlsx');
  if (!get('SELECT 1 FROM excel_templates WHERE is_default=1') && fs.existsSync(tpl)) {
    const dest = path.join(DATA_DIR, 'uploads', 'default-template.xlsx'); if (!fs.existsSync(dest)) fs.copyFileSync(tpl, dest);
    run('INSERT INTO excel_templates(name,path,manifest,is_default) VALUES(?,?,?,1)', 'Trendlix Gantt (reference)', dest, JSON.stringify(DEFAULT_MANIFEST));
  }
}
