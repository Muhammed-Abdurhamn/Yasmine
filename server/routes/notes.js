// Private Notes & To-Dos.
// Privacy model: every query is scoped by `user_id = ctx.user.id`. There is deliberately NO admin override —
// a record that is not yours answers 404 exactly like a record that does not exist. These tables are never read by
// the portal, reports, dashboard or exports. Owner columns are immutable (DB triggers in db.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { route, bad, notFound, HttpError } from '../lib/http.js';
import { all, get, run, saveBlob, readBlob, removeBlob, filterAsync, mapAsync } from '../lib/db.js';
import { loadProject } from '../lib/service.js';
import { sanitizeHtml, htmlToText } from '../lib/mom.js';
import { parseISO, today } from '../lib/schedule.js';

const PRI = ['high', 'medium', 'low'];
const COLORS = ['violet', 'rose', 'amber', 'mint', 'sky', 'peach', 'lime', 'slate'];
const str = (v, max = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, max));
const req = (v, l) => { if (v == null || String(v).trim() === '') throw bad(`${l} is required`); return String(v).trim(); };
const pri = (v, d = 'medium') => { if (v == null || v === '') return d; if (!PRI.includes(v)) throw bad('Priority must be high, medium or low'); return v; };
const now = () => new Date().toISOString();
const safeName = (n) => String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 180) || 'file';
// A note/to-do may be linked to any project the user is allowed to see.
const projectRef = async (ctx, v) => (v ? (await loadProject(ctx, v)).id : null);
const pname = async () => new Map((await all('SELECT id,name FROM projects')).map((p) => [p.id, p.name]));

const ownNote = async (ctx, id) => { const n = (await get('SELECT * FROM notes WHERE id=? AND user_id=?', Number(id), ctx.user.id)); if (!n) throw notFound('Note not found'); return n; };
const ownTodo = async (ctx, id) => { const t = (await get('SELECT * FROM todos WHERE id=? AND user_id=?', Number(id), ctx.user.id)); if (!t) throw notFound('To-do not found'); return t; };
const checklistStats = (html) => { const all_ = (html.match(/<li[^>]*data-checked="(true|false)"/g) || []); return { total: all_.length, done: all_.filter((x) => x.includes('"true"')).length }; };
const noteOut = async (n, names, full = false) => {
  const c = checklistStats(n.content_html);
  return { id: n.id, title: n.title, project_id: n.project_id, project_name: n.project_id ? names.get(n.project_id) || null : null, category: n.category, priority: n.priority, color: n.color, pinned: !!n.pinned,
    preview: n.content_text.slice(0, 220), checklist: c, created_at: n.created_at, updated_at: n.updated_at,
    attachment_count: (await get("SELECT COUNT(*) n FROM files WHERE owner_type='note' AND owner_id=?", n.id)).n,
    ...(full ? { content_html: n.content_html, files: (await all("SELECT id,name,size,mime,created_at FROM files WHERE owner_type='note' AND owner_id=? ORDER BY id", n.id)) } : {}) };
};

