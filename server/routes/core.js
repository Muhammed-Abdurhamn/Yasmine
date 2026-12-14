import { route, bad, forbidden, notFound, rateLimit, HttpError, UPLOAD_LIMIT } from '../lib/http.js';
import { pdfAvailable } from '../lib/mom.js';
import { all, get, run, tx, getSetting, setSetting, json, filterAsync, mapAsync } from '../lib/db.js';
import { hashPassword, verifyPassword, signSession, readSession } from '../lib/auth.js';
import { requireRole, computeProject, canView, canEdit, thresholds, isRestricted, visibleTaskIds, capAccess } from '../lib/service.js';
import crypto from 'node:crypto';
import { notify } from '../lib/activity.js';
import { today, addDays } from '../lib/schedule.js';
import { email as vEmail, phone as vPhone } from '../lib/validate.js';

const PROD = process.env.NODE_ENV === 'production';
const SECURE_COOKIE = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE !== 'false' : PROD; // HTTPS-only cookie in production
const cookie = (v, maxAge) => `tx_session=${v}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${SECURE_COOKIE ? '; Secure' : ''}`;
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: !!u.active, department_id: u.department_id ?? null, can_approve: u.role === 'super_admin' || !!u.can_approve,
  pending: u.password_hash === 'invited', invite_expires: u.invite_hash ? u.invite_expires : null, joined_at: u.joined_at || null });
const ROLE_LIST = ['super_admin', 'project_manager', 'team_member', 'internal_viewer', 'guest'];
const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max));
const req = (v, label) => { if (v == null || String(v).trim() === '') throw bad(`${label} is required`); return String(v).trim(); };

export async function authenticate(ctx) {
  const id = readSession(ctx.cookies.tx_session); if (!id) return null;
  const u = (await get('SELECT * FROM users WHERE id=? AND active=1', id)); return u || null;
}

// ---- health check (for the hosting platform; reveals nothing) ----
route('GET', '/api/health', async () => { (await get('SELECT 1 AS ok')); return { ok: true }; }, { public: true });

// ---- what this deployment supports (the client hides unavailable actions) ----
route('GET', '/api/config', () => ({ pdf: pdfAvailable(), upload_limit_mb: Math.round(UPLOAD_LIMIT / 1e6) }), { public: true });

// ---- auth ----
route('POST', '/api/auth/login', async (ctx) => {
  const email = req(ctx.body.email, 'Email').toLowerCase(); rateLimit(`login:${ctx.ip}:${email}`, 8, 5 * 60e3);
  const u = (await get('SELECT * FROM users WHERE email=? AND active=1', email));
  if (!u || !verifyPassword(String(ctx.body.password || ''), u.password_hash)) throw new HttpError(401, 'Invalid email or password');
  ctx.setCookie(cookie(signSession(u.id), 7 * 86400)); return { user: publicUser(u) };
}, { public: true });
route('POST', '/api/auth/logout', (ctx) => { ctx.setCookie(cookie('', 0)); return { ok: true }; }, { public: true });
route('GET', '/api/auth/me', (ctx) => ({ user: publicUser(ctx.user) }));
route('POST', '/api/auth/password', async (ctx) => {
  if (!verifyPassword(String(ctx.body.current || ''), ctx.user.password_hash)) throw bad('Current password is incorrect');
  if (String(ctx.body.next || '').length < 10) throw bad('New password must be at least 10 characters');
  (await run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(ctx.body.next), ctx.user.id)); return { ok: true };
});

// ---- users ----
route('GET', '/api/users', async (ctx) => { requireRole(ctx, 'super_admin'); return (await all('SELECT * FROM users ORDER BY name')).map(publicUser); });
route('GET', '/api/users/basic', async () => (await all('SELECT id,name,email,role,department_id,can_approve,(password_hash=\'invited\') AS pending FROM users WHERE active=1 ORDER BY name')));
const deptOf = async (v) => { if (v == null || v === '') return null; if (!(await get('SELECT 1 FROM departments WHERE id=?', Number(v)))) throw bad('Department not found'); return Number(v); };
// Adding people: either with a password the admin sets, or by invitation — the person opens a one-time link and chooses their own password.
// Invitation links are 256-bit random tokens; only their SHA-256 is stored; they expire after INVITE_DAYS and stop working once used.
// (E-mail delivery can be added later: the response already carries the link to send.)
const INVITE_DAYS = 7; const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
async function newInvite(userId, by) { const token = crypto.randomBytes(32).toString('base64url'); const exp = new Date(Date.now() + INVITE_DAYS * 864e5).toISOString();
  await run('UPDATE users SET invite_hash=?, invite_expires=?, invited_by=?, invited_at=? WHERE id=?', sha(token), exp, by, new Date().toISOString(), userId); return { invite_token: token, invite_path: `/#/invite/${token}`, invite_expires: exp }; }
