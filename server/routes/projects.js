import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { route, bad, forbidden, notFound, rateLimit, HttpError } from '../lib/http.js';
import { all, get, run, tx, json, saveBlob, readBlob, removeBlob, filterAsync, mapAsync } from '../lib/db.js';
import { newToken, hashToken } from '../lib/auth.js';
import { loadProject, computeProject, calendarOf, canView, canEdit, requireRole, syncProjectDates, runCascade, normalizeTaskDates, nextStartFor, resequence, duplicateProject, isAdmin } from '../lib/service.js';
import { wouldCycle, today, workdayIntl, nextWorkday, networkdays, parseISO, addDays } from '../lib/schedule.js';
import { exportWithTemplate, previewImport, listSheets, DEFAULT_MANIFEST } from '../lib/xlsxTemplate.js';
import { convertToPdf } from '../lib/mom.js';
import { buildReportXlsx } from '../lib/reportXlsx.js';

const str = (v, max = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, max));
const req = (v, l) => { if (v == null || String(v).trim() === '') throw bad(`${l} is required`); return String(v).trim(); };
const date = (v, l) => { if (v == null || v === '') return null; const d = parseISO(v); if (!d) throw bad(`${l} must be a valid date (YYYY-MM-DD)`); return d; };
const PARTIES = ['trendlix', 'client', 'third_party', 'joint'];
const party = (v) => { if (v == null) return 'trendlix'; if (!PARTIES.includes(v)) throw bad('Responsible party must be trendlix, client, third_party or joint'); return v; };
const defaultStatus = async (scope) => (await get('SELECT id FROM statuses WHERE scope=? AND is_default=1', scope))?.id ?? (await get('SELECT id FROM statuses WHERE scope=? ORDER BY sort_order LIMIT 1', scope))?.id;
const checkStatus = async (id, scope) => { if (id == null) return null; if (!(await get('SELECT 1 FROM statuses WHERE id=? AND scope=?', Number(id), scope))) throw bad(`Invalid ${scope} status`); return Number(id); };
const taskProject = async (ctx, id, edit) => { const t = (await get('SELECT * FROM tasks WHERE id=?', Number(id))); if (!t) throw notFound('Task not found'); return { t, p: (await loadProject(ctx, t.project_id, { edit })) }; };
const phaseProject = async (ctx, id, edit) => { const ph = (await get('SELECT * FROM phases WHERE id=?', Number(id))); if (!ph) throw notFound('Phase not found'); return { ph, p: (await loadProject(ctx, ph.project_id, { edit })) }; };

