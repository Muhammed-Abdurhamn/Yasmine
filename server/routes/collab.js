// Team collaboration: comments with @mentions, checklists, activity history, in-app notifications + inbox, messages,
// task types, and the background-job endpoints.
import { route, bad, forbidden, notFound, HttpError } from '../lib/http.js';
import { all, get, run, json, filterAsync } from '../lib/db.js';
import { loadProject, canView, canComment, requireRole, isAdmin, taskAccess, computeProject, isRestricted } from '../lib/service.js';
import { forbidden as forbid } from '../lib/http.js';
import { logActivity, notify, parseMentions, taskPeople, activityOut } from '../lib/activity.js';
import { runDueJobs, tick, onJob, jobStats } from '../lib/jobs.js';
import { today, addDays } from '../lib/schedule.js';
import { storageInfo, presignUpload } from '../lib/storage.js';

const str = (v, max = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, max));
const req = (v, l) => { if (v == null || String(v).trim() === '') throw bad(`${l} is required`); return String(v).trim(); };
// Task-level access: assigned-only members reach just their own tasks (see service.js accessOf / taskAccess).
const LVL = (level) => (level.work ? 'edit' : level.comment ? 'comment' : 'view');
async function taskGate(ctx, t, level) { const p = await loadProject(ctx, t.project_id, { assignedOk: true }); if (!(await taskAccess(ctx.user, p, t.id, LVL(level)))) throw forbid(LVL(level) === 'view' ? 'You cannot see this task' : LVL(level) === 'comment' ? 'You can view this task but not comment on it' : 'You can view this task but not change it'); return p; }
const taskOf = async (ctx, level = {}) => { const t = await get('SELECT * FROM tasks WHERE id=?', Number(ctx.params.id)); if (!t) throw notFound('Task not found'); return { t, p: await taskGate(ctx, t, level) }; };
const taskHref = (pid, tid) => `#/projects/${pid}/structure?task=${tid}`;

// ---------- task extras (drawer): comments, checklist, activity ----------
route('GET', '/api/tasks/:id/extras', async (ctx) => {
  const { t } = await taskOf(ctx);
  const comments = (await all('SELECT c.*, u.name AS user_name FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.task_id=? ORDER BY c.id', t.id)).map((c) => ({ ...c, mentions: json(c.mentions, []), body: c.deleted ? '' : c.body, deleted: !!c.deleted }));
  const checklist = (await all('SELECT * FROM checklist_items WHERE task_id=? ORDER BY sort_order, id', t.id)).map((c) => ({ ...c, done: !!c.done }));
  const activity = (await all('SELECT a.*, u.name AS user_name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.task_id=? ORDER BY a.id DESC LIMIT 100', t.id)).map(activityOut);
  return { comments, checklist, activity };
});