// Super Admins add anyone. Project Managers can invite team members and guests straight into a project they manage.
async function inviteAllowed(ctx, role, projectId) {
  if (ctx.user.role === 'super_admin') return; if (ctx.user.role !== 'project_manager') throw forbidden('Insufficient permissions');
  if (!['team_member', 'guest'].includes(role)) throw forbidden('Project managers can invite team members and guests');
  const p = projectId && await get('SELECT * FROM projects WHERE id=?', Number(projectId)); if (!p || !(await canEdit(ctx.user, p))) throw forbidden('Choose a project you manage to invite people into');
}
route('POST', '/api/users', async (ctx) => {
  const b = ctx.body; if (!ROLE_LIST.includes(b.role)) throw bad('Invalid role');
  await inviteAllowed(ctx, b.role, b.project_id); const invite = !!b.invite || !b.password;
  if (!invite && ctx.user.role !== 'super_admin') throw forbidden('Only a Super Admin can set passwords for other people');
  if (!invite && String(b.password || '').length < 10) throw bad('Password must be at least 10 characters');
  const em = vEmail(req(b.email, 'Email'), 'Email').toLowerCase(); if ((await get('SELECT 1 FROM users WHERE email=?', em))) throw bad('Someone with this email already has an account');
  const name = String(b.name || '').trim() || em.split('@')[0];
  const id = (await run('INSERT INTO users(email,name,role,password_hash,department_id,can_approve,joined_at) VALUES(?,?,?,?,?,?,?)', em, name, b.role, invite ? 'invited' : hashPassword(b.password), (await deptOf(b.department_id)),
    ctx.user.role === 'super_admin' && (b.role === 'super_admin' || (b.role === 'project_manager' && b.can_approve)) ? 1 : 0, invite ? null : new Date().toISOString())).id;
  if (b.project_id) { const p = await get('SELECT id FROM projects WHERE id=?', Number(b.project_id)); if (p) await run('INSERT INTO project_members(project_id,user_id,access) VALUES(?,?,?) ON CONFLICT (project_id,user_id) DO UPDATE SET access=EXCLUDED.access', p.id, id, capAccess(b.role, b.access)); }
  return { id, ...(invite ? await newInvite(id, ctx.user.id) : {}) };
});
// A new link for someone who has not joined yet (the old one stops working). Super Admins can also use it as a password-reset link for anyone.
route('POST', '/api/users/:id/invite', async (ctx) => {
  const u = await get('SELECT * FROM users WHERE id=?', Number(ctx.params.id)); if (!u) throw notFound();
  if (ctx.user.role !== 'super_admin') { if (!(ctx.user.role === 'project_manager' && u.password_hash === 'invited' && u.invited_by === ctx.user.id)) throw forbidden('Only a Super Admin can do this'); }
  if (!u.active) throw bad('Reactivate the account first'); return newInvite(u.id, ctx.user.id);
});
route('DELETE', '/api/users/:id/invite', async (ctx) => { requireRole(ctx, 'super_admin'); await run('UPDATE users SET invite_hash=NULL, invite_expires=NULL WHERE id=?', Number(ctx.params.id)); return { ok: true }; });
const inviteUser = async (ctx) => { rateLimit(`invite:${ctx.ip}`, 30, 10 * 60e3); const u = await get('SELECT * FROM users WHERE invite_hash=? AND active=1', sha(ctx.params.token));
  if (!u) throw notFound('This invitation link is not valid. It may have been used already or replaced by a newer link.'); if (u.invite_expires < new Date().toISOString()) throw new HttpError(410, 'This invitation link has expired. Ask your administrator for a new one.'); return u; };
