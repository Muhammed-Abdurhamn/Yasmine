import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { route, bad, forbidden, notFound, rateLimit, HttpError } from '../lib/http.js';
import { all, get, run, tx, json, saveBlob, readBlob, removeBlob, filterAsync, mapAsync, DEFAULT_CLIENT_VIEW } from '../lib/db.js';
import { newToken, hashToken, sealToken, openToken } from '../lib/auth.js';
import { email as vEmail, phone as vPhone, url as vUrl } from '../lib/validate.js';
import { loadProject, computeProject, calendarOf, canView, canEdit, requireRole, syncProjectDates, runCascade, normalizeTaskDates, nextStartFor, resequence, duplicateProject, isAdmin, permissionsFor, taskAccess, isAssignedOnly, visibleTaskIds, accessOf, capAccess, ACCESS, canWork } from '../lib/service.js';
import { cleanTypeId, cleanRecurrence, defaultTypeId, setAssignees, assigneesOf, afterTaskSaved } from '../lib/taskhooks.js';
import { logActivity } from '../lib/activity.js';
import { requestShare } from '../lib/publish.js';
import { portalClientData } from './client.js';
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
// level: 'own' = change this task (assigned-only members may change their own tasks); 'work' = any task work incl. structure moves; true = project edit; falsy = view.
const taskProject = async (ctx, id, level) => { const t = (await get('SELECT * FROM tasks WHERE id=?', Number(id))); if (!t) throw notFound('Task not found');
  if (level === 'own' || !level) { const p = await loadProject(ctx, t.project_id, { assignedOk: true }); if (!(await taskAccess(ctx.user, p, t.id, level ? 'edit' : 'view'))) throw forbidden(level ? 'You can view this task but not change it' : 'You cannot see this task'); return { t, p }; }
  return { t, p: (await loadProject(ctx, t.project_id, level === 'work' ? { work: true } : { edit: true })) }; };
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
  const p = (await loadProject(ctx, ctx.params.id, { assignedOk: true })); const c = (await computeProject(p)); const client = (await get('SELECT id,name FROM clients WHERE id=?', p.client_id));
  const members = (await all('SELECT u.id,u.name,u.role,m.access FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=?', p.id)).map((m) => ({ ...m, access: capAccess(m.role, m.access) }));
  const only = await visibleTaskIds(ctx.user, p);
  if (only) { // assigned-only: their tasks and subtasks, the phases those sit in; nothing else about the project
    c.tasks = c.tasks.filter((t) => only.has(t.id)).map((t) => (t.parent_id && !only.has(t.parent_id) ? { ...t, parent_id: null } : t));
    const phs = new Set(c.tasks.map((t) => t.phase_id)); c.phases = c.phases.filter((ph) => phs.has(ph.id)); const fs = new Set(c.phases.map((ph) => ph.folder_id)); c.folders = c.folders.filter((f) => fs.has(f.id));
    c.dependencies = c.dependencies.filter((d) => only.has(d.predecessor_id) && only.has(d.successor_id));
  }
  const tpl = (await get('SELECT id,name FROM excel_templates WHERE project_id=?', p.id)) || (await get('SELECT id,name FROM excel_templates WHERE is_default=1'));
  const ids = c.tasks.map((t) => t.id); const inList = ids.length ? ids.join(',') : '0';
  const asg = new Map(); for (const r of (await all(`SELECT task_id, user_id FROM task_assignees WHERE task_id IN (${inList})`))) { if (!asg.has(r.task_id)) asg.set(r.task_id, []); asg.get(r.task_id).push(r.user_id); }
  const chk = new Map((await all(`SELECT task_id, COUNT(*)::int AS total, SUM(done)::int AS done FROM checklist_items WHERE task_id IN (${inList}) GROUP BY task_id`)).map((r) => [r.task_id, r]));
  const cmt = new Map((await all(`SELECT task_id, COUNT(*)::int AS n FROM comments WHERE deleted=0 AND task_id IN (${inList}) GROUP BY task_id`)).map((r) => [r.task_id, r.n]));
  c.tasks.forEach((t) => { t.assignees = asg.get(t.id) || []; t.checklist = chk.get(t.id) ? { total: chk.get(t.id).total, done: chk.get(t.id).done || 0 } : null; t.comment_count = cmt.get(t.id) || 0; t.recurrence = json(t.recurrence, null); });
  const perms = (await permissionsFor(ctx.user, p));
  return { ...c, client, members: only ? [] : members, ...perms, excel_template: only ? null : tpl, custom_fields: (await fieldsFor(p.id)), client_view: clientView(p) };
});
const projectFields = async (b, cur = {}) => {
  const m = { ...cur, ...b }; if (!(await get('SELECT 1 FROM clients WHERE id=?', Number(m.client_id)))) throw bad('Client is required');
  return { client_id: Number(m.client_id), pm_id: m.pm_id ? Number(m.pm_id) : null, name: req(m.name, 'Project name'), description: str(m.description, 8000), kickoff_date: date(m.kickoff_date, 'Kick-off date'),
    expected_completion: date(m.expected_completion, 'Expected completion'), status_id: (await checkStatus(m.status_id ?? (await defaultStatus('project')), 'project')), calendar_id: m.calendar_id ? Number(m.calendar_id) : null,
    note: str(m.note, 4000), status_date: date(m.status_date, 'Status date'),
    contact_name: str(m.contact_name, 120), contact_email: vEmail(m.contact_email, 'Contact email'), contact_phone: vPhone(m.contact_phone, 'Contact phone number') };
};
export const clientView = (p) => ({ ...DEFAULT_CLIENT_VIEW, ...json(p?.client_view, {}) });
route('POST', '/api/projects', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const b = ctx.body;
  if (b.from_project_id) { // create from an existing project / reusable template
    const src = (await loadProject(ctx, b.from_project_id));
    return { id: (await duplicateProject(src, { name: req(b.name, 'Project name'), client_id: Number(b.client_id) || src.client_id, kickoff_date: date(b.kickoff_date, 'Kick-off date'), pm_id: b.pm_id ? Number(b.pm_id) : (ctx.user.role === 'project_manager' ? ctx.user.id : src.pm_id), reset_progress: b.reset_progress !== false })) };
  }
  const f = (await projectFields({ pm_id: ctx.user.role === 'project_manager' ? ctx.user.id : null, ...b }));
  const id = (await run(`INSERT INTO projects(client_id,pm_id,name,description,kickoff_date,expected_completion,status_id,calendar_id,note,status_date,is_template,contact_name,contact_email,contact_phone,client_view) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    f.client_id, f.pm_id, f.name, f.description, f.kickoff_date, f.expected_completion, f.status_id, f.calendar_id, f.note, f.status_date, b.is_template ? 1 : 0, f.contact_name, f.contact_email, f.contact_phone, JSON.stringify(DEFAULT_CLIENT_VIEW))).id;
  return { id };
});
route('PATCH', '/api/projects/:id', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true }));
  if (ctx.body.pm_id !== undefined && ctx.user.role !== 'super_admin' && Number(ctx.body.pm_id) !== p.pm_id) throw forbidden('Only a Super Admin can reassign the project manager');
  const f = (await projectFields(ctx.body, p));
  (await run(`UPDATE projects SET client_id=?,pm_id=?,name=?,description=?,kickoff_date=?,expected_completion=?,status_id=?,calendar_id=?,note=?,status_date=?,contact_name=?,contact_email=?,contact_phone=? WHERE id=?`, f.client_id, f.pm_id, f.name, f.description, f.kickoff_date, f.expected_completion, f.status_id, f.calendar_id, f.note, f.status_date, f.contact_name, f.contact_email, f.contact_phone, p.id));
  if (ctx.body.members) (await tx(async () => { (await run('DELETE FROM project_members WHERE project_id=?', p.id));
    for (const m of ctx.body.members) { const uid = Number(typeof m === 'object' ? m.user_id : m); const u = await get('SELECT id, role FROM users WHERE id=?', uid); if (!u) continue;
      await run('INSERT INTO project_members(project_id,user_id,access) VALUES(?,?,?) ON CONFLICT (project_id,user_id) DO UPDATE SET access=EXCLUDED.access', p.id, uid, capAccess(u.role, typeof m === 'object' ? m.access : null)); } }));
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
  const folder = (await folderRef(p.id, ctx.body.folder_id)); const top = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM folders WHERE project_id=?', p.id)).m;
  return { id: (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id,folder_id) VALUES(?,?,?,?,?,?)', p.id, req(ctx.body.name, 'Phase name'), str(ctx.body.subtitle, 200), Math.max(max, folder ? 0 : top) + 1, (await defaultStatus('phase')), folder)).id };
});
route('PATCH', '/api/phases/:id', async (ctx) => { const { ph } = (await phaseProject(ctx, ctx.params.id, true)); const b = { ...ph, ...ctx.body };
  const folder = ctx.body.folder_id !== undefined ? (await folderRef(ph.project_id, ctx.body.folder_id)) : ph.folder_id;
  (await run('UPDATE phases SET name=?, subtitle=?, status_id=?, folder_id=? WHERE id=?', req(b.name, 'Phase name'), str(b.subtitle, 200), (await checkStatus(b.status_id, 'phase')), folder, ph.id));
  if (folder !== ph.folder_id) (await resequenceTop(ph.project_id)); return { ok: true }; });
route('DELETE', '/api/phases/:id', async (ctx) => { const { ph } = (await phaseProject(ctx, ctx.params.id, true)); (await run('DELETE FROM phases WHERE id=?', ph.id)); (await syncProjectDates(ph.project_id)); return { ok: true }; });
route('POST', '/api/phases/:id/duplicate', async (ctx) => {
  const { ph } = (await phaseProject(ctx, ctx.params.id, true));
  return (await tx(async () => {
    const max = (await get('SELECT MAX(sort_order) m FROM phases WHERE project_id=?', ph.project_id)).m;
    const nid = (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id,folder_id) VALUES(?,?,?,?,?,?)', ph.project_id, `${ph.name} (copy)`, ph.subtitle, ph.sort_order + 0.5, (await defaultStatus('phase')), ph.folder_id)).id;
    const dflt = (await defaultStatus('task')); const map = new Map(); const src = (await all('SELECT * FROM tasks WHERE phase_id=? ORDER BY sort_order,id', ph.id));
    for (const t of src)
      map.set(t.id, (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible,department_id,custom) VALUES(?,?,'task',?,?,?,?,?,?,0,?,?,?,?,?,?,?,?)`,
        t.project_id, nid, t.name, t.description, t.sort_order, t.planned_start, t.planned_end, t.duration, t.weight, dflt, t.owner_id, t.owner_name, t.responsible_party, t.client_visible, t.department_id, t.custom)).id);
    for (const t of src) if (t.parent_id && map.has(t.parent_id)) (await run('UPDATE tasks SET parent_id=? WHERE id=?', map.get(t.parent_id), map.get(t.id)));
    (await resequenceSiblings(ph.project_id, ph.folder_id));
    for (const d of (await all('SELECT * FROM dependencies WHERE project_id=?', ph.project_id))) if (map.has(d.predecessor_id) && map.has(d.successor_id))
      (await run('INSERT INTO dependencies(project_id,predecessor_id,successor_id,type,lag,responsible_party,third_party_name,dependency_type,note,client_visible) VALUES(?,?,?,?,?,?,?,?,?,?)', d.project_id, map.get(d.predecessor_id), map.get(d.successor_id), d.type, d.lag, d.responsible_party, d.third_party_name, d.dependency_type, d.note, d.client_visible));
    (await syncProjectDates(ph.project_id)); return { id: nid };
  }));
});
// ---------- folders: group phases (and their tasks) whenever needed ----------
async function folderRef(pid, id) { if (id == null || id === '') return null; const f = (await get('SELECT id FROM folders WHERE id=? AND project_id=?', Number(id), pid)); if (!f) throw bad('Folder not found in this project'); return f.id; }
/** Top level of a project = folders and phases that are not in a folder, ordered together. */
async function topItems(pid) {
  const fs = (await all('SELECT id, sort_order FROM folders WHERE project_id=?', pid)).map((f) => ({ type: 'folder', ...f }));
  const ps = (await all('SELECT id, sort_order FROM phases WHERE project_id=? AND folder_id IS NULL', pid)).map((f) => ({ type: 'phase', ...f }));
  return [...fs, ...ps].sort((a, b) => a.sort_order - b.sort_order || (a.type === 'folder' ? -1 : 1) || a.id - b.id);
}
async function resequenceTop(pid, list) { list = list || (await topItems(pid)); for (const [i, it] of list.entries()) await run(`UPDATE ${it.type === 'folder' ? 'folders' : 'phases'} SET sort_order=? WHERE id=?`, i + 1, it.id); }
async function resequenceSiblings(pid, folderId) {
  if (folderId == null) return resequenceTop(pid);
  const ids = (await all('SELECT id FROM phases WHERE project_id=? AND folder_id=? ORDER BY sort_order,id', pid, folderId)).map((r) => r.id); (await resequence('phases', null, ids));
}
route('POST', '/api/projects/:id/folders', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const items = (await topItems(p.id));
  const id = (await run('INSERT INTO folders(project_id,name,color,sort_order) VALUES(?,?,?,?)', p.id, req(ctx.body.name, 'Folder name').slice(0, 120), str(ctx.body.color, 20), (items.at(-1)?.sort_order || 0) + 1)).id;
  for (const pid of ctx.body.phase_ids || []) (await run('UPDATE phases SET folder_id=? WHERE id=? AND project_id=?', id, Number(pid), p.id));
  (await resequenceTop(p.id)); return { id };
});
const folderOf = async (ctx) => { const f = (await get('SELECT * FROM folders WHERE id=?', Number(ctx.params.id))); if (!f) throw notFound('Folder not found'); (await loadProject(ctx, f.project_id, { edit: true })); return f; };
route('PATCH', '/api/folders/:id', async (ctx) => { const f = (await folderOf(ctx)); (await run('UPDATE folders SET name=?, color=? WHERE id=?', req(ctx.body.name ?? f.name, 'Folder name').slice(0, 120), ctx.body.color !== undefined ? str(ctx.body.color, 20) : f.color, f.id)); return { ok: true }; });
route('DELETE', '/api/folders/:id', async (ctx) => { // the folder goes; its phases and tasks stay, back at the top level where the folder was
  const f = (await folderOf(ctx)); const phs = (await all('SELECT id FROM phases WHERE folder_id=? ORDER BY sort_order,id', f.id));
  for (const [i, ph] of phs.entries()) (await run('UPDATE phases SET folder_id=NULL, sort_order=? WHERE id=?', f.sort_order + (i + 1) / (phs.length + 1), ph.id));
  (await run('DELETE FROM folders WHERE id=?', f.id)); (await resequenceTop(f.project_id)); return { ok: true };
});
// Drag and drop: place a phase or folder before another item, or drop a phase into a folder / back to the top level.
route('POST', '/api/projects/:id/structure/move', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const b = ctx.body; const type = b.type === 'folder' ? 'folder' : 'phase'; const id = Number(b.id);
  const row = (await get(`SELECT * FROM ${type === 'folder' ? 'folders' : 'phases'} WHERE id=? AND project_id=?`, id, p.id)); if (!row) throw bad(`That ${type} is not in this project`);
  const before = b.before ? (await get(`SELECT * FROM ${b.before.type === 'folder' ? 'folders' : 'phases'} WHERE id=? AND project_id=?`, Number(b.before.id), p.id)) : null;
  if (b.before && !before) throw bad('Drop target not found');
  if (type === 'folder') { // folders live at the top level only
    const list = (await topItems(p.id)).filter((it) => !(it.type === 'folder' && it.id === id));
    const target = before && b.before.type === 'phase' && before.folder_id ? { type: 'folder', id: before.folder_id } : before ? { type: b.before.type, id: before.id } : null;
    const idx = target ? list.findIndex((it) => it.type === target.type && it.id === target.id) : -1; list.splice(idx < 0 ? list.length : idx, 0, { type: 'folder', id });
    (await resequenceTop(p.id, list)); return { ok: true };
  }
  const folder = b.before ? (b.before.type === 'phase' ? before.folder_id : null) : (await folderRef(p.id, b.folder_id));
  (await run('UPDATE phases SET folder_id=? WHERE id=?', folder, id));
  if (folder == null) {
    const list = (await topItems(p.id)).filter((it) => !(it.type === 'phase' && it.id === id));
    const idx = before ? list.findIndex((it) => it.type === b.before.type && it.id === before.id) : -1; list.splice(idx < 0 ? list.length : idx, 0, { type: 'phase', id });
    (await resequenceTop(p.id, list));
  } else {
    const ids = (await all('SELECT id FROM phases WHERE project_id=? AND folder_id=? AND id<>? ORDER BY sort_order,id', p.id, folder, id)).map((r) => r.id);
    const idx = before ? ids.indexOf(before.id) : -1; ids.splice(idx < 0 ? ids.length : idx, 0, id); (await resequence('phases', null, ids));
    if (row.folder_id == null) (await resequenceTop(p.id));
  }
  return { ok: true };
});
route('POST', '/api/projects/:id/phases/reorder', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const ids = (ctx.body.ids || []).map(Number);
  const own = new Set((await all('SELECT id FROM phases WHERE project_id=?', p.id)).map((r) => r.id)); if (ids.length !== own.size || ids.some((i) => !own.has(i))) throw bad('ids must list every phase of this project'); (await resequence('phases', null, ids)); return { ok: true }; });