// ---------- projects ----------
route('GET', '/api/projects', async (ctx) => {
  const q = ctx.query; const like = `%${q.q || ''}%`;
  let rows = (await all(`SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.archived=? AND p.is_template=? AND (p.name ILIKE ? OR c.name ILIKE ?) ORDER BY c.name, p.name`,
    q.archived === '1' ? 1 : 0, q.templates === '1' ? 1 : 0, like, like)); rows = await filterAsync(rows, async (p) => (await canView(ctx.user, p)));
  if (q.client_id) rows = rows.filter((p) => p.client_id === Number(q.client_id));
  if (q.pm_id) rows = rows.filter((p) => p.pm_id === Number(q.pm_id));
  if (q.status_id) rows = rows.filter((p) => p.status_id === Number(q.status_id));
  const pms = new Map((await all('SELECT id,name FROM users')).map((u) => [u.id, u.name]));
  return (await mapAsync(rows, async (p) => { const c = (await computeProject(p)).project; return { id: p.id, name: p.name, client_id: p.client_id, client_name: p.client_name, pm_id: p.pm_id, pm_name: pms.get(p.pm_id) || null, status_id: p.status_id,
    kickoff_date: p.kickoff_date, planned_start: p.planned_start, planned_end: p.planned_end, expected_completion: p.expected_completion, archived: !!p.archived, is_template: !!p.is_template,
    health: c.health, planned_progress: c.planned_progress, actual_progress: c.actual_progress, can_edit: (await canEdit(ctx.user, p)) }; }));
});
route('GET', '/api/projects/:id', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id)); const c = (await computeProject(p)); const client = (await get('SELECT id,name FROM clients WHERE id=?', p.client_id));
  const members = (await all('SELECT u.id,u.name FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=?', p.id));
  const tpl = (await get('SELECT id,name FROM excel_templates WHERE project_id=?', p.id)) || (await get('SELECT id,name FROM excel_templates WHERE is_default=1'));
  return { ...c, client, members, can_edit: (await canEdit(ctx.user, p)), excel_template: tpl };
});
const projectFields = async (b, cur = {}) => {
  const m = { ...cur, ...b }; if (!(await get('SELECT 1 FROM clients WHERE id=?', Number(m.client_id)))) throw bad('Client is required');
  return { client_id: Number(m.client_id), pm_id: m.pm_id ? Number(m.pm_id) : null, name: req(m.name, 'Project name'), description: str(m.description, 8000), kickoff_date: date(m.kickoff_date, 'Kick-off date'),
    expected_completion: date(m.expected_completion, 'Expected completion'), status_id: (await checkStatus(m.status_id ?? (await defaultStatus('project')), 'project')), calendar_id: m.calendar_id ? Number(m.calendar_id) : null,
    note: str(m.note, 4000), status_date: date(m.status_date, 'Status date') };
};
route('POST', '/api/projects', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const b = ctx.body;
  if (b.from_project_id) { // create from an existing project / reusable template
    const src = (await loadProject(ctx, b.from_project_id));
    return { id: (await duplicateProject(src, { name: req(b.name, 'Project name'), client_id: Number(b.client_id) || src.client_id, kickoff_date: date(b.kickoff_date, 'Kick-off date'), pm_id: b.pm_id ? Number(b.pm_id) : (ctx.user.role === 'project_manager' ? ctx.user.id : src.pm_id), reset_progress: b.reset_progress !== false })) };
  }
  const f = (await projectFields({ pm_id: ctx.user.role === 'project_manager' ? ctx.user.id : null, ...b }));
  const id = (await run(`INSERT INTO projects(client_id,pm_id,name,description,kickoff_date,expected_completion,status_id,calendar_id,note,status_date,is_template) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    f.client_id, f.pm_id, f.name, f.description, f.kickoff_date, f.expected_completion, f.status_id, f.calendar_id, f.note, f.status_date, b.is_template ? 1 : 0)).id;
  return { id };
});
route('PATCH', '/api/projects/:id', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true }));
  if (ctx.body.pm_id !== undefined && ctx.user.role !== 'super_admin' && Number(ctx.body.pm_id) !== p.pm_id) throw forbidden('Only a Super Admin can reassign the project manager');
  const f = (await projectFields(ctx.body, p));
  (await run(`UPDATE projects SET client_id=?,pm_id=?,name=?,description=?,kickoff_date=?,expected_completion=?,status_id=?,calendar_id=?,note=?,status_date=? WHERE id=?`, f.client_id, f.pm_id, f.name, f.description, f.kickoff_date, f.expected_completion, f.status_id, f.calendar_id, f.note, f.status_date, p.id));
  if (ctx.body.members && isAdmin(ctx.user)) (await tx(async () => { (await run('DELETE FROM project_members WHERE project_id=?', p.id)); for (const u of ctx.body.members) await run('INSERT INTO project_members(project_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING', p.id, Number(u)); }));
  return { ok: true };
});
route('POST', '/api/projects/:id/archive', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); (await run('UPDATE projects SET archived=? WHERE id=?', ctx.body.archived === false ? 0 : 1, p.id)); return { ok: true }; });
route('POST', '/api/projects/:id/duplicate', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const src = (await loadProject(ctx, ctx.params.id)); const b = ctx.body;
  return { id: (await duplicateProject(src, { name: req(b.name || `${src.name} (copy)`, 'Name'), client_id: b.client_id ? Number(b.client_id) : undefined, kickoff_date: date(b.kickoff_date, 'Kick-off date') || undefined,
    pm_id: ctx.user.role === 'project_manager' ? ctx.user.id : (b.pm_id ? Number(b.pm_id) : undefined), as_template: !!b.as_template, reset_progress: b.reset_progress !== false, copy: b.copy })) };
});
route('POST', '/api/projects/:id/reschedule', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); return (await runCascade(p.id)); });

// ---------- phases ----------
route('POST', '/api/projects/:id/phases', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM phases WHERE project_id=?', p.id)).m;
  return { id: (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id) VALUES(?,?,?,?,?)', p.id, req(ctx.body.name, 'Phase name'), str(ctx.body.subtitle, 200), max + 1, (await defaultStatus('phase')))).id };
});
route('PATCH', '/api/phases/:id', async (ctx) => { const { ph } = (await phaseProject(ctx, ctx.params.id, true)); const b = { ...ph, ...ctx.body };
  (await run('UPDATE phases SET name=?, subtitle=?, status_id=? WHERE id=?', req(b.name, 'Phase name'), str(b.subtitle, 200), (await checkStatus(b.status_id, 'phase')), ph.id)); return { ok: true }; });
route('DELETE', '/api/phases/:id', async (ctx) => { const { ph } = (await phaseProject(ctx, ctx.params.id, true)); (await run('DELETE FROM phases WHERE id=?', ph.id)); (await syncProjectDates(ph.project_id)); return { ok: true }; });
route('POST', '/api/phases/:id/duplicate', async (ctx) => {
  const { ph } = (await phaseProject(ctx, ctx.params.id, true));
  return (await tx(async () => {
    const max = (await get('SELECT MAX(sort_order) m FROM phases WHERE project_id=?', ph.project_id)).m;
    const nid = (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id) VALUES(?,?,?,?,?)', ph.project_id, `${ph.name} (copy)`, ph.subtitle, max + 1, (await defaultStatus('phase')))).id;
    const dflt = (await defaultStatus('task')); const map = new Map();
    for (const t of (await all('SELECT * FROM tasks WHERE phase_id=? ORDER BY sort_order,id', ph.id)))
      map.set(t.id, (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?)`,
        t.project_id, nid, t.kind, t.name, t.description, t.sort_order, t.planned_start, t.planned_end, t.duration, t.weight, dflt, t.owner_id, t.owner_name, t.responsible_party, t.client_visible)).id);
    for (const d of (await all('SELECT * FROM dependencies WHERE project_id=?', ph.project_id))) if (map.has(d.predecessor_id) && map.has(d.successor_id))
      (await run('INSERT INTO dependencies(project_id,predecessor_id,successor_id,type,lag,responsible_party,third_party_name,dependency_type,note,client_visible) VALUES(?,?,?,?,?,?,?,?,?,?)', d.project_id, map.get(d.predecessor_id), map.get(d.successor_id), d.type, d.lag, d.responsible_party, d.third_party_name, d.dependency_type, d.note, d.client_visible));
    (await syncProjectDates(ph.project_id)); return { id: nid };
  }));
});
route('POST', '/api/projects/:id/phases/reorder', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const ids = (ctx.body.ids || []).map(Number);
  const own = new Set((await all('SELECT id FROM phases WHERE project_id=?', p.id)).map((r) => r.id)); if (ids.length !== own.size || ids.some((i) => !own.has(i))) throw bad('ids must list every phase of this project'); (await resequence('phases', null, ids)); return { ok: true }; });