route('GET', '/api/invites/:token', async (ctx) => { const u = await inviteUser(ctx); const by = u.invited_by ? await get('SELECT name FROM users WHERE id=?', u.invited_by) : null;
  return { name: u.name, email: u.email, role: u.role, invited_by: by?.name || null, reset: u.password_hash !== 'invited', expires: u.invite_expires }; }, { public: true });
route('POST', '/api/invites/:token', async (ctx) => {
  const u = await inviteUser(ctx); const pw = String(ctx.body.password || ''); if (pw.length < 10) throw bad('Password must be at least 10 characters');
  const name = String(ctx.body.name || '').trim() || u.name; const first = u.password_hash === 'invited';
  await run('UPDATE users SET password_hash=?, name=?, invite_hash=NULL, invite_expires=NULL, joined_at=COALESCE(joined_at, ?) WHERE id=?', hashPassword(pw), name.slice(0, 120), new Date().toISOString(), u.id);
  if (first && u.invited_by) await notify([u.invited_by], { kind: 'joined', title: `${name} accepted your invitation`, href: '#/users' }, { id: u.id });
  ctx.setCookie(cookie(signSession(u.id), 7 * 86400)); return { user: publicUser({ ...u, name, password_hash: 'x' }) };
}, { public: true });
route('PATCH', '/api/users/:id', async (ctx) => {
  requireRole(ctx, 'super_admin'); const id = Number(ctx.params.id); const b = ctx.body; const u = (await get('SELECT * FROM users WHERE id=?', id)); if (!u) throw notFound();
  if (id === ctx.user.id && (b.active === false || (b.role && b.role !== 'super_admin'))) throw bad('You cannot demote or deactivate yourself');
  if (b.role && !ROLE_LIST.includes(b.role)) throw bad('Invalid role');
  const role = b.role ?? u.role; const appr = role === 'super_admin' ? 1 : role === 'project_manager' ? (b.can_approve !== undefined ? (b.can_approve ? 1 : 0) : u.can_approve) : 0;
  (await run('UPDATE users SET name=?, role=?, active=?, department_id=?, can_approve=? WHERE id=?', b.name ?? u.name, role, b.active === undefined ? u.active : b.active ? 1 : 0, b.department_id !== undefined ? (await deptOf(b.department_id)) : u.department_id, appr, id));
  if (b.password) { if (String(b.password).length < 10) throw bad('Password must be at least 10 characters'); (await run('UPDATE users SET password_hash=?, invite_hash=NULL, invite_expires=NULL, joined_at=COALESCE(joined_at, ?) WHERE id=?', hashPassword(b.password), new Date().toISOString(), id)); }
  return { ok: true };
});