// ---------- tasks (tasks only — no separate milestone type; subtasks via parent_id) ----------
async function parentRef(pid, parentId, selfId) {
  if (parentId == null || parentId === '') return null; const par = (await get('SELECT id, phase_id, parent_id FROM tasks WHERE id=? AND project_id=?', Number(parentId), pid)); if (!par) throw bad('Parent task not found in this project');
  if (selfId) { let cur = par; for (let i = 0; cur && i < 50; i++) { if (cur.id === selfId) throw bad('A task cannot be placed under itself or one of its own subtasks'); cur = cur.parent_id ? (await get('SELECT id, parent_id FROM tasks WHERE id=?', cur.parent_id)) : null; } }
  return par;
}
async function deptRef(id) { if (id == null || id === '') return null; if (!(await get('SELECT 1 FROM departments WHERE id=?', Number(id)))) throw bad('Department not found'); return Number(id); }
async function taskFields(b, cur, cal, pid) {
  const m = { ...cur, ...b };
  const t = { kind: 'task', name: req(m.name, 'Name'), description: str(m.description, 8000), owner_name: str(m.owner_name, 120), owner_id: m.owner_id ? Number(m.owner_id) : null, responsible_party: party(m.responsible_party),
    planned_start: date(m.planned_start, 'Planned start'), planned_end: date(m.planned_end, 'Planned end'), duration: m.duration ? Math.max(1, Math.round(Number(m.duration))) : null,
    actual_start: date(m.actual_start, 'Actual start'), actual_end: date(m.actual_end, 'Actual end'), weight: m.weight ? Math.max(0, Number(m.weight)) : null,
    actual_progress: Math.max(0, Math.min(1, Number(m.actual_progress) || 0)), client_visible: m.client_visible === false || m.client_visible === 0 ? 0 : 1,
    department_id: (await deptRef(m.department_id)), type_id: m.type_id !== undefined && m.type_id !== null && m.type_id !== '' ? (await cleanTypeId(m.type_id)) : (cur?.id ? null : (await defaultTypeId())), recurrence: b.recurrence !== undefined ? cleanRecurrence(b.recurrence) : cur?.recurrence ?? null, custom: JSON.stringify(b.custom !== undefined ? (await cleanCustom(pid, { ...json(cur?.custom, {}), ...b.custom })) : json(cur?.custom, {})), status_id: null };
  if (t.owner_id && !t.department_id && b.department_id === undefined && !cur?.id) t.department_id = (await get('SELECT department_id FROM users WHERE id=?', t.owner_id))?.department_id || null; // new task: default to the owner's department
  t.status_id = b.status_id !== undefined && b.status_id !== null && b.status_id !== '' ? (await checkStatus(b.status_id, 'task')) : (cur?.status_id && (await get("SELECT 1 FROM statuses WHERE id=? AND scope='task'", cur.status_id)) ? cur.status_id : (await defaultStatus('task')));
  if (b.planned_end && b.planned_start === undefined && b.duration === undefined) t.duration = null; // an end-date edit re-derives duration
  if (b.planned_start !== undefined && b.planned_end === undefined && b.duration === undefined && cur?.duration) t.duration = cur.duration; // moving start keeps duration
  if (t.planned_start && t.planned_end && t.planned_end < t.planned_start) throw bad('Planned end cannot be before planned start');
  if (t.actual_start && t.actual_end && t.actual_end < t.actual_start) throw bad('Actual end cannot be before actual start');
  if (b.planned_start !== undefined && b.planned_end !== undefined && b.duration === undefined) t.duration = null;
  normalizeTaskDates(t, cal);
  const st = (await get('SELECT category FROM statuses WHERE id=?', t.status_id));
  if (st?.category === 'done') { t.actual_progress = 1; t.actual_end = t.actual_end || today(); t.actual_start = t.actual_start || t.actual_end; }
  else if (cur?.status_id && b.status_id !== undefined && (await get('SELECT category FROM statuses WHERE id=?', cur.status_id))?.category === 'done' && b.actual_progress === undefined) { t.actual_progress = t.actual_progress >= 1 ? 0 : t.actual_progress; t.actual_end = null; if (st?.category === 'not_started') { t.actual_progress = 0; t.actual_start = null; } } // reopened
  if (t.actual_progress >= 1 && !t.actual_end) t.actual_end = today();
  if (t.actual_progress > 0 && !t.actual_start) t.actual_start = today();
  return t;
}
const insTask = async (pid, phid, t, order, parentId = null) => (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_start,actual_end,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible,parent_id,department_id,custom,type_id,recurrence) VALUES(?,?,'task',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  pid, phid, t.name, t.description, order, t.planned_start, t.planned_end, t.duration, t.actual_start, t.actual_end, t.actual_progress, t.weight, t.status_id, t.owner_id, t.owner_name, t.responsible_party, t.client_visible, parentId, t.department_id ?? null, t.custom ?? '{}', t.type_id ?? null, t.recurrence ?? null)).id;
route('POST', '/api/projects/:id/tasks', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { assignedOk: true }));
  if (await isAssignedOnly(ctx.user, p)) { if (!ctx.body.parent_id || !(await taskAccess(ctx.user, p, ctx.body.parent_id, 'edit'))) throw forbidden('You can add subtasks only to tasks assigned to you'); }
  else if (!(await canWork(ctx.user, p))) throw forbidden('You can view this project but not change its tasks');
  const cal = (await calendarOf(p)); const par = (await parentRef(p.id, ctx.body.parent_id));
  const ph = (await get('SELECT * FROM phases WHERE id=? AND project_id=?', par ? par.phase_id : Number(ctx.body.phase_id), p.id)); if (!ph) throw bad('Phase not found in this project');
  const b = { ...ctx.body }; if (!b.planned_start && !b.planned_end) { const pt = par ? (await get('SELECT planned_start FROM tasks WHERE id=?', par.id)) : null; b.planned_start = pt?.planned_start || (await nextStartFor(p.id, cal)); b.duration = b.duration || (par ? 1 : 5); }
  const t = (await taskFields(b, {}, cal, p.id)); const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM tasks WHERE phase_id=? AND parent_id IS NOT DISTINCT FROM ?', ph.id, par?.id ?? null)).m;
  return (await tx(async () => {
    const id = (await insTask(p.id, ph.id, t, max + 1, par?.id ?? null));
    const asg = (await setAssignees(id, ctx.body.assignees !== undefined ? ctx.body.assignees : t.owner_id ? [t.owner_id] : []));
    (await afterTaskSaved(ctx.user, p, {}, { ...t, id }, { created: true, assigneesAfter: asg })); (await syncProjectDates(p.id)); return { id };
  }));
});
route('PATCH', '/api/tasks/:id', async (ctx) => {
  const { t: cur, p } = (await taskProject(ctx, ctx.params.id, 'own')); if ((await isAssignedOnly(ctx.user, p)) && ((ctx.body.phase_id !== undefined && Number(ctx.body.phase_id) !== cur.phase_id) || (ctx.body.parent_id !== undefined && (Number(ctx.body.parent_id) || null) !== cur.parent_id))) throw forbidden('Ask the project manager to move tasks'); const cal = (await calendarOf(p)); const t = (await taskFields(ctx.body, cur, cal, p.id));
  if (ctx.body.type_id === undefined) t.type_id = cur.type_id; const asgBefore = (await assigneesOf(cur.id));
  let parentId = cur.parent_id; let phaseId = cur.phase_id;
  if (ctx.body.parent_id !== undefined) { const par = (await parentRef(p.id, ctx.body.parent_id, cur.id)); parentId = par?.id ?? null; if (par) phaseId = par.phase_id; }
  if (ctx.body.phase_id !== undefined && !parentId) { const ph = (await get('SELECT id FROM phases WHERE id=? AND project_id=?', Number(ctx.body.phase_id), p.id)); if (!ph) throw bad('Phase not found in this project'); phaseId = ph.id; }
  return (await tx(async () => {
    (await run(`UPDATE tasks SET kind='task',name=?,description=?,planned_start=?,planned_end=?,duration=?,actual_start=?,actual_end=?,actual_progress=?,weight=?,status_id=?,owner_id=?,owner_name=?,responsible_party=?,client_visible=?,department_id=?,custom=?,parent_id=?,phase_id=?,type_id=?,recurrence=? WHERE id=?`,
      t.name, t.description, t.planned_start, t.planned_end, t.duration, t.actual_start, t.actual_end, t.actual_progress, t.weight, t.status_id, t.owner_id, t.owner_name, t.responsible_party, t.client_visible, t.department_id, t.custom, parentId, phaseId, t.type_id, t.recurrence, cur.id));
    const asgAfter = ctx.body.assignees !== undefined ? (await setAssignees(cur.id, ctx.body.assignees)) : asgBefore;
    (await afterTaskSaved(ctx.user, p, cur, { ...cur, ...t, parent_id: parentId, phase_id: phaseId, id: cur.id }, { assigneesBefore: asgBefore, assigneesAfter: asgAfter }));
    if (phaseId !== cur.phase_id) (await movePhaseOfSubtree(cur.id, phaseId));
    if (parentId !== cur.parent_id || phaseId !== cur.phase_id) (await run('UPDATE tasks SET sort_order=(SELECT COALESCE(MAX(sort_order),0)+1 FROM tasks WHERE phase_id=? AND parent_id IS NOT DISTINCT FROM ? AND id<>?) WHERE id=?', phaseId, parentId, cur.id, cur.id));
    const moved = ctx.query.cascade !== '0' && (cur.planned_start !== t.planned_start || cur.planned_end !== t.planned_end) ? (await runCascade(p.id)) : ((await syncProjectDates(p.id)), { changed: [] });
    return { ok: true, shifted: moved.changed, cyclic: !!moved.cyclic };
  }));
});
async function movePhaseOfSubtree(rootId, phaseId) { let ids = [rootId]; for (let i = 0; ids.length && i < 50; i++) { const kids = (await all(`SELECT id FROM tasks WHERE parent_id IN (${ids.map(() => '?').join(',')})`, ...ids)).map((r) => r.id); if (kids.length) (await run(`UPDATE tasks SET phase_id=? WHERE id IN (${kids.map(() => '?').join(',')})`, phaseId, ...kids)); ids = kids; } }
route('PATCH', '/api/tasks/:id/custom', async (ctx) => { // inline edit of one custom field value from the task list
  const { t, p } = (await taskProject(ctx, ctx.params.id, 'own')); const fid = String(Number(ctx.body.field_id)); const cur = json(t.custom, {});
  const next = (await cleanCustom(p.id, { ...cur, [fid]: ctx.body.value })); (await run('UPDATE tasks SET custom=? WHERE id=?', JSON.stringify(next), t.id)); return { ok: true, value: next[fid] ?? null };
});
route('DELETE', '/api/tasks/:id', async (ctx) => { const { t } = (await taskProject(ctx, ctx.params.id, true)); (await logActivity(ctx.user, { project_id: t.project_id, entity: 'task', entity_id: t.id, entity_name: t.name, action: 'deleted' })); (await run('DELETE FROM tasks WHERE id=?', t.id)); (await syncProjectDates(t.project_id)); return { ok: true }; });
route('POST', '/api/tasks/:id/duplicate', async (ctx) => {
  const { t, p } = (await taskProject(ctx, ctx.params.id, 'work'));
  return (await tx(async () => { const dflt = (await defaultStatus('task')); const id = (await insTask(p.id, t.phase_id, { ...t, name: `${t.name} (copy)`, actual_start: null, actual_end: null, actual_progress: 0, status_id: dflt }, t.sort_order + 0.5, t.parent_id));
    const copyKids = async (from, to) => { for (const k of (await all('SELECT * FROM tasks WHERE parent_id=? ORDER BY sort_order,id', from))) { const nid = (await insTask(p.id, t.phase_id, { ...k, actual_start: null, actual_end: null, actual_progress: 0, status_id: dflt }, k.sort_order, to)); await copyKids(k.id, nid); } };
    await copyKids(t.id, id);
    (await resequence('tasks', null, (await all('SELECT id FROM tasks WHERE phase_id=? AND parent_id IS NOT DISTINCT FROM ? ORDER BY sort_order,id', t.phase_id, t.parent_id)).map((r) => r.id))); (await syncProjectDates(p.id)); return { id }; }));
});
// Move between phases, reorder (drag and drop), or nest under another task.
//   { before_task_id } → same phase and parent as that task, just before it · { phase_id, index? } → top level of a phase · { parent_id } → last subtask of that task
route('POST', '/api/tasks/:id/move', async (ctx) => {
  const { t, p } = (await taskProject(ctx, ctx.params.id, 'work')); const b = ctx.body; let phaseId, parentId, before = null;
  if (b.before_task_id) { before = (await get('SELECT * FROM tasks WHERE id=? AND project_id=?', Number(b.before_task_id), p.id)); if (!before) throw bad('Drop target not in this project'); if (before.id === t.id) return { ok: true };
    phaseId = before.phase_id; parentId = before.parent_id; if (parentId) (await parentRef(p.id, parentId, t.id)); }
  else if (b.parent_id !== undefined && b.parent_id !== null) { const par = (await parentRef(p.id, b.parent_id, t.id)); phaseId = par.phase_id; parentId = par.id; }
  else { const ph = (await get('SELECT * FROM phases WHERE id=? AND project_id=?', Number(b.phase_id ?? t.phase_id), p.id)); if (!ph) throw bad('Target phase not in this project'); phaseId = ph.id; parentId = b.phase_id !== undefined && Number(b.phase_id) !== t.phase_id ? null : (b.parent_id === null ? null : t.parent_id); }
  (await tx(async () => {
    (await run('UPDATE tasks SET phase_id=?, parent_id=? WHERE id=?', phaseId, parentId, t.id)); if (phaseId !== t.phase_id) (await movePhaseOfSubtree(t.id, phaseId));
    const ids = (await all('SELECT id FROM tasks WHERE phase_id=? AND parent_id IS NOT DISTINCT FROM ? AND id<>? ORDER BY sort_order,id', phaseId, parentId, t.id)).map((r) => r.id);
    const idx = before ? ids.indexOf(before.id) : Math.max(0, Math.min(ids.length, Number(b.index ?? ids.length))); ids.splice(idx < 0 ? ids.length : idx, 0, t.id); (await resequence('tasks', null, ids));
    (await resequence('tasks', null, (await all('SELECT id FROM tasks WHERE phase_id=? AND parent_id IS NOT DISTINCT FROM ? ORDER BY sort_order,id', t.phase_id, t.parent_id)).map((r) => r.id)));
  }));
  return { ok: true };
});