// ---------- tasks ----------
async function taskFields(b, cur, cal) {
  const m = { ...cur, ...b }; const kind = m.kind === 'milestone' ? 'milestone' : 'task';
  const t = { kind, name: req(m.name, 'Name'), description: str(m.description, 4000), owner_name: str(m.owner_name, 120), owner_id: m.owner_id ? Number(m.owner_id) : null, responsible_party: party(m.responsible_party),
    planned_start: date(m.planned_start, 'Planned start'), planned_end: date(m.planned_end, 'Planned end'), duration: m.duration ? Math.max(1, Math.round(Number(m.duration))) : null,
    actual_start: date(m.actual_start, 'Actual start'), actual_end: date(m.actual_end, 'Actual end'), weight: m.weight ? Number(m.weight) : null,
    actual_progress: Math.max(0, Math.min(1, Number(m.actual_progress) || 0)), client_visible: m.client_visible === false || m.client_visible === 0 ? 0 : 1,
    status_id: null };
  const scope = kind === 'milestone' ? 'milestone' : 'task';
  t.status_id = b.status_id !== undefined && b.status_id !== null ? (await checkStatus(b.status_id, scope)) : (cur?.status_id && (await get('SELECT 1 FROM statuses WHERE id=? AND scope=?', cur.status_id, scope)) ? cur.status_id : (await defaultStatus(scope)));
  if (b.planned_end && b.planned_start === undefined && b.duration === undefined) t.duration = null; // an end-date edit re-derives duration
  if (b.planned_start !== undefined && b.planned_end === undefined && b.duration === undefined && cur?.duration) t.duration = cur.duration; // moving start keeps duration
  if (t.planned_start && t.planned_end && t.planned_end < t.planned_start) throw bad('Planned end cannot be before planned start');
  if (t.actual_start && t.actual_end && t.actual_end < t.actual_start) throw bad('Actual end cannot be before actual start');
  if (b.planned_start !== undefined && b.planned_end !== undefined && b.duration === undefined) t.duration = null;
  normalizeTaskDates(t, cal);
  const st = (await get('SELECT category FROM statuses WHERE id=?', t.status_id));
  if (st?.category === 'done') { t.actual_progress = 1; t.actual_end = t.actual_end || today(); t.actual_start = t.actual_start || t.actual_end; }
  if (t.actual_progress >= 1 && !t.actual_end) t.actual_end = today();
  if (t.actual_progress > 0 && !t.actual_start) t.actual_start = today();
  return t;
}
const insTask = async (pid, phid, t, order) => (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_start,actual_end,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  pid, phid, t.kind, t.name, t.description, order, t.planned_start, t.planned_end, t.duration, t.actual_start, t.actual_end, t.actual_progress, t.weight, t.status_id, t.owner_id, t.owner_name, t.responsible_party, t.client_visible)).id;
route('POST', '/api/projects/:id/tasks', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const cal = (await calendarOf(p)); const ph = (await get('SELECT * FROM phases WHERE id=? AND project_id=?', Number(ctx.body.phase_id), p.id)); if (!ph) throw bad('Phase not found in this project');
  const b = { ...ctx.body }; if (!b.planned_start && !b.planned_end) { b.planned_start = (await nextStartFor(p.id, cal)); b.duration = b.duration || (b.kind === 'milestone' ? 1 : 5); }
  if (!b.planned_start && b.planned_end) b.planned_start = b.planned_end;
  const t = (await taskFields(b, {}, cal)); const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM tasks WHERE phase_id=?', ph.id)).m;
  return (await tx(async () => { const id = (await insTask(p.id, ph.id, t, max + 1)); (await syncProjectDates(p.id)); return { id }; }));
});
route('PATCH', '/api/tasks/:id', async (ctx) => {
  const { t: cur, p } = (await taskProject(ctx, ctx.params.id, true)); const cal = (await calendarOf(p)); const t = (await taskFields(ctx.body, cur, cal));
  return (await tx(async () => {
    (await run(`UPDATE tasks SET kind=?,name=?,description=?,planned_start=?,planned_end=?,duration=?,actual_start=?,actual_end=?,actual_progress=?,weight=?,status_id=?,owner_id=?,owner_name=?,responsible_party=?,client_visible=? WHERE id=?`,
      t.kind, t.name, t.description, t.planned_start, t.planned_end, t.duration, t.actual_start, t.actual_end, t.actual_progress, t.weight, t.status_id, t.owner_id, t.owner_name, t.responsible_party, t.client_visible, cur.id));
    const moved = ctx.query.cascade !== '0' && (cur.planned_start !== t.planned_start || cur.planned_end !== t.planned_end) ? (await runCascade(p.id)) : ((await syncProjectDates(p.id)), { changed: [] });
    return { ok: true, shifted: moved.changed, cyclic: !!moved.cyclic };
  }));
});
route('DELETE', '/api/tasks/:id', async (ctx) => { const { t } = (await taskProject(ctx, ctx.params.id, true)); (await run('DELETE FROM tasks WHERE id=?', t.id)); (await syncProjectDates(t.project_id)); return { ok: true }; });
route('POST', '/api/tasks/:id/duplicate', async (ctx) => {
  const { t, p } = (await taskProject(ctx, ctx.params.id, true));
  return (await tx(async () => { const id = (await insTask(p.id, t.phase_id, { ...t, name: `${t.name} (copy)`, actual_start: null, actual_end: null, actual_progress: 0, status_id: (await get('SELECT id FROM statuses WHERE scope=? AND is_default=1', t.kind === 'milestone' ? 'milestone' : 'task'))?.id }, t.sort_order + 0.5));
    (await resequence('tasks', null, (await all('SELECT id FROM tasks WHERE phase_id=? ORDER BY sort_order,id', t.phase_id)).map((r) => r.id))); (await syncProjectDates(p.id)); return { id }; }));
});
route('POST', '/api/tasks/:id/move', async (ctx) => { // move between phases and/or reorder
  const { t, p } = (await taskProject(ctx, ctx.params.id, true)); const ph = (await get('SELECT * FROM phases WHERE id=? AND project_id=?', Number(ctx.body.phase_id ?? t.phase_id), p.id)); if (!ph) throw bad('Target phase not in this project');
  (await tx(async () => { (await run('UPDATE tasks SET phase_id=? WHERE id=?', ph.id, t.id));
    const ids = (await all('SELECT id FROM tasks WHERE phase_id=? AND id<>? ORDER BY sort_order,id', ph.id, t.id)).map((r) => r.id); const idx = Math.max(0, Math.min(ids.length, Number(ctx.body.index ?? ids.length)));
    ids.splice(idx, 0, t.id); (await resequence('tasks', null, ids)); (await resequence('tasks', null, (await all('SELECT id FROM tasks WHERE phase_id=? ORDER BY sort_order,id', t.phase_id)).map((r) => r.id))); }));
  return { ok: true };
});