// ---------------- notes ----------------
route('GET', '/api/notes', async (ctx) => {
  const q = ctx.query; const where = ['user_id=?']; const p = [ctx.user.id];
  if (q.scope === 'general') where.push('project_id IS NULL');
  if (q.scope === 'project') where.push('project_id IS NOT NULL');
  if (q.project_id) { where.push('project_id=?'); p.push(Number(q.project_id)); }
  if (q.priority && PRI.includes(q.priority)) { where.push('priority=?'); p.push(q.priority); }
  if (q.category) { where.push('category=?'); p.push(String(q.category)); }
  if (q.q) { where.push('(title ILIKE ? OR content_text ILIKE ? OR COALESCE(category,\'\') ILIKE ?)'); const l = `%${q.q}%`; p.push(l, l, l); }
  const sort = { created: 'created_at DESC', updated: 'updated_at DESC', priority: "CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, updated_at DESC", title: 'lower(title)' }[q.sort] || 'updated_at DESC';
  const names = (await pname());
  return (await mapAsync(await all(`SELECT * FROM notes WHERE ${where.join(' AND ')} ORDER BY pinned DESC, ${sort}`, ...p), (n) => noteOut(n, names)));
});
route('GET', '/api/notes/categories', async (ctx) => (await all("SELECT DISTINCT category FROM notes WHERE user_id=? AND category IS NOT NULL AND category<>'' ORDER BY category", ctx.user.id)).map((r) => r.category));
route('GET', '/api/notes/:id', async (ctx) => (await noteOut((await ownNote(ctx, ctx.params.id)), (await pname()), true)));
route('POST', '/api/notes', async (ctx) => {
  const b = ctx.body; const html = sanitizeHtml(b.content_html || ''); const t = now();
  const color = COLORS.includes(b.color) ? b.color : COLORS[(await get('SELECT COUNT(*) n FROM notes WHERE user_id=?', ctx.user.id)).n % COLORS.length];
  const id = (await run('INSERT INTO notes(user_id,project_id,title,content_html,content_text,category,priority,color,pinned,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    ctx.user.id, (await projectRef(ctx, b.project_id)), req(b.title, 'Title').slice(0, 200), html, htmlToText(html), str(b.category, 60), pri(b.priority), color, b.pinned ? 1 : 0, t, t)).id;
  return { id };
});
route('PATCH', '/api/notes/:id', async (ctx) => {
  const n = (await ownNote(ctx, ctx.params.id)); const b = ctx.body;
  const html = b.content_html !== undefined ? sanitizeHtml(b.content_html) : n.content_html;
  (await run('UPDATE notes SET project_id=?, title=?, content_html=?, content_text=?, category=?, priority=?, color=?, pinned=?, updated_at=? WHERE id=? AND user_id=?',
    b.project_id !== undefined ? (await projectRef(ctx, b.project_id)) : n.project_id, b.title !== undefined ? req(b.title, 'Title').slice(0, 200) : n.title, html, htmlToText(html),
    b.category !== undefined ? str(b.category, 60) : n.category, b.priority !== undefined ? pri(b.priority) : n.priority, COLORS.includes(b.color) ? b.color : n.color,
    b.pinned !== undefined ? (b.pinned ? 1 : 0) : n.pinned, b.pinned !== undefined && Object.keys(b).length === 1 ? n.updated_at : now(), n.id, ctx.user.id));
  return { ok: true, updated_at: (await get('SELECT updated_at FROM notes WHERE id=?', n.id)).updated_at };
});
route('DELETE', '/api/notes/:id', async (ctx) => {
  const n = (await ownNote(ctx, ctx.params.id));
  for (const f of await all("SELECT path FROM files WHERE owner_type='note' AND owner_id=?", n.id)) await removeBlob(f.path);
  (await run("DELETE FROM files WHERE owner_type='note' AND owner_id=?", n.id)); (await run('DELETE FROM notes WHERE id=? AND user_id=?', n.id, ctx.user.id)); return { ok: true };
});
// attachments (private: reachable only through the owning note)
route('POST', '/api/notes/:id/files', async (ctx) => {
  const n = (await ownNote(ctx, ctx.params.id)); if (!ctx.raw.length) throw bad('Empty file'); if (ctx.raw.length > 25e6) throw new HttpError(413, 'Files are limited to 25 MB');
  const f = await saveBlob(ctx.raw); const name = safeName(ctx.query.name);
  (await run('UPDATE notes SET updated_at=? WHERE id=?', now(), n.id));
  return { id: (await run("INSERT INTO files(owner_type,owner_id,name,path,size,mime,client_visible,created_by) VALUES('note',?,?,?,?,?,0,?)", n.id, name, f, ctx.raw.length, ctx.req.headers['content-type'] || 'application/octet-stream', ctx.user.id)).id, name };
}, { raw: true, limit: 26e6 });
const noteFile = async (ctx) => { const n = (await ownNote(ctx, ctx.params.id)); const f = (await get("SELECT * FROM files WHERE id=? AND owner_type='note' AND owner_id=?", Number(ctx.params.fid), n.id)); if (!f) throw notFound('File not found'); return f; };
route('GET', '/api/notes/:id/files/:fid', async (ctx) => { const f = (await noteFile(ctx)); return { __file: true, buffer: (await readBlob(f.path)), type: f.mime || 'application/octet-stream', name: f.name }; });
route('PATCH', '/api/notes/:id/files/:fid', async (ctx) => { const f = (await noteFile(ctx)); (await run('UPDATE files SET name=? WHERE id=?', safeName(ctx.body.name || f.name), f.id)); return { ok: true }; });
route('DELETE', '/api/notes/:id/files/:fid', async (ctx) => { const f = (await noteFile(ctx)); await removeBlob(f.path); (await run('DELETE FROM files WHERE id=?', f.id)); return { ok: true }; });

// ---------------- to-dos ----------------
const todoOut = (t, names) => {
  const d = today();
  return { id: t.id, title: t.title, description: t.description, due_date: t.due_date, priority: t.priority, done: !!t.done, completed_at: t.completed_at, project_id: t.project_id,
    project_name: t.project_id ? names.get(t.project_id) || null : null, overdue: !t.done && !!t.due_date && t.due_date < d, created_at: t.created_at, updated_at: t.updated_at };
};
route('GET', '/api/todos', async (ctx) => {
  const q = ctx.query; const where = ['user_id=?']; const p = [ctx.user.id]; const d = today();
  if (q.scope === 'general') where.push('project_id IS NULL'); if (q.scope === 'project') where.push('project_id IS NOT NULL');
  if (q.project_id) { where.push('project_id=?'); p.push(Number(q.project_id)); }
  if (q.priority && PRI.includes(q.priority)) { where.push('priority=?'); p.push(q.priority); }
  if (q.filter === 'pending') where.push('done=0'); if (q.filter === 'completed') where.push('done=1');
  if (q.filter === 'overdue') { where.push('done=0 AND due_date IS NOT NULL AND due_date<?'); p.push(d); }
  if (q.filter === 'upcoming') { where.push('done=0 AND due_date IS NOT NULL AND due_date>=?'); p.push(d); }
  if (q.q) { where.push('(title ILIKE ? OR COALESCE(description,\'\') ILIKE ?)'); p.push(`%${q.q}%`, `%${q.q}%`); }
  const names = (await pname());
  return (await all(`SELECT * FROM todos WHERE ${where.join(' AND ')} ORDER BY done, CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date, CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id`, ...p)).map((t) => todoOut(t, names));
});
const dueOf = (v) => { if (v == null || v === '') return null; const d = parseISO(v); if (!d) throw bad('Due date must be a valid date'); return d; };
route('POST', '/api/todos', async (ctx) => {
  const b = ctx.body; const t = now();
  return { id: (await run('INSERT INTO todos(user_id,project_id,title,description,due_date,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    ctx.user.id, (await projectRef(ctx, b.project_id)), req(b.title, 'Title').slice(0, 200), str(b.description, 4000), dueOf(b.due_date), pri(b.priority), t, t)).id };
});
route('PATCH', '/api/todos/:id', async (ctx) => {
  const t = (await ownTodo(ctx, ctx.params.id)); const b = ctx.body; const done = b.done !== undefined ? (b.done ? 1 : 0) : t.done;
  (await run('UPDATE todos SET project_id=?, title=?, description=?, due_date=?, priority=?, done=?, completed_at=?, updated_at=? WHERE id=? AND user_id=?',
    b.project_id !== undefined ? (await projectRef(ctx, b.project_id)) : t.project_id, b.title !== undefined ? req(b.title, 'Title').slice(0, 200) : t.title,
    b.description !== undefined ? str(b.description, 4000) : t.description, b.due_date !== undefined ? dueOf(b.due_date) : t.due_date, b.priority !== undefined ? pri(b.priority) : t.priority,
    done, done ? (t.completed_at || now()) : null, now(), t.id, ctx.user.id));
  return { ok: true };
});
route('DELETE', '/api/todos/:id', async (ctx) => { const t = (await ownTodo(ctx, ctx.params.id)); (await run('DELETE FROM todos WHERE id=? AND user_id=?', t.id, ctx.user.id)); return { ok: true }; });