// ---------- custom fields (ClickUp-style): workspace-wide (project_id NULL) or for one project ----------
export const FIELD_TYPES = ['text', 'textarea', 'number', 'currency', 'percent', 'date', 'dropdown', 'labels', 'checkbox', 'email', 'phone', 'url', 'people', 'rating'];
const fieldOut = (f) => ({ id: f.id, project_id: f.project_id, scope: f.project_id ? 'project' : 'workspace', name: f.name, type: f.type, options: json(f.options, {}), description: f.description, client_visible: !!f.client_visible, required: !!f.required, show_in_list: !!f.show_in_list, sort_order: f.sort_order });
export async function fieldsFor(pid) { return (await all('SELECT * FROM custom_fields WHERE project_id IS NULL OR project_id=? ORDER BY (project_id IS NOT NULL), sort_order, id', pid)).map(fieldOut); }
function cleanOptions(type, o = {}) {
  const out = {};
  if (type === 'dropdown' || type === 'labels') { const seen = new Set(); out.choices = (Array.isArray(o.choices) ? o.choices : []).map((c, i) => ({ id: str(c.id, 40) || `o${Date.now().toString(36)}${i}`, label: str(c.label, 80), color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#8B5CF6' })).filter((c) => c.label && !seen.has(c.id) && seen.add(c.id)); if (!out.choices.length) throw bad('Add at least one option'); }
  if (type === 'currency') out.currency = /^[A-Z]{3}$/.test(String(o.currency || '').toUpperCase()) ? String(o.currency).toUpperCase() : 'EGP';
  if (type === 'number') out.decimals = Math.max(0, Math.min(4, Math.round(Number(o.decimals) || 0)));
  if (type === 'rating') out.max = Math.max(3, Math.min(10, Math.round(Number(o.max) || 5)));
  return out;
}
async function cleanCustom(pid, values = {}) {
  const fields = new Map((await fieldsFor(pid)).map((f) => [String(f.id), f])); const out = {};
  for (const [k, raw] of Object.entries(values || {})) {
    const f = fields.get(String(k)); if (!f) continue; const v = raw; const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) continue; const L = `“${f.name}”`; let val;
    switch (f.type) {
      case 'text': val = String(v).trim().slice(0, 500); break;
      case 'textarea': val = String(v).trim().slice(0, 5000); break;
      case 'number': case 'currency': { const n = Number(v); if (!Number.isFinite(n)) throw bad(`${L} must be a number`); val = n; break; }
      case 'percent': { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 100) throw bad(`${L} must be between 0 and 100`); val = n; break; }
      case 'date': val = date(v, L); break;
      case 'dropdown': if (!f.options.choices?.some((c) => c.id === v)) throw bad(`Choose one of the options for ${L}`); val = v; break;
      case 'labels': { const ids = (Array.isArray(v) ? v : [v]).filter((x) => f.options.choices?.some((c) => c.id === x)); if (!ids.length) continue; val = [...new Set(ids)]; break; }
      case 'checkbox': val = v === true || v === 1 || v === 'true'; if (!val) continue; break;
      case 'email': val = vEmail(v, L); break;
      case 'phone': val = vPhone(v, L); break;
      case 'url': val = vUrl(v, L); break;
      case 'people': { const ids = (Array.isArray(v) ? v : [v]).map(Number).filter(Boolean); const ok = new Set((await all('SELECT id FROM users')).map((u) => u.id)); val = [...new Set(ids.filter((i) => ok.has(i)))]; if (!val.length) continue; break; }
      case 'rating': { const n = Math.round(Number(v)); if (!(n >= 1 && n <= (f.options.max || 5))) throw bad(`${L} must be between 1 and ${f.options.max || 5}`); val = n; break; }
      default: continue;
    }
    if (val != null) out[String(f.id)] = val;
  }
  return out;
}
route('GET', '/api/projects/:id/custom-fields', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id)); return (await fieldsFor(p.id)); });
route('GET', '/api/custom-fields', async (ctx) => (await all('SELECT * FROM custom_fields WHERE project_id IS NULL ORDER BY sort_order,id')).map(fieldOut));
route('POST', '/api/custom-fields', async (ctx) => {
  const b = ctx.body; let pid = null;
  if (b.project_id) pid = (await loadProject(ctx, b.project_id, { edit: true })).id; else requireRole(ctx, 'super_admin');
  const type = FIELD_TYPES.includes(b.type) ? b.type : null; if (!type) throw bad('Choose a field type');
  const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM custom_fields WHERE project_id IS NOT DISTINCT FROM ?', pid)).m;
  return { id: (await run('INSERT INTO custom_fields(project_id,name,type,options,description,client_visible,required,show_in_list,sort_order) VALUES(?,?,?,?,?,?,?,?,?)', pid, req(b.name, 'Field name').slice(0, 80), type, JSON.stringify(cleanOptions(type, b.options)), str(b.description, 300), b.client_visible ? 1 : 0, b.required ? 1 : 0, b.show_in_list === false ? 0 : 1, max + 1)).id };
});
const fieldOf = async (ctx) => { const f = (await get('SELECT * FROM custom_fields WHERE id=?', Number(ctx.params.id))); if (!f) throw notFound('Field not found'); if (f.project_id) (await loadProject(ctx, f.project_id, { edit: true })); else requireRole(ctx, 'super_admin'); return f; };
route('PATCH', '/api/custom-fields/:id', async (ctx) => {
  const f = (await fieldOf(ctx)); const b = ctx.body;
  (await run('UPDATE custom_fields SET name=?, options=?, description=?, client_visible=?, required=?, show_in_list=? WHERE id=?', req(b.name ?? f.name, 'Field name').slice(0, 80), b.options !== undefined ? JSON.stringify(cleanOptions(f.type, b.options)) : f.options,
    b.description !== undefined ? str(b.description, 300) : f.description, b.client_visible !== undefined ? (b.client_visible ? 1 : 0) : f.client_visible, b.required !== undefined ? (b.required ? 1 : 0) : f.required, b.show_in_list !== undefined ? (b.show_in_list ? 1 : 0) : f.show_in_list, f.id));
  return { ok: true };
});
route('DELETE', '/api/custom-fields/:id', async (ctx) => { const f = (await fieldOf(ctx)); (await run('DELETE FROM custom_fields WHERE id=?', f.id)); return { ok: true }; });
route('POST', '/api/custom-fields/reorder', async (ctx) => { const ids = (ctx.body.ids || []).map(Number); for (const id of ids) { ctx.params.id = id; await fieldOf(ctx); } (await resequence('custom_fields', null, ids)); return { ok: true }; });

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
// Sharing with the client goes through the approval workflow: ticking “show to client” creates a pending client update.
route('POST', '/api/projects/:id/updates', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true }));
  const id = (await run('INSERT INTO project_updates(project_id,body,client_visible,created_by) VALUES(?,?,0,?)', p.id, req(ctx.body.body, 'Update text').slice(0, 5000), ctx.user.id)).id;
  return { id, pending_client_update: ctx.body.client_visible ? (await requestShare(ctx.user, p, 'note', { update_id: id })) : null }; });