// ---------- dependencies ----------
function depFields(b, cur = {}) {
  const m = { ...cur, ...b }; if (!['FS', 'SS', 'FF'].includes(m.type || 'FS')) throw bad('Dependency type must be FS, SS or FF');
  const rp = party(m.responsible_party); if (rp === 'third_party' && !str(m.third_party_name)) throw bad('Third-party name is required for third-party dependencies');
  return { type: m.type || 'FS', lag: Math.round(Number(m.lag) || 0), responsible_party: rp, third_party_name: str(m.third_party_name, 200), dependency_type: str(m.dependency_type, 120), dep_status: str(m.dep_status, 60) || 'pending', note: str(m.note, 1000), client_visible: m.client_visible ? 1 : 0 };
}
route('POST', '/api/projects/:id/dependencies', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const a = Number(ctx.body.predecessor_id), b = Number(ctx.body.successor_id);
  if ((await get('SELECT COUNT(*) n FROM tasks WHERE project_id=? AND id IN (?,?)', p.id, a, b)).n !== (a === b ? 1 : 2)) throw bad('Both tasks must belong to this project');
  if (wouldCycle((await all('SELECT predecessor_id, successor_id FROM dependencies WHERE project_id=?', p.id)), a, b)) throw bad('That dependency would create a circular chain');
  const f = depFields(ctx.body);
  if ((await get('SELECT 1 FROM dependencies WHERE predecessor_id=? AND successor_id=?', a, b))) throw new HttpError(409, 'Dependency already exists');
  return (await tx(async () => { const id = (await run('INSERT INTO dependencies(project_id,predecessor_id,successor_id,type,lag,responsible_party,third_party_name,dependency_type,dep_status,note,client_visible) VALUES(?,?,?,?,?,?,?,?,?,?,?)', p.id, a, b, f.type, f.lag, f.responsible_party, f.third_party_name, f.dependency_type, f.dep_status, f.note, f.client_visible)).id;
    const r = (await runCascade(p.id)); return { id, shifted: r.changed }; }));
});
route('PATCH', '/api/dependencies/:id', async (ctx) => { const d = (await get('SELECT * FROM dependencies WHERE id=?', Number(ctx.params.id))); if (!d) throw notFound(); (await loadProject(ctx, d.project_id, { edit: true })); const f = depFields(ctx.body, d);
  (await run('UPDATE dependencies SET type=?,lag=?,responsible_party=?,third_party_name=?,dependency_type=?,dep_status=?,note=?,client_visible=? WHERE id=?', f.type, f.lag, f.responsible_party, f.third_party_name, f.dependency_type, f.dep_status, f.note, f.client_visible, d.id)); return { shifted: (await runCascade(d.project_id)).changed }; });
route('DELETE', '/api/dependencies/:id', async (ctx) => { const d = (await get('SELECT * FROM dependencies WHERE id=?', Number(ctx.params.id))); if (!d) throw notFound(); (await loadProject(ctx, d.project_id, { edit: true })); (await run('DELETE FROM dependencies WHERE id=?', d.id)); return { ok: true }; });

// ---------- project updates (can be shown to clients) ----------
route('GET', '/api/projects/:id/updates', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id)); return (await all('SELECT u.*, x.name AS author FROM project_updates u LEFT JOIN users x ON x.id=u.created_by WHERE project_id=? ORDER BY created_at DESC, id DESC', p.id)).map((u) => ({ ...u, client_visible: !!u.client_visible })); });
route('POST', '/api/projects/:id/updates', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); return { id: (await run('INSERT INTO project_updates(project_id,body,client_visible,created_by) VALUES(?,?,?,?)', p.id, req(ctx.body.body, 'Update text').slice(0, 5000), ctx.body.client_visible ? 1 : 0, ctx.user.id)).id }; });
route('PATCH', '/api/updates/:id', async (ctx) => { const u = (await get('SELECT * FROM project_updates WHERE id=?', Number(ctx.params.id))); if (!u) throw notFound(); (await loadProject(ctx, u.project_id, { edit: true }));
  (await run('UPDATE project_updates SET body=?, client_visible=? WHERE id=?', ctx.body.body ?? u.body, ctx.body.client_visible === undefined ? u.client_visible : ctx.body.client_visible ? 1 : 0, u.id)); return { ok: true }; });
route('DELETE', '/api/updates/:id', async (ctx) => { const u = (await get('SELECT * FROM project_updates WHERE id=?', Number(ctx.params.id))); if (!u) throw notFound(); (await loadProject(ctx, u.project_id, { edit: true })); (await run('DELETE FROM project_updates WHERE id=?', u.id)); return { ok: true }; });

// ---------- approvals received outside the portal (recorded by PMs; clients never approve in-app) ----------
const METHODS = ['email', 'meeting', 'phone', 'signed_document', 'message', 'other'];
const approvalFields = async (ctx, p, b, cur = {}) => {
  const m = { ...cur, ...b }; if (!METHODS.includes(m.method || 'email')) throw bad('Invalid approval method');
  const task = m.task_id ? (await get('SELECT id FROM tasks WHERE id=? AND project_id=?', Number(m.task_id), p.id)) : null; if (m.task_id && !task) throw bad('Task not found in this project');
  return [task?.id ?? null, req(m.title, 'What was approved').slice(0, 300), req(m.approved_by, 'Approved by').slice(0, 200), date(m.approved_on, 'Approval date') || (() => { throw bad('Approval date is required'); })(),
    m.method || 'email', str(m.reference, 300), str(m.note, 2000), m.client_visible ? 1 : 0];
};
route('GET', '/api/projects/:id/approvals', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id));
  return (await all('SELECT a.*, u.name AS recorded_by_name, t.name AS task_name FROM project_approvals a LEFT JOIN users u ON u.id=a.recorded_by LEFT JOIN tasks t ON t.id=a.task_id WHERE a.project_id=? ORDER BY a.approved_on DESC, a.id DESC', p.id)).map((a) => ({ ...a, client_visible: !!a.client_visible })); });