// ---------- comments + mentions ----------
route('POST', '/api/tasks/:id/comments', async (ctx) => {
  const { t, p } = await taskOf(ctx, { comment: true }); const body = req(ctx.body.body, 'Comment').slice(0, 5000);
  const parent = ctx.body.parent_id ? await get('SELECT id, parent_id FROM comments WHERE id=? AND task_id=?', Number(ctx.body.parent_id), t.id) : null; if (ctx.body.parent_id && !parent) throw bad('Comment to reply to not found');
  const mentions = await filterAsync(await parseMentions(body), async (uid) => canView(await get('SELECT * FROM users WHERE id=?', uid), p));
  const id = (await run('INSERT INTO comments(project_id,task_id,parent_id,user_id,body,mentions) VALUES(?,?,?,?,?,?)', p.id, t.id, parent ? parent.parent_id || parent.id : null, ctx.user.id, body, JSON.stringify(mentions))).id;
  await logActivity(ctx.user, { project_id: p.id, task_id: t.id, entity: 'task', entity_id: t.id, entity_name: t.name, action: 'commented', detail: { comment_id: id, excerpt: body.replace(/@\[([^\]]+)\]\(user:\d+\)/g, '@$1').slice(0, 140) } });
  const plain = body.replace(/@\[([^\]]+)\]\(user:\d+\)/g, '@$1');
  await notify(mentions, { kind: 'mention', title: `${ctx.user.name} mentioned you on “${t.name}”`, body: plain.slice(0, 300), href: `${taskHref(p.id, t.id)}&tab=comments`, project_id: p.id }, ctx.user);
  const followers = [...(await taskPeople(t.id)), ...(await all('SELECT DISTINCT user_id FROM comments WHERE task_id=? AND user_id IS NOT NULL', t.id)).map((r) => r.user_id)].filter((u) => !mentions.includes(u));
  await notify(followers, { kind: 'comment', title: `${ctx.user.name} commented on “${t.name}”`, body: plain.slice(0, 300), href: `${taskHref(p.id, t.id)}&tab=comments`, project_id: p.id }, ctx.user);
  return { id };
});
const commentOf = async (ctx) => { const c = await get('SELECT * FROM comments WHERE id=?', Number(ctx.params.id)); if (!c) throw notFound('Comment not found'); const p = c.task_id ? await taskGate(ctx, { id: c.task_id, project_id: c.project_id }, { comment: true }) : await loadProject(ctx, c.project_id, { comment: true }); if (c.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw forbidden('You can only change your own comments'); return { c, p }; };
route('PATCH', '/api/comments/:id', async (ctx) => { const { c } = await commentOf(ctx); if (c.deleted) throw bad('Deleted comments cannot be edited'); await run('UPDATE comments SET body=?, edited_at=? WHERE id=?', req(ctx.body.body, 'Comment').slice(0, 5000), new Date().toISOString(), c.id); return { ok: true }; });
route('DELETE', '/api/comments/:id', async (ctx) => { const { c } = await commentOf(ctx); await run("UPDATE comments SET deleted=1, body='' WHERE id=?", c.id); return { ok: true }; });

// ---------- checklists ----------
route('POST', '/api/tasks/:id/checklist', async (ctx) => {
  const { t, p } = await taskOf(ctx, { work: true }); const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM checklist_items WHERE task_id=?', t.id)).m; const added = [];
  for (const line of String(req(ctx.body.text, 'Checklist item')).split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 50))
    added.push((await run('INSERT INTO checklist_items(task_id,text,assignee_id,sort_order) VALUES(?,?,?,?)', t.id, line.slice(0, 300), ctx.body.assignee_id ? Number(ctx.body.assignee_id) : null, max + added.length + 1)).id);
  await logActivity(ctx.user, { project_id: p.id, task_id: t.id, entity: 'task', entity_id: t.id, entity_name: t.name, action: 'checklist', detail: { added: added.length } });
  return { ids: added };
});
const itemOf = async (ctx) => { const c = await get('SELECT * FROM checklist_items WHERE id=?', Number(ctx.params.id)); if (!c) throw notFound('Checklist item not found'); const t = await get('SELECT * FROM tasks WHERE id=?', c.task_id); const p = await taskGate(ctx, t, { work: true }); return { c, t, p }; };
route('PATCH', '/api/checklist/:id', async (ctx) => {
  const { c, t, p } = await itemOf(ctx); const b = ctx.body; const done = b.done === undefined ? c.done : b.done ? 1 : 0;
  await run('UPDATE checklist_items SET text=?, done=?, assignee_id=? WHERE id=?', b.text !== undefined ? req(b.text, 'Checklist item').slice(0, 300) : c.text, done, b.assignee_id !== undefined ? (b.assignee_id ? Number(b.assignee_id) : null) : c.assignee_id, c.id);
  if (done !== c.done) await logActivity(ctx.user, { project_id: p.id, task_id: t.id, entity: 'task', entity_id: t.id, entity_name: t.name, action: done ? 'checked' : 'unchecked', detail: { item: c.text } });
  if (b.assignee_id && Number(b.assignee_id) !== c.assignee_id) await notify([Number(b.assignee_id)], { kind: 'assigned', title: `Checklist item for you: ${c.text}`, body: t.name, href: taskHref(p.id, t.id), project_id: p.id }, ctx.user);
  return { ok: true };
});
route('DELETE', '/api/checklist/:id', async (ctx) => { const { c } = await itemOf(ctx); await run('DELETE FROM checklist_items WHERE id=?', c.id); return { ok: true }; });
route('POST', '/api/tasks/:id/checklist/reorder', async (ctx) => { const { t } = await taskOf(ctx, { work: true }); for (const [i, id] of (ctx.body.ids || []).entries()) await run('UPDATE checklist_items SET sort_order=? WHERE id=? AND task_id=?', i + 1, Number(id), t.id); return { ok: true }; });