route('PATCH', '/api/updates/:id', async (ctx) => { const u = (await get('SELECT * FROM project_updates WHERE id=?', Number(ctx.params.id))); if (!u) throw notFound(); const p = (await loadProject(ctx, u.project_id, { edit: true }));
  const hide = ctx.body.client_visible === false; (await run('UPDATE project_updates SET body=?, client_visible=? WHERE id=?', ctx.body.body ?? u.body, hide ? 0 : u.client_visible, u.id));
  return { ok: true, pending_client_update: ctx.body.client_visible === true && !u.client_visible ? (await requestShare(ctx.user, p, 'note', { update_id: u.id })) : null }; });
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
  const af = (await approvalFields(ctx, p, ctx.body)); const share = af[7]; af[7] = 0;
  const aid = (await run('INSERT INTO project_approvals(task_id,title,approved_by,approved_on,method,reference,note,client_visible,project_id,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?)', ...af, p.id, ctx.user.id)).id;
  return { id: aid, pending_client_update: share ? (await requestShare(ctx.user, p, 'approval', { approval_id: aid })) : null }; });
const approvalOf = async (ctx) => { const a = (await get('SELECT * FROM project_approvals WHERE id=?', Number(ctx.params.id))); if (!a) throw notFound(); return { a, p: (await loadProject(ctx, a.project_id, { edit: true })) }; };
route('PATCH', '/api/approvals/:id', async (ctx) => { const { a, p } = (await approvalOf(ctx));
  const af = (await approvalFields(ctx, p, ctx.body, { ...a, client_visible: !!a.client_visible })); const want = !!af[7]; af[7] = want && a.client_visible ? 1 : 0; // turning off is immediate; turning on needs approval
  (await run('UPDATE project_approvals SET task_id=?,title=?,approved_by=?,approved_on=?,method=?,reference=?,note=?,client_visible=? WHERE id=?', ...af, a.id));
  return { ok: true, pending_client_update: want && !a.client_visible ? (await requestShare(ctx.user, p, 'approval', { approval_id: a.id })) : null }; });