route('POST', '/api/projects/:id/approvals', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true }));
  return { id: (await run('INSERT INTO project_approvals(task_id,title,approved_by,approved_on,method,reference,note,client_visible,project_id,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?)', ...(await approvalFields(ctx, p, ctx.body)), p.id, ctx.user.id)).id }; });
const approvalOf = async (ctx) => { const a = (await get('SELECT * FROM project_approvals WHERE id=?', Number(ctx.params.id))); if (!a) throw notFound(); return { a, p: (await loadProject(ctx, a.project_id, { edit: true })) }; };
route('PATCH', '/api/approvals/:id', async (ctx) => { const { a, p } = (await approvalOf(ctx));
  (await run('UPDATE project_approvals SET task_id=?,title=?,approved_by=?,approved_on=?,method=?,reference=?,note=?,client_visible=? WHERE id=?', ...(await approvalFields(ctx, p, ctx.body, { ...a, client_visible: !!a.client_visible })), a.id)); return { ok: true }; });
route('DELETE', '/api/approvals/:id', async (ctx) => { const { a } = (await approvalOf(ctx)); (await run('DELETE FROM project_approvals WHERE id=?', a.id)); return { ok: true }; });

// ---------- share links + client portal ----------
export const VIS_KEYS = ['overview', 'status', 'progress', 'phases', 'tasks', 'percentages', 'plannedDates', 'milestones', 'dependencies', 'thirdParty', 'updates', 'deliverables', 'approvals'];
const cleanVis = (v = {}) => Object.fromEntries(VIS_KEYS.map((k) => [k, v[k] === true])); // deny by default
const linkOut = (l) => ({ id: l.id, label: l.label, token_hint: l.token_hint, visibility: json(l.visibility, {}), expires_at: l.expires_at, revoked_at: l.revoked_at, last_viewed_at: l.last_viewed_at, created_at: l.created_at,
  active: !l.revoked_at && (!l.expires_at || l.expires_at > new Date().toISOString()) });
const portalUrl = (ctx, token) => `${process.env.PUBLIC_URL || `http://${ctx.req.headers.host}`}/#/portal/${token}`;
route('GET', '/api/projects/:id/share-links', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); return (await all('SELECT * FROM share_links WHERE project_id=? ORDER BY id DESC', p.id)).map(linkOut); });
route('POST', '/api/projects/:id/share-links', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const token = newToken(); const exp = ctx.body.expires_at ? new Date(ctx.body.expires_at) : null; if (exp && isNaN(exp)) throw bad('Invalid expiry date');
  const id = (await run('INSERT INTO share_links(project_id,label,token_hash,token_hint,visibility,expires_at,created_by) VALUES(?,?,?,?,?,?,?)', p.id, str(ctx.body.label, 120), hashToken(token), token.slice(-4), JSON.stringify(cleanVis(ctx.body.visibility)), exp ? exp.toISOString() : null, ctx.user.id)).id;
  return { id, token, url: portalUrl(ctx, token) }; // the raw token is shown only now; only its hash is stored
});
const linkOf = async (ctx) => { const l = (await get('SELECT * FROM share_links WHERE id=?', Number(ctx.params.id))); if (!l) throw notFound(); (await loadProject(ctx, l.project_id, { edit: true })); return l; };
route('PATCH', '/api/share-links/:id', async (ctx) => { const l = (await linkOf(ctx)); const exp = ctx.body.expires_at === undefined ? l.expires_at : ctx.body.expires_at ? new Date(ctx.body.expires_at).toISOString() : null;
  (await run('UPDATE share_links SET label=?, visibility=?, expires_at=? WHERE id=?', ctx.body.label ?? l.label, JSON.stringify(cleanVis(ctx.body.visibility ?? json(l.visibility, {}))), exp, l.id)); return { ok: true }; });
route('POST', '/api/share-links/:id/revoke', async (ctx) => { const l = (await linkOf(ctx)); (await run('UPDATE share_links SET revoked_at=? WHERE id=?', new Date().toISOString(), l.id)); return { ok: true }; });
route('POST', '/api/share-links/:id/regenerate', async (ctx) => { const l = (await linkOf(ctx)); const token = newToken(); (await run('UPDATE share_links SET token_hash=?, token_hint=?, revoked_at=NULL, last_viewed_at=NULL WHERE id=?', hashToken(token), token.slice(-4), l.id)); return { token, url: portalUrl(ctx, token) }; });
route('DELETE', '/api/share-links/:id', async (ctx) => { const l = (await linkOf(ctx)); (await run('DELETE FROM share_links WHERE id=?', l.id)); return { ok: true }; });