// ---- clients ----
const clientRow = (c) => ({ ...c, archived: !!c.archived });
route('GET', '/api/clients', async (ctx) => {
  const q = `%${ctx.query.q || ''}%`; const arch = ctx.query.archived === '1' ? 1 : 0;
  const rows = (await all(`SELECT c.*, (SELECT COUNT(*) FROM projects p WHERE p.client_id=c.id AND p.archived=0 AND p.is_template=0) AS project_count FROM clients c
    WHERE c.archived=? AND (c.name ILIKE ? OR COALESCE(c.code,'') ILIKE ? OR COALESCE(c.contact_name,'') ILIKE ? OR COALESCE(c.industry,'') ILIKE ?) ORDER BY c.name`, arch, q, q, q, q));
  if (!isRestricted(ctx.user)) return rows.map(clientRow);
  return (await filterAsync(rows, async (c) => (await all('SELECT p.id FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=? AND p.client_id=?', ctx.user.id, c.id)).length)).map(clientRow);
});
route('GET', '/api/clients/:id', async (ctx) => {
  const c = (await get('SELECT * FROM clients WHERE id=?', Number(ctx.params.id))); if (!c) throw notFound();
  const projects0 = await all('SELECT * FROM projects WHERE client_id=? AND is_template=0 ORDER BY archived, name', c.id); const projects_ = await filterAsync(projects0, async (p) => (await canView(ctx.user, p))); const projects = await mapAsync(projects_, async (p) => {
    const r = (await computeProject(p)).project; return { id: p.id, name: p.name, archived: !!p.archived, status_id: p.status_id, pm_id: p.pm_id, planned_start: p.planned_start, planned_end: p.planned_end, health: r.health, actual_progress: r.actual_progress, planned_progress: r.planned_progress };
  });
  if (isRestricted(ctx.user) && !projects.length) throw notFound();
  return { ...clientRow(c), projects };
});
const clientFields = (b) => [req(b.name, 'Client name'), str(b.code, 40) || null, str(b.industry, 120) || null, str(b.contact_name, 120) || null, vEmail(b.contact_email, 'Contact email'), vPhone(b.contact_phone, 'Contact phone number'), str(b.notes, 4000) || null];
route('POST', '/api/clients', async (ctx) => { requireRole(ctx, 'super_admin', 'project_manager'); return { id: (await run('INSERT INTO clients(name,code,industry,contact_name,contact_email,contact_phone,notes) VALUES(?,?,?,?,?,?,?)', ...clientFields(ctx.body))).id }; });
route('PATCH', '/api/clients/:id', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const c = (await get('SELECT * FROM clients WHERE id=?', Number(ctx.params.id))); if (!c) throw notFound();
  (await run('UPDATE clients SET name=?,code=?,industry=?,contact_name=?,contact_email=?,contact_phone=?,notes=?,archived=? WHERE id=?', ...clientFields({ ...c, ...ctx.body }), ctx.body.archived === undefined ? c.archived : ctx.body.archived ? 1 : 0, c.id)); return { ok: true };
});

// ---- statuses (admin-configurable; colours + order apply everywhere) ----
route('GET', '/api/statuses', async (ctx) => (await all(`SELECT * FROM statuses ${ctx.query.scope ? 'WHERE scope=?' : ''} ORDER BY scope, sort_order, id`, ...(ctx.query.scope ? [ctx.query.scope] : []))).map((s) => ({ ...s, is_default: !!s.is_default })));
const colorOk = (c) => /^#[0-9a-fA-F]{6}$/.test(c || '');
route('POST', '/api/statuses', async (ctx) => {
  requireRole(ctx, 'super_admin'); const b = ctx.body;
  if (!['project', 'phase', 'task'].includes(b.scope)) throw bad('Invalid scope'); if (!colorOk(b.color)) throw bad('Colour must be a #RRGGBB value');
  if (!['not_started', 'active', 'on_hold', 'done', 'cancelled'].includes(b.category || 'active')) throw bad('Invalid category');
  const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM statuses WHERE scope=?', b.scope)).m;
  return { id: (await run('INSERT INTO statuses(scope,name,color,category,sort_order) VALUES(?,?,?,?,?)', b.scope, req(b.name, 'Name'), b.color, b.category || 'active', max + 1)).id };
});
route('PATCH', '/api/statuses/:id', async (ctx) => {
  requireRole(ctx, 'super_admin'); const s = (await get('SELECT * FROM statuses WHERE id=?', Number(ctx.params.id))); if (!s) throw notFound(); const b = { ...s, ...ctx.body };
  if (!colorOk(b.color)) throw bad('Colour must be a #RRGGBB value');
  (await tx(async () => { if (ctx.body.is_default) (await run('UPDATE statuses SET is_default=0 WHERE scope=?', s.scope)); (await run('UPDATE statuses SET name=?,color=?,category=?,is_default=? WHERE id=?', req(b.name, 'Name'), b.color, b.category, b.is_default ? 1 : 0, s.id)); }));
  return { ok: true };
});
route('POST', '/api/statuses/reorder', async (ctx) => { requireRole(ctx, 'super_admin'); for (const [i, id] of (ctx.body.ids || []).entries()) await run('UPDATE statuses SET sort_order=? WHERE id=?', i + 1, Number(id)); return { ok: true }; });
route('DELETE', '/api/statuses/:id', async (ctx) => {
  requireRole(ctx, 'super_admin'); const s = (await get('SELECT * FROM statuses WHERE id=?', Number(ctx.params.id))); if (!s) throw notFound();
  const inUse = (await get('SELECT (SELECT COUNT(*) FROM projects WHERE status_id=@i)+(SELECT COUNT(*) FROM phases WHERE status_id=@i)+(SELECT COUNT(*) FROM tasks WHERE status_id=@i) n'.replace(/@i/g, '?'), s.id, s.id, s.id)).n;
  if (inUse) throw new HttpError(409, `Status is used by ${inUse} item(s). Reassign them first.`);
  if ((await get('SELECT COUNT(*) n FROM statuses WHERE scope=?', s.scope)).n <= 1) throw bad('Keep at least one status per scope');
  (await run('DELETE FROM statuses WHERE id=?', s.id)); return { ok: true };
});