route('DELETE', '/api/approvals/:id', async (ctx) => { const { a } = (await approvalOf(ctx)); (await run('DELETE FROM project_approvals WHERE id=?', a.id)); return { ok: true }; });

// ---------- client view (set once per project, editable any time) + view-only links ----------
// What the client sees is configured on the project, not on each link: every link of the project shows the same approved view.
// The portal response is built from an allow-list; internal owners, subtasks, internal notes and weights are never included.
export const VIS_KEYS = ['overview', 'status', 'progress', 'phases', 'milestones', 'requests', 'minutes', 'tasks', 'percentages', 'plannedDates', 'departments', 'dependencies', 'thirdParty', 'updates', 'deliverables', 'approvals', 'customFields'];
const cleanVis = (v = {}) => Object.fromEntries(VIS_KEYS.map((k) => [k, v[k] === true]));
const linkOut = (l) => ({ id: l.id, label: l.label, token_hint: l.token_hint, token: l.token_enc ? openToken(l.token_enc) : null, expires_at: l.expires_at, revoked_at: l.revoked_at, last_viewed_at: l.last_viewed_at, created_at: l.created_at,
  active: !l.revoked_at && (!l.expires_at || l.expires_at > new Date().toISOString()) });
route('GET', '/api/projects/:id/client-view', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); return clientView(p); });
route('PUT', '/api/projects/:id/client-view', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const v = cleanVis(ctx.body.view || ctx.body); (await run('UPDATE projects SET client_view=? WHERE id=?', JSON.stringify(v), p.id)); return v; });
route('GET', '/api/projects/:id/client-preview', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); return (await buildPortalView({ project_id: p.id })); });
route('GET', '/api/projects/:id/share-links', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id, { edit: true })); return (await all('SELECT * FROM share_links WHERE project_id=? ORDER BY id DESC', p.id)).map(linkOut); });
route('POST', '/api/projects/:id/share-links', async (ctx) => {
  const p = (await loadProject(ctx, ctx.params.id, { edit: true })); const token = newToken(); const exp = ctx.body.expires_at ? new Date(ctx.body.expires_at) : null; if (exp && isNaN(exp)) throw bad('Invalid expiry date');
  if (ctx.body.view) (await run('UPDATE projects SET client_view=? WHERE id=?', JSON.stringify(cleanVis(ctx.body.view)), p.id));
  const id = (await run('INSERT INTO share_links(project_id,label,token_hash,token_hint,token_enc,visibility,expires_at,created_by) VALUES(?,?,?,?,?,?,?,?)', p.id, str(ctx.body.label, 120), hashToken(token), token.slice(-4), sealToken(token), '{}', exp ? exp.toISOString() : null, ctx.user.id)).id;
  return { id, token };
});
const linkOf = async (ctx) => { const l = (await get('SELECT * FROM share_links WHERE id=?', Number(ctx.params.id))); if (!l) throw notFound(); (await loadProject(ctx, l.project_id, { edit: true })); return l; };
route('PATCH', '/api/share-links/:id', async (ctx) => { const l = (await linkOf(ctx)); const exp = ctx.body.expires_at === undefined ? l.expires_at : ctx.body.expires_at ? new Date(ctx.body.expires_at).toISOString() : null;
  (await run('UPDATE share_links SET label=?, expires_at=? WHERE id=?', ctx.body.label ?? l.label, exp, l.id)); return { ok: true }; });