async function resolveLink(ctx) {
  rateLimit(`portal:${ctx.ip}`, 240, 60e3);
  const l = (await get('SELECT * FROM share_links WHERE token_hash=?', hashToken(ctx.params.token)));
  if (!l || l.revoked_at || (l.expires_at && l.expires_at < new Date().toISOString())) { rateLimit(`portal-miss:${ctx.ip}`, 30, 10 * 60e3); throw notFound('This link is not valid'); }
  return l;
}
// The portal DTO is built from an allow-list: nothing is included unless the matching visibility flag is on.
export async function buildPortalView(l) {
  const v = cleanVis(json(l.visibility, {})); const p = (await get('SELECT * FROM projects WHERE id=?', l.project_id)); const c = (await computeProject(p));
  const client = (await get('SELECT name FROM clients WHERE id=?', p.client_id)); const sm = new Map((await all('SELECT * FROM statuses')).map((s) => [s.id, s]));
  const stat = (id) => (v.status && sm.get(id) ? { name: sm.get(id).name, color: sm.get(id).color } : undefined);
  const out = { visibility: v, project: { name: p.name, client: client.name } };
  if (v.overview) Object.assign(out.project, { description: p.description, kickoff_date: v.plannedDates ? p.kickoff_date : undefined });
  if (v.status) out.project.status = stat(p.status_id), out.project.health = c.project.health;
  if (v.progress) out.project.progress = c.project.actual_progress;
  if (v.plannedDates) Object.assign(out.project, { planned_start: c.project.computed_start, planned_end: c.project.computed_end, expected_completion: p.expected_completion });
  const showTask = (t) => t.client_visible && (t.kind === 'milestone' ? v.milestones : v.tasks);
  const visTasks = c.tasks.filter(showTask); const ids = new Set(visTasks.map((t) => t.id));
  const shape = (t) => ({ id: t.id, name: t.name, kind: t.kind, phase_id: t.phase_id, status: stat(t.status_id), health: v.status ? t.health : undefined,
    progress: v.percentages ? t.actual_progress : undefined, planned_progress: v.percentages ? t.planned_progress : undefined,
    planned_start: v.plannedDates ? t.planned_start : undefined, planned_end: v.plannedDates ? t.planned_end : undefined, responsible_party: v.dependencies ? t.responsible_party : undefined });
  if (v.phases) out.phases = c.phases.map((ph) => ({ id: ph.id, name: ph.name, subtitle: ph.subtitle, status: stat(ph.status_id), health: v.status ? ph.health : undefined, progress: v.progress ? ph.actual_progress : undefined,
    planned_start: v.plannedDates ? ph.planned_start : undefined, planned_end: v.plannedDates ? ph.planned_end : undefined }));
  out.tasks = visTasks.map(shape);
  if (!v.phases) out.tasks.forEach((t) => delete t.phase_id);
  if (v.dependencies) out.dependencies = c.dependencies.filter((d) => ids.has(d.predecessor_id) && ids.has(d.successor_id) && d.client_visible).map((d) => ({ predecessor_id: d.predecessor_id, successor_id: d.successor_id, type: d.type, responsible_party: d.responsible_party,
    status: d.dep_status, ...(v.thirdParty && d.responsible_party === 'third_party' ? { third_party_name: d.third_party_name, dependency_type: d.dependency_type } : {}) }));
  if (v.updates) out.updates = (await all('SELECT body, created_at FROM project_updates WHERE project_id=? AND client_visible=1 ORDER BY created_at DESC, id DESC LIMIT 50', p.id));
  if (v.approvals) out.approvals = (await all('SELECT title, approved_by, approved_on, method FROM project_approvals WHERE project_id=? AND client_visible=1 ORDER BY approved_on DESC, id DESC', p.id));
  if (v.deliverables) out.files = (await all("SELECT id, name, size, created_at FROM files WHERE owner_type='project' AND owner_id=? AND client_visible=1 ORDER BY id DESC", p.id));
  out.calendar = v.plannedDates ? { weekend: c.calendar.weekend } : undefined; out.today = c.project.status_date_effective;
  return out;
}
route('GET', '/api/portal/:token', async (ctx) => {
  const l = (await resolveLink(ctx)); (await run('UPDATE share_links SET last_viewed_at=? WHERE id=?', new Date().toISOString(), l.id));
  ctx.headers['X-Robots-Tag'] = 'noindex, nofollow'; return (await buildPortalView(l));
}, { public: true });
route('GET', '/api/portal/:token/files/:fid', async (ctx) => {
  const l = (await resolveLink(ctx)); const v = cleanVis(json(l.visibility, {})); if (!v.deliverables) throw notFound();
  const f = (await get("SELECT * FROM files WHERE id=? AND owner_type='project' AND owner_id=? AND client_visible=1", Number(ctx.params.fid), l.project_id)); if (!f) throw notFound();
  return { __file: true, buffer: (await readBlob(f.path)), type: f.mime || 'application/octet-stream', name: f.name };
}, { public: true });