// ---- calendars ----
route('GET', '/api/calendars', async () => (await all('SELECT * FROM calendars ORDER BY is_default DESC, name')).map((c) => ({ ...c, weekend: json(c.weekend, [5, 6]), holidays: json(c.holidays, []), is_default: !!c.is_default })));
const calBody = (b) => {
  const weekend = (b.weekend || []).map(Number); if (weekend.some((d) => !(d >= 0 && d <= 6)) || weekend.length > 6) throw bad('Weekend days must be 0 (Sun) – 6 (Sat), at most six');
  const holidays = (b.holidays || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)); return [req(b.name, 'Name'), JSON.stringify([...new Set(weekend)]), JSON.stringify(holidays)];
};
route('POST', '/api/calendars', async (ctx) => { requireRole(ctx, 'super_admin', 'project_manager'); return { id: (await run('INSERT INTO calendars(name,weekend,holidays) VALUES(?,?,?)', ...calBody(ctx.body))).id }; });
route('PATCH', '/api/calendars/:id', async (ctx) => { requireRole(ctx, 'super_admin', 'project_manager'); const c = (await get('SELECT * FROM calendars WHERE id=?', Number(ctx.params.id))); if (!c) throw notFound();
  (await run('UPDATE calendars SET name=?,weekend=?,holidays=? WHERE id=?', ...calBody({ ...c, weekend: json(c.weekend), holidays: json(c.holidays), ...ctx.body }), c.id)); return { ok: true }; });