route('POST', '/api/share-links/:id/revoke', async (ctx) => { const l = (await linkOf(ctx)); (await run('UPDATE share_links SET revoked_at=? WHERE id=?', new Date().toISOString(), l.id)); return { ok: true }; });
route('POST', '/api/share-links/:id/restore', async (ctx) => { const l = (await linkOf(ctx)); (await run('UPDATE share_links SET revoked_at=NULL WHERE id=?', l.id)); return { ok: true }; });
route('POST', '/api/share-links/:id/regenerate', async (ctx) => { const l = (await linkOf(ctx)); const token = newToken(); (await run('UPDATE share_links SET token_hash=?, token_hint=?, token_enc=?, revoked_at=NULL, last_viewed_at=NULL WHERE id=?', hashToken(token), token.slice(-4), sealToken(token), l.id)); return { token }; });
route('DELETE', '/api/share-links/:id', async (ctx) => { const l = (await linkOf(ctx)); (await run('DELETE FROM share_links WHERE id=?', l.id)); return { ok: true }; });

async function resolveLink(ctx) {
  rateLimit(`portal:${ctx.ip}`, 240, 60e3);
  const l = (await get('SELECT * FROM share_links WHERE token_hash=?', hashToken(ctx.params.token)));
  if (!l || l.revoked_at || (l.expires_at && l.expires_at < new Date().toISOString())) { rateLimit(`portal-miss:${ctx.ip}`, 30, 10 * 60e3); throw notFound('This link is not valid'); }
  return l;
}
export async function buildPortalView(l) {
  const p = (await get('SELECT * FROM projects WHERE id=?', l.project_id)); const v = cleanVis(clientView(p)); const c = (await computeProject(p));
  const client = (await get('SELECT name FROM clients WHERE id=?', p.client_id)); const sm = new Map((await all('SELECT * FROM statuses')).map((s) => [s.id, s]));
  const depts = new Map((await all('SELECT id, name, client_label FROM departments')).map((d) => [d.id, d.client_label || d.name]));
  const stat = (id) => (v.status && sm.get(id) ? { name: sm.get(id).name, color: sm.get(id).color } : undefined);
  const fields = v.customFields ? (await fieldsFor(p.id)).filter((f) => f.client_visible && f.type !== 'people') : [];
  const out = { visibility: v, project: { name: p.name, client: client.name }, fields: fields.map((f) => ({ id: f.id, name: f.name, type: f.type, options: f.options })) };
  if (v.overview) Object.assign(out.project, { description: p.description, kickoff_date: v.plannedDates ? p.kickoff_date : undefined });
  if (v.status) out.project.status = stat(p.status_id);
  if (v.progress && p.pub_progress != null) out.project.progress = p.pub_progress, out.project.progress_at = p.pub_progress_at; // published client progress only — never the live internal value
  if (v.plannedDates) Object.assign(out.project, { planned_start: c.project.computed_start, planned_end: c.project.computed_end, expected_completion: p.expected_completion });
  // Top-level tasks only: subtasks and internal breakdowns stay internal.
  const visTasks = v.tasks ? c.tasks.filter((t) => t.client_visible && !t.parent_id) : []; const ids = new Set(visTasks.map((t) => t.id));
  const shape = (t) => ({ id: t.id, name: t.name, kind: 'task', phase_id: t.phase_id, status: stat(t.status_id),
    progress: v.percentages ? t.actual_progress : undefined, planned_progress: v.percentages ? t.planned_progress : undefined,
    planned_start: v.plannedDates ? t.planned_start : undefined, planned_end: v.plannedDates ? t.planned_end : undefined, responsible_party: v.dependencies ? t.responsible_party : undefined,
    department: v.departments && t.department_id ? depts.get(t.department_id) : undefined,
    custom: fields.length ? Object.fromEntries(fields.filter((f) => t.custom?.[f.id] != null).map((f) => [f.id, t.custom[f.id]])) : undefined });
  if (v.phases) out.phases = c.phases.map((ph) => ({ id: ph.id, name: ph.name, subtitle: ph.subtitle, status: stat(ph.status_id),
    planned_start: v.plannedDates ? ph.planned_start : undefined, planned_end: v.plannedDates ? ph.planned_end : undefined }));
  out.tasks = visTasks.map(shape);
  if (!v.phases) out.tasks.forEach((t) => delete t.phase_id);
  if (v.dependencies) out.dependencies = c.dependencies.filter((d) => ids.has(d.predecessor_id) && ids.has(d.successor_id) && d.client_visible).map((d) => ({ predecessor_id: d.predecessor_id, successor_id: d.successor_id, type: d.type, responsible_party: d.responsible_party,
    status: d.dep_status, ...(v.thirdParty && d.responsible_party === 'third_party' ? { third_party_name: d.third_party_name, dependency_type: d.dependency_type } : {}) }));
  if (v.updates) out.updates = (await all('SELECT body, created_at FROM project_updates WHERE project_id=? AND client_visible=1 ORDER BY created_at DESC, id DESC LIMIT 50', p.id));
  if (v.approvals) out.approvals = (await all('SELECT title, approved_by, approved_on, method FROM project_approvals WHERE project_id=? AND client_visible=1 ORDER BY approved_on DESC, id DESC', p.id));
  if (v.deliverables) out.files = (await all("SELECT id, name, size, created_at FROM files WHERE owner_type='project' AND owner_id=? AND client_visible=1 ORDER BY id DESC", p.id));
  Object.assign(out, (await portalClientData(p, v)));
  out.calendar = v.plannedDates ? { weekend: c.calendar.weekend } : undefined; out.today = c.project.status_date_effective;
  return out;
}
route('GET', '/api/portal/:token', async (ctx) => {
  const l = (await resolveLink(ctx)); (await run('UPDATE share_links SET last_viewed_at=? WHERE id=?', new Date().toISOString(), l.id));
  ctx.headers['X-Robots-Tag'] = 'noindex, nofollow'; return (await buildPortalView(l));
}, { public: true });
route('GET', '/api/portal/:token/files/:fid', async (ctx) => {
  const l = (await resolveLink(ctx)); const v = cleanVis(clientView(await get('SELECT client_view FROM projects WHERE id=?', l.project_id))); if (!v.deliverables) throw notFound();
  const f = (await get("SELECT * FROM files WHERE id=? AND owner_type='project' AND owner_id=? AND client_visible=1", Number(ctx.params.fid), l.project_id)); if (!f) throw notFound();
  return { __file: true, buffer: (await readBlob(f.path)), type: f.mime || 'application/octet-stream', name: f.name };
}, { public: true });