// ---------- Excel: templates, export, import ----------
const projectTemplate = async (pid) => (await get('SELECT * FROM excel_templates WHERE project_id=? ORDER BY id DESC', pid)) || (await get('SELECT * FROM excel_templates WHERE is_default=1'));
async function buildExport(ctx, p) {
  const tpl = (await projectTemplate(p.id)); if (!tpl) throw bad('No Excel template is available for this project');
  const c = (await computeProject(p)); const cal = c.calendar; const sm = new Map((await all('SELECT * FROM statuses')).map((s) => [s.id, s]));
  const phases = c.phases.map((ph) => ({ name: ph.name, subtitle: ph.subtitle, tasks: c.tasks.filter((t) => t.phase_id === ph.id).map((t) => ({
    name: t.name, days: t.duration || networkdays(t.planned_start, t.planned_end, cal.weekend, cal.holidays), pStart: t.planned_start, pEnd: t.planned_end, aStart: t.actual_start, aEnd: t.actual_end, progress: sm.get(t.status_id)?.category === 'done' ? 1 : t.actual_progress })) })).filter((ph) => ph.tasks.length);
  if (!phases.length) throw bad('Add at least one task before exporting');
  const buf = (await readBlob(tpl.path));
  return exportWithTemplate(buf, { project: { name: p.name, kickoff: p.kickoff_date || c.project.computed_start, statusDate: c.project.status_date_effective, note: p.note, weekend: cal.weekend }, phases }, json(tpl.manifest, DEFAULT_MANIFEST));
}
route('GET', '/api/projects/:id/export', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id)); const fmt = ctx.query.format === 'pdf' ? 'pdf' : 'xlsx'; const out = await buildExport(ctx, p);
  const base = p.name.replace(/[^\w\- ]+/g, '').trim() || 'project';
  if (fmt === 'xlsx') return { __file: true, buffer: out.buffer, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx` };
  return { __file: true, buffer: await convertToPdf(out.buffer, 'xlsx'), type: 'application/pdf', name: `${base}.pdf` };
});
route('GET', '/api/projects/:id/export-check', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id)); const out = await buildExport(ctx, p); return { warnings: out.warnings, extendedWeeks: out.extendedWeeks }; });

const saveUpload = async (buf) => (await saveBlob(buf));
const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;
route('POST', '/api/projects/:id/template', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); if (!isZip(ctx.raw)) throw bad('Upload an .xlsx workbook');
  const sheets = await listSheets(ctx.raw).catch(() => { throw bad('Could not read that workbook'); });
  const manifest = ctx.query.manifest ? json(ctx.query.manifest) : DEFAULT_MANIFEST; if (!sheets.some((s) => s.name === manifest.sheet)) throw bad(`Workbook has no sheet named "${manifest.sheet}" (required by the template manifest)`);
  const file = await saveUpload(ctx.raw, ctx.query.name, '.xlsx');
  return { id: (await run('INSERT INTO excel_templates(project_id,name,path,manifest,sha256) VALUES(?,?,?,?,?)', p.id, str(ctx.query.name, 120) || 'Project template', file, JSON.stringify(manifest), crypto.createHash('sha256').update(ctx.raw).digest('hex'))).id };
}, { raw: true });
route('GET', '/api/excel-templates', async (ctx) => (await all('SELECT id,project_id,name,is_default,created_at FROM excel_templates WHERE project_id IS NULL OR is_default=1')).map((t) => ({ ...t, is_default: !!t.is_default })));
route('POST', '/api/excel-templates', async (ctx) => { // admin: replace the system default workbook
  requireRole(ctx, 'super_admin'); if (!isZip(ctx.raw)) throw bad('Upload an .xlsx workbook'); const manifest = ctx.query.manifest ? json(ctx.query.manifest) : DEFAULT_MANIFEST;
  const sheets = await listSheets(ctx.raw).catch(() => { throw bad('Could not read that workbook'); }); if (!sheets.some((s) => s.name === manifest.sheet)) throw bad(`Workbook has no sheet named "${manifest.sheet}"`);
  const file = await saveUpload(ctx.raw, '', '.xlsx'); return (await tx(async () => { (await run('UPDATE excel_templates SET is_default=0 WHERE project_id IS NULL')); return { id: (await run('INSERT INTO excel_templates(name,path,manifest,is_default) VALUES(?,?,?,1)', str(ctx.query.name, 120) || 'Default template', file, JSON.stringify(manifest))).id }; }));
}, { raw: true });

route('POST', '/api/import/upload', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); if (!isZip(ctx.raw)) throw bad('Upload an .xlsx workbook');
  const file = await saveUpload(ctx.raw, '', '.xlsx'); const fid = (await run("INSERT INTO files(owner_type,owner_id,name,path,size,created_by) VALUES('import',NULL,?,?,?,?)", str(ctx.query.name, 200) || 'import.xlsx', file, ctx.raw.length, ctx.user.id)).id;
  const pv = await previewImport(ctx.raw).catch((e) => { throw bad('Could not read that workbook: ' + e.message); }); return { file_id: fid, ...pv };
}, { raw: true });
const importFile = async (ctx, id) => { const f = (await get("SELECT * FROM files WHERE id=? AND owner_type='import' AND created_by=?", Number(id), ctx.user.id)); if (!f) throw notFound('Upload not found – upload the workbook again'); return f; };
route('POST', '/api/import/preview', async (ctx) => { requireRole(ctx, 'super_admin', 'project_manager'); const f = (await importFile(ctx, ctx.body.file_id));
  return previewImport((await readBlob(f.path)), { sheet: ctx.body.sheet, headerRow: ctx.body.headerRow, firstRow: ctx.body.firstRow, map: ctx.body.map }); });
route('POST', '/api/import/commit', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const b = ctx.body; const f = (await importFile(ctx, b.file_id)); const buf = (await readBlob(f.path));
  const pv = await previewImport(buf, { sheet: b.sheet, headerRow: b.headerRow, firstRow: b.firstRow, map: b.map });
  const blocking = pv.rows.filter((r) => !r.days && !(r.pStart && r.pEnd)); if (blocking.length) throw bad(`Rows ${blocking.map((r) => r.row).join(', ')} have no duration or planned dates`);
  if (!pv.rows.length) throw bad('No tasks were found in the selected range');
  if (!(await get('SELECT 1 FROM clients WHERE id=?', Number(b.client_id)))) throw bad('Choose a client');
  const kickoff = date(b.kickoff_date, 'Kick-off date') || pv.kickoff || pv.rows[0].pStart || today();
  const cal = b.calendar_id ? (await calendarOf({ calendar_id: Number(b.calendar_id) })) : (await calendarOf({}));
  const taskDefault = (await defaultStatus('task')); const byCat = async (cat, scope) => (await get('SELECT id FROM statuses WHERE scope=? AND category=? ORDER BY sort_order LIMIT 1', scope, cat))?.id ?? (await defaultStatus(scope));
  return (await tx(async () => {
    const pid = (await run('INSERT INTO projects(client_id,pm_id,name,kickoff_date,status_id,calendar_id,note,status_date) VALUES(?,?,?,?,?,?,?,?)', Number(b.client_id), b.pm_id ? Number(b.pm_id) : (ctx.user.role === 'project_manager' ? ctx.user.id : null),
      req(b.name || pv.projectName, 'Project name'), kickoff, (await byCat('active', 'project')), cal.id || null, str(pv.note, 4000), date(b.status_date, 'Status date') || (b.keep_status_date ? pv.statusDate : null))).id; // default: measure progress as of today
    const phaseIds = new Map(); let order = 0; let prev = null; const created = [];
    for (const r of pv.rows) {
      const key = `${r.phase.name}|${r.phase.subtitle}`; if (!phaseIds.has(key)) phaseIds.set(key, (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id) VALUES(?,?,?,?,?)', pid, r.phase.name, r.phase.subtitle || null, phaseIds.size + 1, (await defaultStatus('phase')))).id);
      let start = r.pStart || (prev ? workdayIntl(prev.planned_end, 1, cal.weekend, cal.holidays) : nextWorkday(kickoff, cal.weekend, cal.holidays)); const days = r.days || networkdays(r.pStart, r.pEnd, cal.weekend, cal.holidays) || 1;
      const end = r.pEnd || workdayIntl(start, days - 1, cal.weekend, cal.holidays); const done = r.progress >= 1 || /completed/i.test(r.status || '');
      const t = { kind: 'task', name: r.name, description: null, planned_start: start, planned_end: end, duration: days, actual_start: r.aStart, actual_end: r.aEnd, actual_progress: done ? 1 : r.progress || 0, weight: null,
        status_id: done ? (await byCat('done', 'task')) : (r.aStart || r.progress > 0) ? (await byCat('active', 'task')) : taskDefault, owner_id: null, owner_name: null, responsible_party: 'trendlix', client_visible: 1 };
      const id = (await insTask(pid, phaseIds.get(key), t, ++order)); created.push({ id, ...t }); prev = t;
    }
    if (b.chain_deps !== false) for (let i = 1; i < created.length; i++) if (created[i].planned_start === workdayIntl(created[i - 1].planned_end, 1, cal.weekend, cal.holidays))
      (await run('INSERT INTO dependencies(project_id,predecessor_id,successor_id,type,lag) VALUES(?,?,?,?,?)', pid, created[i - 1].id, created[i].id, 'FS', 0));
    (await run("UPDATE files SET owner_type='project_import', owner_id=? WHERE id=?", pid, f.id));
    if (b.save_as_template !== false) (await run('INSERT INTO excel_templates(project_id,name,path,manifest,sha256) VALUES(?,?,?,?,?)', pid, f.name, f.path, JSON.stringify({ ...DEFAULT_MANIFEST, sheet: pv.sheet,
      task: { ...DEFAULT_MANIFEST.task, firstRow: pv.firstRow, protoRow: Math.min(pv.firstRow + 1, pv.lastRow), lastRow: pv.lastRow, totalRow: pv.lastRow + 2 } }), crypto.createHash('sha256').update(buf).digest('hex')));
    (await syncProjectDates(pid)); return { id: pid, imported: created.length, warnings: pv.issues };
  }));
});

// ---------- reports ----------
const HEALTH_LABEL = { on_track: 'On track', at_risk: 'At risk', delayed: 'Delayed', on_hold: 'On hold', completed: 'Completed', not_started: 'Not started', cancelled: 'Cancelled' };
async function reportRows(ctx) {
  const q = ctx.query; let rows = await filterAsync(await all('SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.is_template=0 AND p.archived=0'), async (p) => (await canView(ctx.user, p)));
  if (q.client_id) rows = rows.filter((p) => p.client_id === Number(q.client_id)); if (q.pm_id) rows = rows.filter((p) => p.pm_id === Number(q.pm_id)); if (q.status_id) rows = rows.filter((p) => p.status_id === Number(q.status_id));
  if (q.from) rows = rows.filter((p) => !p.planned_end || p.planned_end >= q.from); if (q.to) rows = rows.filter((p) => !p.planned_start || p.planned_start <= q.to);
  const pms = new Map((await all('SELECT id,name FROM users')).map((u) => [u.id, u.name])); const st = new Map((await all('SELECT id,name FROM statuses')).map((s) => [s.id, s.name]));
  let out = await mapAsync(rows, async (p) => { const c = (await computeProject(p)); return { id: p.id, project: p.name, client: p.client_name, pm: pms.get(p.pm_id) || '', status_id: p.status_id, status: st.get(p.status_id) || '', health: c.project.health, planned_progress: c.project.planned_progress, actual_progress: c.project.actual_progress,
    planned_start: p.planned_start, planned_end: p.planned_end, expected_completion: p.expected_completion, phases: c.phases.length, tasks: c.tasks.filter((t) => t.kind === 'task').length, milestones: c.tasks.filter((t) => t.kind === 'milestone').length, overdue_tasks: c.tasks.filter((t) => t.overdue).length }; });
  if (q.health) out = out.filter((r) => r.health === q.health);
  return out.sort((a, b) => a.client.localeCompare(b.client) || a.project.localeCompare(b.project));
}
route('GET', '/api/reports/projects', async (ctx) => (await reportRows(ctx)));
route('GET', '/api/reports/projects/export', async (ctx) => {
  const rows = (await reportRows(ctx)).map((r) => ({ ...r, health: HEALTH_LABEL[r.health] || r.health, gap: r.actual_progress - r.planned_progress }));
  const filters = (await mapAsync([['client_id', 'SELECT name n FROM clients WHERE id=?'], ['pm_id', 'SELECT name n FROM users WHERE id=?'], ['status_id', 'SELECT name n FROM statuses WHERE id=?']], async ([k, sql]) => ctx.query[k] && (await get(sql, Number(ctx.query[k])))?.n)).filter(Boolean);
  if (ctx.query.health) filters.push(HEALTH_LABEL[ctx.query.health]); if (ctx.query.from || ctx.query.to) filters.push(`${ctx.query.from || '…'} → ${ctx.query.to || '…'}`);
  const buf = await buildReportXlsx({ title: 'Trendlix — Project portfolio report', subtitle: `Generated ${today()} · ${rows.length} project(s)${filters.length ? ' · Filters: ' + filters.join(', ') : ''}`,
    columns: [{ key: 'client', label: 'Client', width: 20 }, { key: 'project', label: 'Project', width: 30 }, { key: 'pm', label: 'Project manager', width: 18 }, { key: 'status', label: 'Status', width: 13 }, { key: 'health', label: 'Health', width: 12 },
      { key: 'planned_progress', label: 'Planned %', width: 10, type: 'pct' }, { key: 'actual_progress', label: 'Actual %', width: 10, type: 'pct' }, { key: 'gap', label: 'Gap', width: 9, type: 'pct' },
      { key: 'planned_start', label: 'Start', width: 12, type: 'date' }, { key: 'planned_end', label: 'Planned end', width: 12, type: 'date' }, { key: 'expected_completion', label: 'Expected completion', width: 13, type: 'date' },
      { key: 'phases', label: 'Phases', width: 8, type: 'int' }, { key: 'tasks', label: 'Tasks', width: 8, type: 'int' }, { key: 'milestones', label: 'Milestones', width: 10, type: 'int' }, { key: 'overdue_tasks', label: 'Overdue', width: 9, type: 'int' }], rows });
  const name = `Trendlix portfolio report ${today()}`;
  if (ctx.query.format === 'pdf') return { __file: true, buffer: await convertToPdf(buf, 'xlsx'), type: 'application/pdf', name: `${name}.pdf` };
  return { __file: true, buffer: buf, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${name}.xlsx` };
});