// ---- departments: who works on a task internally (owner) vs what the client sees (department) ----
const deptOut = (d) => ({ ...d, active: !!d.active });
route('GET', '/api/departments', async () => (await all('SELECT d.*, (SELECT COUNT(*) FROM users u WHERE u.department_id=d.id) AS user_count FROM departments d ORDER BY sort_order, name')).map(deptOut));
route('POST', '/api/departments', async (ctx) => { requireRole(ctx, 'super_admin'); const n = req(ctx.body.name, 'Department name').slice(0, 80); if ((await get('SELECT 1 FROM departments WHERE lower(name)=lower(?)', n))) throw bad('That department already exists');
  const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM departments')).m; return { id: (await run('INSERT INTO departments(name,client_label,sort_order) VALUES(?,?,?)', n, str(ctx.body.client_label, 80) || null, max + 1)).id }; });
route('PATCH', '/api/departments/:id', async (ctx) => { requireRole(ctx, 'super_admin'); const d = (await get('SELECT * FROM departments WHERE id=?', Number(ctx.params.id))); if (!d) throw notFound(); const b = ctx.body;
  (await run('UPDATE departments SET name=?, client_label=?, active=? WHERE id=?', req(b.name ?? d.name, 'Department name').slice(0, 80), b.client_label !== undefined ? (str(b.client_label, 80) || null) : d.client_label, b.active === undefined ? d.active : b.active ? 1 : 0, d.id)); return { ok: true }; });
route('DELETE', '/api/departments/:id', async (ctx) => { requireRole(ctx, 'super_admin'); const d = (await get('SELECT * FROM departments WHERE id=?', Number(ctx.params.id))); if (!d) throw notFound();
  const n = (await get('SELECT COUNT(*) n FROM tasks WHERE department_id=?', d.id)).n; if (n) throw new HttpError(409, `${n} task(s) use this department. Reassign them first, or switch the department off instead.`);
  (await run('UPDATE users SET department_id=NULL WHERE department_id=?', d.id)); (await run('DELETE FROM departments WHERE id=?', d.id)); return { ok: true }; });

// ---- settings ----
route('GET', '/api/settings', async () => ({ thresholds: (await thresholds()) }));
route('PUT', '/api/settings', async (ctx) => {
  requireRole(ctx, 'super_admin'); const t = ctx.body.thresholds || {}; const a = Number(t.atRisk), d = Number(t.delayed);
  if (!(a > 0 && a < 1 && d > a && d <= 1)) throw bad('Thresholds must satisfy 0 < at-risk < delayed ≤ 1'); (await setSetting('thresholds', { atRisk: a, delayed: d })); return { ok: true };
});

// ---- dashboard ----
route('GET', '/api/dashboard', async (ctx) => {
  const q = ctx.query; const t = today(); const horizon = addDays(t, Number(q.days) || 30);
  let projects = await filterAsync(await all('SELECT * FROM projects WHERE archived=0 AND is_template=0'), async (p) => (await canView(ctx.user, p)));
  if (q.client_id) projects = projects.filter((p) => p.client_id === Number(q.client_id));
  if (q.project_id) projects = projects.filter((p) => p.id === Number(q.project_id));
  if (q.pm_id) projects = projects.filter((p) => p.pm_id === Number(q.pm_id));
  if (q.status_id) projects = projects.filter((p) => p.status_id === Number(q.status_id));
  if (q.from) projects = projects.filter((p) => !p.planned_end || p.planned_end >= q.from);
  if (q.to) projects = projects.filter((p) => !p.planned_start || p.planned_start <= q.to);
  const clients = new Map((await all('SELECT id,name FROM clients')).map((c) => [c.id, c.name])); const st = new Map((await all('SELECT * FROM statuses')).map((s) => [s.id, s]));
  const rows = []; const attention = []; const deadlines = []; const milestones = [];
  for (const p of projects) {
    const c = (await computeProject(p)); const only = await visibleTaskIds(ctx.user, p); if (only) c.tasks = c.tasks.filter((t) => only.has(t.id)); const base = { project_id: p.id, project: p.name, client_id: p.client_id, client: clients.get(p.client_id) };
    rows.push({ ...base, pm_id: p.pm_id, status_id: p.status_id, health: c.project.health, planned_progress: c.project.planned_progress, actual_progress: c.project.actual_progress, planned_end: p.planned_end, delayed_phases: c.phases.filter((x) => x.health === 'delayed').length, at_risk_phases: c.phases.filter((x) => x.health === 'at_risk').length });
    if (!only) for (const m of (await all("SELECT id, name, status, agreed_date, committed_date, actual_date, published FROM client_items WHERE project_id=? AND kind='milestone' AND status<>'completed' ORDER BY agreed_date NULLS LAST, id", p.id)))
      milestones.push({ ...base, item_id: m.id, name: m.name, status: m.status, planned_end: m.agreed_date || m.committed_date, published: !!m.published, overdue: !!((m.agreed_date || m.committed_date) && (m.agreed_date || m.committed_date) < t) });
    for (const task of c.tasks) {
      const open = task.actual_progress < 1 && st.get(task.status_id)?.category !== 'done' && st.get(task.status_id)?.category !== 'cancelled';
      const item = { ...base, task_id: task.id, task: task.name, kind: 'task', phase_id: task.phase_id, department: task.department_name, planned_end: task.planned_end, health: task.health, overdue: task.overdue, progress: task.actual_progress, owner: task.owner_name, responsible_party: task.responsible_party };
      if (open && (task.health === 'delayed' || task.health === 'at_risk')) attention.push(item);
      if (open && task.planned_end >= t && task.planned_end <= horizon) deadlines.push(item);
    }
  }
  const byStatus = (await all("SELECT * FROM statuses WHERE scope='project' ORDER BY sort_order")).map((s) => ({ id: s.id, name: s.name, color: s.color, count: rows.filter((r) => r.status_id === s.id).length }));
  const count = (h) => rows.filter((r) => r.health === h).length;
  const byDate = (a, b) => (a.planned_end || '').localeCompare(b.planned_end || '');
  return { totals: { clients: new Set(rows.map((r) => r.client_id)).size, allClients: (await get('SELECT COUNT(*) n FROM clients WHERE archived=0')).n, projects: rows.length,
      in_progress: rows.filter((r) => st.get(r.status_id)?.category === 'active').length, delayed: count('delayed'), at_risk: count('at_risk'), on_hold: count('on_hold'), completed: count('completed'), on_track: count('on_track') },
    byStatus, projects: rows.sort((a, b) => ({ delayed: 0, at_risk: 1 }[a.health] ?? 2) - ({ delayed: 0, at_risk: 1 }[b.health] ?? 2)),
    attention: attention.sort((a, b) => (b.overdue - a.overdue) || byDate(a, b)).slice(0, 40), deadlines: deadlines.sort(byDate).slice(0, 30), milestones: milestones.sort(byDate).slice(0, 30), today: t };
});

// ---- global search (Ctrl+K): only what the caller may see; private notes/to-dos only the caller's own ----
route('GET', '/api/search', async (ctx) => {
  const term = String(ctx.query.q || '').trim(); if (term.length < 2) return { results: [] }; const l = `%${term}%`; const u = ctx.user; const out = [];
  const visibleProjects = await filterAsync(await all('SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.is_template=0'), async (p) => (await canView(u, p)));
  const pids = new Set(visibleProjects.map((p) => p.id)); const cids = new Set(visibleProjects.map((p) => p.client_id));
  (await all('SELECT id,name,industry FROM clients WHERE archived=0 AND (name ILIKE ? OR COALESCE(code,\'\') ILIKE ?) ORDER BY name LIMIT 8', l, l)).filter((c) => !isRestricted(u) || cids.has(c.id))
    .forEach((c) => out.push({ type: 'client', id: c.id, title: c.name, sub: c.industry || 'Client', href: `#/clients/${c.id}` }));
  visibleProjects.filter((p) => p.name.toLowerCase().includes(term.toLowerCase()) || p.client_name.toLowerCase().includes(term.toLowerCase())).slice(0, 8)
    .forEach((p) => out.push({ type: 'project', id: p.id, title: p.name, sub: p.client_name + (p.archived ? ' · archived' : ''), href: `#/projects/${p.id}` }));
  const onlyBy = new Map(); for (const p of visibleProjects) { const o = await visibleTaskIds(u, p); if (o) onlyBy.set(p.id, o); }
  (await all('SELECT t.id, t.name, t.project_id, t.kind FROM tasks t WHERE t.name ILIKE ? LIMIT 40', l)).filter((t) => pids.has(t.project_id) && (!onlyBy.has(t.project_id) || onlyBy.get(t.project_id).has(t.id))).slice(0, 8)
    .forEach((t) => out.push({ type: 'task', id: t.id, title: t.name, sub: visibleProjects.find((p) => p.id === t.project_id).name, href: `#/projects/${t.project_id}/structure?task=${t.id}` }));
  (await all(`SELECT m.id, m.title, m.meeting_at, m.project_id, m.official_rev_id, c.name AS client FROM meetings m JOIN clients c ON c.id=m.client_id WHERE m.title ILIKE ? OR EXISTS(SELECT 1 FROM meeting_revisions r WHERE r.meeting_id=m.id AND r.content_text ILIKE ?) ORDER BY m.meeting_at DESC LIMIT 30`, l, l))
    .filter((m) => !isRestricted(u) || (m.project_id && pids.has(m.project_id) && m.official_rev_id)).slice(0, 6)
    .forEach((m) => out.push({ type: 'meeting', id: m.id, title: m.title, sub: `${m.client} · ${String(m.meeting_at).slice(0, 10)}`, href: `#/meetings/${m.id}` }));
  (await all('SELECT id,title FROM notes WHERE user_id=? AND (title ILIKE ? OR content_text ILIKE ?) ORDER BY updated_at DESC LIMIT 5', u.id, l, l)).forEach((n) => out.push({ type: 'note', id: n.id, title: n.title, sub: 'Private note', href: `#/notes?open=${n.id}` }));
  (await all('SELECT id,title,due_date FROM todos WHERE user_id=? AND title ILIKE ? ORDER BY done, due_date LIMIT 5', u.id, l)).forEach((t) => out.push({ type: 'todo', id: t.id, title: t.title, sub: t.due_date ? `To-do · due ${t.due_date}` : 'To-do', href: '#/notes?tab=todos' }));
  return { results: out };
});