// ---------- Excel: templates, export, import ----------
const projectTemplate = async (pid) => (await get('SELECT * FROM excel_templates WHERE project_id=? ORDER BY id DESC', pid)) || (await get('SELECT * FROM excel_templates WHERE is_default=1'));
async function buildExport(ctx, p) {
  const tpl = (await projectTemplate(p.id)); if (!tpl) throw bad('No Excel template is available for this project');
  const c = (await computeProject(p)); const cal = c.calendar; const sm = new Map((await all('SELECT * FROM statuses')).map((s) => [s.id, s]));
  const phases = c.phases.map((ph) => ({ name: ph.name, subtitle: ph.subtitle, tasks: c.tasks.filter((t) => t.phase_id === ph.id && !t.parent_id).map((t) => ({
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
route('POST', '/api/import/commit', async (ctx) => { requireRole(ctx, 'super_admin', 'project_manager'); return commitImport(ctx, ctx.body, (await importFile(ctx, ctx.body.file_id))); });
export async function commitImport(ctx, b, f) {
  const buf = (await readBlob(f.path));
  const pv = await previewImport(buf, { sheet: b.sheet, headerRow: b.headerRow, firstRow: b.firstRow, map: b.map });
  const blocking = pv.rows.filter((r) => !r.days && !(r.pStart && r.pEnd)); if (blocking.length) throw bad(`Rows ${blocking.map((r) => r.row).join(', ')} have no duration or planned dates`);
  if (!pv.rows.length) throw bad('No tasks were found in the selected range');
  if (!(await get('SELECT 1 FROM clients WHERE id=?', Number(b.client_id)))) throw bad('Choose a client');
  const kickoff = date(b.kickoff_date, 'Kick-off date') || pv.kickoff || pv.rows[0].pStart || today();
  const cal = b.calendar_id ? (await calendarOf({ calendar_id: Number(b.calendar_id) })) : (await calendarOf({}));
  const taskDefault = (await defaultStatus('task')); const byCat = async (cat, scope) => (await get('SELECT id FROM statuses WHERE scope=? AND category=? ORDER BY sort_order LIMIT 1', scope, cat))?.id ?? (await defaultStatus(scope));
  return (await tx(async () => {
    const pid = (await run('INSERT INTO projects(client_id,pm_id,name,kickoff_date,status_id,calendar_id,note,status_date,client_view) VALUES(?,?,?,?,?,?,?,?,?)', Number(b.client_id), b.pm_id ? Number(b.pm_id) : (ctx.user.role === 'project_manager' ? ctx.user.id : null),
      req(b.name || pv.projectName, 'Project name'), kickoff, (await byCat('active', 'project')), cal.id || null, str(pv.note, 4000), date(b.status_date, 'Status date') || (b.keep_status_date ? pv.statusDate : null), JSON.stringify(DEFAULT_CLIENT_VIEW))).id; // default: measure progress as of today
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
}

// ---------- reports ----------
const HEALTH_LABEL = { on_track: 'On track', at_risk: 'At risk', delayed: 'Delayed', on_hold: 'On hold', completed: 'Completed', not_started: 'Not started', cancelled: 'Cancelled' };
async function reportRows(ctx) {
  const q = ctx.query; let rows = await filterAsync(await all('SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.is_template=0 AND p.archived=0'), async (p) => (await canView(ctx.user, p)));
  if (q.client_id) rows = rows.filter((p) => p.client_id === Number(q.client_id)); if (q.pm_id) rows = rows.filter((p) => p.pm_id === Number(q.pm_id)); if (q.status_id) rows = rows.filter((p) => p.status_id === Number(q.status_id));
  if (q.from) rows = rows.filter((p) => !p.planned_end || p.planned_end >= q.from); if (q.to) rows = rows.filter((p) => !p.planned_start || p.planned_start <= q.to);
  const pms = new Map((await all('SELECT id,name FROM users')).map((u) => [u.id, u.name])); const st = new Map((await all('SELECT id,name FROM statuses')).map((s) => [s.id, s.name]));
  let out = await mapAsync(rows, async (p) => { const c = (await computeProject(p)); return { id: p.id, project: p.name, client: p.client_name, pm: pms.get(p.pm_id) || '', status_id: p.status_id, status: st.get(p.status_id) || '', health: c.project.health, planned_progress: c.project.planned_progress, actual_progress: c.project.actual_progress,
    planned_start: p.planned_start, planned_end: p.planned_end, expected_completion: p.expected_completion, phases: c.phases.length, tasks: c.tasks.filter((t) => !t.parent_id).length, subtasks: c.tasks.filter((t) => t.parent_id).length, overdue_tasks: c.tasks.filter((t) => t.overdue).length }; });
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
      { key: 'phases', label: 'Phases', width: 8, type: 'int' }, { key: 'tasks', label: 'Tasks', width: 8, type: 'int' }, { key: 'subtasks', label: 'Subtasks', width: 10, type: 'int' }, { key: 'overdue_tasks', label: 'Overdue', width: 9, type: 'int' }], rows });
  const name = `Trendlix portfolio report ${today()}`;
  if (ctx.query.format === 'pdf') return { __file: true, buffer: await convertToPdf(buf, 'xlsx'), type: 'application/pdf', name: `${name}.pdf` };
  return { __file: true, buffer: buf, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${name}.xlsx` };
});