// ---------- activity ----------
route('GET', '/api/projects/:id/activity', async (ctx) => {
  const p = await loadProject(ctx, ctx.params.id); const before = Number(ctx.query.before) || 2147483647; const lim = Math.min(200, Number(ctx.query.limit) || 60);
  return (await all(`SELECT a.*, u.name AS user_name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.project_id=? AND a.id<? ${ctx.query.entity ? 'AND a.entity=?' : ''} ORDER BY a.id DESC LIMIT ?`, p.id, before, ...(ctx.query.entity ? [ctx.query.entity] : []), lim)).map(activityOut);
});

// ---------- notifications + inbox (web only) ----------
route('GET', '/api/notifications', async (ctx) => {
  const lim = Math.min(200, Number(ctx.query.limit) || 50); const unread = ctx.query.unread === '1';
  return all(`SELECT n.*, u.name AS actor_name, p.name AS project_name FROM notifications n LEFT JOIN users u ON u.id=n.actor_id LEFT JOIN projects p ON p.id=n.project_id WHERE n.user_id=? ${unread ? 'AND n.read_at IS NULL' : ''} ${ctx.query.kind ? 'AND n.kind=?' : ''} ORDER BY n.id DESC LIMIT ?`,
    ctx.user.id, ...(ctx.query.kind ? [ctx.query.kind] : []), lim);
});
// The browser asks once a minute; that same call also runs any background jobs that are due (no separate scheduler needed).
route('GET', '/api/notifications/count', async (ctx) => {
  await tick();
  const n = (await get('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id=? AND read_at IS NULL', ctx.user.id)).n;
  const m = (await get('SELECT COUNT(*)::int AS n FROM messages x JOIN conversation_members cm ON cm.conversation_id=x.conversation_id AND cm.user_id=? WHERE x.user_id<>? AND (cm.last_read_at IS NULL OR x.created_at > cm.last_read_at)', ctx.user.id, ctx.user.id)).n;
  return { unread: n, messages: m };
});
route('POST', '/api/notifications/:id/read', async (ctx) => { await run('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL', new Date().toISOString(), Number(ctx.params.id), ctx.user.id); return { ok: true }; });
route('POST', '/api/notifications/:id/unread', async (ctx) => { await run('UPDATE notifications SET read_at=NULL WHERE id=? AND user_id=?', Number(ctx.params.id), ctx.user.id); return { ok: true }; });
route('POST', '/api/notifications/read-all', async (ctx) => { await run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', new Date().toISOString(), ctx.user.id); return { ok: true }; });
route('DELETE', '/api/notifications/:id', async (ctx) => { await run('DELETE FROM notifications WHERE id=? AND user_id=?', Number(ctx.params.id), ctx.user.id); return { ok: true }; });

// ---------- messages: direct, group and project threads (not live chat: the page refreshes every few seconds while open) ----------
const ts = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
async function convOf(ctx) {
  const c = await get('SELECT * FROM conversations WHERE id=?', Number(ctx.params.id)); if (!c) throw notFound('Conversation not found');
  if (!(await get('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?', c.id, ctx.user.id))) throw notFound('Conversation not found');
  return c;
}
route('GET', '/api/conversations', async (ctx) => {
  const rows = await all(`SELECT c.*, p.name AS project_name, cm.last_read_at,
      (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id=c.id AND m.user_id<>? AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)) AS unread,
      (SELECT body FROM messages m WHERE m.conversation_id=c.id ORDER BY id DESC LIMIT 1) AS last_body,
      (SELECT u.name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_author
    FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=? LEFT JOIN projects p ON p.id=c.project_id ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`, ctx.user.id, ctx.user.id);
  const members = await all(`SELECT cm.conversation_id, u.id, u.name FROM conversation_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conversation_id IN (${rows.map((r) => r.id).join(',') || '0'})`);
  return rows.map((r) => ({ ...r, members: members.filter((m) => m.conversation_id === r.id).map(({ id, name }) => ({ id, name })) }));
});
route('POST', '/api/conversations', async (ctx) => {
  const b = ctx.body; const kind = ['direct', 'project', 'group'].includes(b.kind) ? b.kind : 'direct';
  const ids = [...new Set([ctx.user.id, ...(b.user_ids || []).map(Number)])]; const valid = new Set((await all('SELECT id FROM users WHERE active=1')).map((u) => u.id)); const members = ids.filter((i) => valid.has(i));
  let p = null; if (kind === 'project') p = await loadProject(ctx, b.project_id, { comment: true });
  if (p) for (const uid of members) if (!(await canView(await get('SELECT * FROM users WHERE id=?', uid), p))) throw bad('Everyone in a project thread must have access to the project');
  if (kind === 'direct') {
    if (members.length !== 2) throw bad('Choose one person for a direct message');
    const existing = await get("SELECT c.id FROM conversations c WHERE c.kind='direct' AND (SELECT COUNT(*) FROM conversation_members m WHERE m.conversation_id=c.id)=2 AND EXISTS(SELECT 1 FROM conversation_members m WHERE m.conversation_id=c.id AND m.user_id=?) AND EXISTS(SELECT 1 FROM conversation_members m WHERE m.conversation_id=c.id AND m.user_id=?)", members[0], members[1]);
    if (existing) return { id: existing.id };
  } else if (members.length < 2 && kind === 'group') throw bad('Add at least one other person');
  const id = (await run('INSERT INTO conversations(kind,project_id,title,created_by) VALUES(?,?,?,?)', kind, p?.id ?? null, kind === 'direct' ? null : req(b.title || (p ? p.name : ''), 'Thread title').slice(0, 120), ctx.user.id)).id;
  for (const u of members) await run('INSERT INTO conversation_members(conversation_id,user_id) VALUES(?,?)', id, u);
  return { id };
});
route('PATCH', '/api/conversations/:id', async (ctx) => {
  const c = await convOf(ctx); if (c.kind === 'direct') throw bad('Direct messages cannot be renamed');
  if (ctx.body.title) await run('UPDATE conversations SET title=? WHERE id=?', String(ctx.body.title).slice(0, 120), c.id);
  if (Array.isArray(ctx.body.add_user_ids)) { const p = c.project_id ? await get('SELECT * FROM projects WHERE id=?', c.project_id) : null;
    for (const uid of ctx.body.add_user_ids.map(Number)) { const u = await get('SELECT * FROM users WHERE id=? AND active=1', uid); if (!u || (p && !(await canView(u, p)))) continue; await run('INSERT INTO conversation_members(conversation_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING', c.id, uid); } }
  return { ok: true };
});
route('POST', '/api/conversations/:id/leave', async (ctx) => { const c = await convOf(ctx); await run('DELETE FROM conversation_members WHERE conversation_id=? AND user_id=?', c.id, ctx.user.id); return { ok: true }; });
route('GET', '/api/conversations/:id/messages', async (ctx) => {
  const c = await convOf(ctx); const after = Number(ctx.query.after) || 0;
  const msgs = await all('SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.conversation_id=? AND m.id>? ORDER BY m.id DESC LIMIT 200', c.id, after);
  await run('UPDATE conversation_members SET last_read_at=? WHERE conversation_id=? AND user_id=?', ts(), c.id, ctx.user.id);
  return { conversation: c, messages: msgs.reverse().map((m) => ({ ...m, mentions: json(m.mentions, []) })) };
});
route('POST', '/api/conversations/:id/messages', async (ctx) => {
  const c = await convOf(ctx); const body = req(ctx.body.body, 'Message').slice(0, 5000); const members = (await all('SELECT user_id FROM conversation_members WHERE conversation_id=?', c.id)).map((r) => r.user_id);
  const mentions = (await parseMentions(body)).filter((u) => members.includes(u)); const now = ts();
  const id = (await run('INSERT INTO messages(conversation_id,user_id,body,mentions,created_at) VALUES(?,?,?,?,?)', c.id, ctx.user.id, body, JSON.stringify(mentions), now)).id;
  await run('UPDATE conversations SET last_message_at=? WHERE id=?', now, c.id); await run('UPDATE conversation_members SET last_read_at=? WHERE conversation_id=? AND user_id=?', now, c.id, ctx.user.id);
  await notify(mentions, { kind: 'mention', title: `${ctx.user.name} mentioned you in ${c.title || 'a message'}`, body: body.replace(/@\[([^\]]+)\]\(user:\d+\)/g, '@$1').slice(0, 300), href: `#/messages/${c.id}`, project_id: c.project_id }, ctx.user);
  return { id };
});
route('PATCH', '/api/messages/:id', async (ctx) => { const m = await get('SELECT * FROM messages WHERE id=?', Number(ctx.params.id)); if (!m || m.user_id !== ctx.user.id) throw notFound(); await run('UPDATE messages SET body=?, edited_at=? WHERE id=?', req(ctx.body.body, 'Message').slice(0, 5000), ts(), m.id); return { ok: true }; });
route('DELETE', '/api/messages/:id', async (ctx) => { const m = await get('SELECT * FROM messages WHERE id=?', Number(ctx.params.id)); if (!m || (m.user_id !== ctx.user.id && !isAdmin(ctx.user))) throw notFound(); await run("UPDATE messages SET body='(message deleted)', edited_at=? WHERE id=?", ts(), m.id); return { ok: true }; });

// ---------- task types ----------
route('GET', '/api/task-types', async () => all('SELECT * FROM task_types ORDER BY sort_order, id'));
route('POST', '/api/task-types', async (ctx) => { requireRole(ctx, 'super_admin'); const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM task_types')).m;
  return { id: (await run('INSERT INTO task_types(name,color,icon,sort_order) VALUES(?,?,?,?)', req(ctx.body.name, 'Type name').slice(0, 60), /^#[0-9a-f]{6}$/i.test(ctx.body.color || '') ? ctx.body.color : '#8B5CF6', str(ctx.body.icon, 30), max + 1)).id }; });
route('PATCH', '/api/task-types/:id', async (ctx) => { requireRole(ctx, 'super_admin'); const t = await get('SELECT * FROM task_types WHERE id=?', Number(ctx.params.id)); if (!t) throw notFound(); const b = ctx.body;
  if (b.is_default) await run('UPDATE task_types SET is_default=0');
  await run('UPDATE task_types SET name=?, color=?, icon=?, is_default=? WHERE id=?', b.name ? String(b.name).slice(0, 60) : t.name, /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : t.color, b.icon !== undefined ? str(b.icon, 30) : t.icon, b.is_default ? 1 : t.is_default, t.id); return { ok: true }; });
route('DELETE', '/api/task-types/:id', async (ctx) => { requireRole(ctx, 'super_admin'); const t = await get('SELECT * FROM task_types WHERE id=?', Number(ctx.params.id)); if (!t) throw notFound(); if (t.is_default) throw bad('Choose another default type first'); await run('DELETE FROM task_types WHERE id=?', t.id); return { ok: true }; });

// ---------- storage + background jobs ----------
route('GET', '/api/storage', async (ctx) => { requireRole(ctx, 'super_admin'); return storageInfo(); });
route('POST', '/api/uploads/presign', async (ctx) => { const r = presignUpload(String(ctx.body.type || 'application/octet-stream')); if (!r) throw bad('Direct uploads need STORAGE_DRIVER=s3'); return r; });
// Called by Vercel Cron (Authorization: Bearer $CRON_SECRET) or any scheduler; a Super Admin can also run it from Settings.
const cronAllowed = (ctx) => { const secret = process.env.CRON_SECRET; return secret && ctx.req.headers.authorization === `Bearer ${secret}`; };
const runJobs = async (ctx) => {
  if (!cronAllowed(ctx)) { const { authenticate } = await import('./core.js'); const u = await authenticate(ctx); if (!u || u.role !== 'super_admin') throw new HttpError(401, 'Not allowed'); }
  return runDueJobs({ limit: 50 });
};
route('GET', '/api/jobs/run', runJobs, { public: true });
route('POST', '/api/jobs/run', runJobs, { public: true });
route('GET', '/api/jobs', async (ctx) => { requireRole(ctx, 'super_admin'); return { stats: await jobStats(), recent: await all('SELECT id, kind, state, attempts, run_at, finished_at, last_error FROM jobs ORDER BY id DESC LIMIT 30'), storage: storageInfo(), cron_secret_set: !!process.env.CRON_SECRET }; });

// The daily pass: reminders for work due tomorrow, overdue work, personal to-dos due today, and client dates coming up.
onJob('daily', async ({ day }) => {
  const d = day || today(); const tomorrow = addDays(d, 1); const soon = addDays(d, 3);
  const open = "(SELECT category FROM statuses s WHERE s.id=t.status_id) NOT IN ('done','cancelled')";
  for (const t of await all(`SELECT t.id, t.name, t.project_id, t.planned_end, t.owner_id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE p.archived=0 AND p.is_template=0 AND ${open} AND (t.planned_end=? OR t.planned_end=?)`, tomorrow, addDays(d, -1))) {
    const late = t.planned_end < d; await notify(await taskPeople(t.id), { kind: late ? 'overdue' : 'due_soon', title: `${late ? 'Overdue' : 'Due tomorrow'}: ${t.name}`, href: taskHref(t.project_id, t.id), project_id: t.project_id });
  }
  for (const td of await all('SELECT id, user_id, title FROM todos WHERE done=0 AND due_date=?', d)) await notify([td.user_id], { kind: 'reminder', title: `To-do due today: ${td.title}`, href: '#/notes?tab=todos' });
  for (const it of await all("SELECT i.id, i.name, i.project_id, i.agreed_date, p.pm_id FROM client_items i JOIN projects p ON p.id=i.project_id WHERE i.kind<>'request' AND i.status<>'completed' AND i.agreed_date BETWEEN ? AND ?", d, soon))
    if (it.pm_id) await notify([it.pm_id], { kind: 'client_date', title: `Client date on ${it.agreed_date}: ${it.name}`, href: `#/projects/${it.project_id}/milestones`, project_id: it.project_id });
  await run("DELETE FROM jobs WHERE state IN ('done','cancelled') AND finished_at < ?", new Date(Date.now() - 14 * 864e5).toISOString()); // keep two weeks of job history
});

// ---------- My Tasks: everything assigned to a person, across projects ----------
// Anyone sees their own. Super Admins and PMs can open another person's list (only projects the viewer can see are included).
route('GET', '/api/my-tasks', async (ctx) => {
  const uid = ctx.query.user_id ? Number(ctx.query.user_id) : ctx.user.id;
  if (uid !== ctx.user.id && isRestricted(ctx.user)) throw forbidden('You can only see your own tasks');
  const person = await get('SELECT id, name, role FROM users WHERE id=?', uid); if (!person) throw notFound('Person not found');
  const rows = await all(`SELECT DISTINCT t.id, t.project_id FROM tasks t JOIN task_assignees a ON a.task_id=t.id JOIN projects p ON p.id=t.project_id
    WHERE a.user_id=? AND p.archived=0 AND p.is_template=0`, uid);
  const byProject = new Map(); for (const r of rows) { if (!byProject.has(r.project_id)) byProject.set(r.project_id, new Set()); byProject.get(r.project_id).add(r.id); }
  const out = []; const types = new Map((await all('SELECT id, name, color FROM task_types')).map((x) => [x.id, x]));
  for (const [pid, ids] of byProject) {
    const p = await get('SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?', pid);
    if (!(await canView(ctx.user, p))) continue;
    const c = await computeProject(p); const phases = new Map(c.phases.map((ph) => [ph.id, ph]));
    const list = c.tasks.filter((t) => ids.has(t.id)); const inList = list.map((t) => t.id).join(',') || '0';
    const chk = new Map((await all(`SELECT task_id, COUNT(*)::int AS total, SUM(done)::int AS done FROM checklist_items WHERE task_id IN (${inList}) GROUP BY task_id`)).map((r) => [r.task_id, r]));
    const cmt = new Map((await all(`SELECT task_id, COUNT(*)::int AS n FROM comments WHERE deleted=0 AND task_id IN (${inList}) GROUP BY task_id`)).map((r) => [r.task_id, r.n]));
    const asg = new Map(); for (const r of await all(`SELECT a.task_id, u.id, u.name FROM task_assignees a JOIN users u ON u.id=a.user_id WHERE a.task_id IN (${inList})`)) { if (!asg.has(r.task_id)) asg.set(r.task_id, []); asg.get(r.task_id).push({ id: r.id, name: r.name }); }
    const parents = new Map(c.tasks.map((t) => [t.id, t.name]));
    for (const t of list) out.push({ id: t.id, name: t.name, project_id: p.id, project: p.name, client: p.client_name, phase_id: t.phase_id, phase: phases.get(t.phase_id)?.name || null, parent: t.parent_id ? parents.get(t.parent_id) : null,
      status_id: t.status_id, category: t.category, planned_start: t.planned_start, planned_end: t.planned_end, actual_progress: t.actual_progress, health: t.health, overdue: t.overdue, priority: t.priority || null,
      type: types.get(t.type_id) || null, department: t.department_name, recurring: !!t.recurrence, checklist: chk.get(t.id) ? { total: chk.get(t.id).total, done: chk.get(t.id).done || 0 } : null, comment_count: cmt.get(t.id) || 0, assignees: asg.get(t.id) || [] });
  }
  return { person, tasks: out.sort((a, b) => (a.planned_end || '9999').localeCompare(b.planned_end || '9999') || a.id - b.id) };
});
