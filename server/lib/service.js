// Shared domain logic: permissions, project computation (progress + health), duplication.
import { all, get, run, tx, getSetting } from './db.js';
import { HttpError, forbidden, notFound, bad } from './http.js';
import { plannedProgress, actualProgress, rollup, health, today, workdayIntl, networkdays, nextWorkday, addDays, diffDays, cascade, DEFAULT_WEEKEND, DEFAULT_THRESHOLDS } from './schedule.js';
import { json } from './db.js';

export const isAdmin = (u) => u.role === 'super_admin';
export const isMember = async (u, pid) => !!(await get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?', pid, u.id));
// Roles: Super Admin and Project Managers see every project. Team members, internal viewers and guests see only projects they were
// added to (team members also see projects where a task is assigned to them).
//   edit    = change the project itself (structure, client view, client items, approvals) → admin, or the PM of / added to the project
//   work    = create and change tasks, checklists, time, comments → edit, or a team member with access
//   comment = add comments and messages → work, or a guest with access. Internal viewers are read-only.
export const RESTRICTED = ['team_member', 'internal_viewer', 'guest'];
export const isRestricted = (u) => RESTRICTED.includes(u.role);
export const isApprover = (u) => u.role === 'super_admin' || (u.role === 'project_manager' && !!u.can_approve);
export async function isAssignedIn(u, pid) { return !!(await get('SELECT 1 FROM tasks t LEFT JOIN task_assignees a ON a.task_id=t.id WHERE t.project_id=? AND (t.owner_id=? OR a.user_id=?) LIMIT 1', pid, u.id, u.id)); }
export async function canView(u, p) { if (!isRestricted(u)) return true; if (await isMember(u, p.id)) return true; return u.role === 'team_member' && (await isAssignedIn(u, p.id)); }
export async function canEdit(u, p) { return isAdmin(u) || (u.role === 'project_manager' && (p.pm_id === u.id || (await isMember(u, p.id)))); }
export async function canWork(u, p) { return (await canEdit(u, p)) || (u.role === 'team_member' && (await canView(u, p))); }
export async function canComment(u, p) { return (await canWork(u, p)) || (u.role === 'guest' && (await canView(u, p))); }
export async function loadProject(ctx, id, { edit = false, work = false, comment = false } = {}) {
  const p = (await get('SELECT * FROM projects WHERE id=?', Number(id)));
  if (!p || !(await canView(ctx.user, p))) throw notFound('Project not found');
  if (edit && !(await canEdit(ctx.user, p))) throw forbidden('You can only change projects assigned to you');
  if (work && !(await canWork(ctx.user, p))) throw forbidden('You can view this project but not change its tasks');
  if (comment && !(await canComment(ctx.user, p))) throw forbidden('You can view this project but not comment on it');
  return p;
}
export async function permissionsFor(u, p) { return { can_edit: await canEdit(u, p), can_work: await canWork(u, p), can_comment: await canComment(u, p), can_approve: isApprover(u) && (await canEdit(u, p)) }; }
export const requireRole = (ctx, ...roles) => { if (!roles.includes(ctx.user.role)) throw forbidden('Insufficient permissions'); };
export const calendarOf = async (p) => {
  const c = (p.calendar_id && (await get('SELECT * FROM calendars WHERE id=?', p.calendar_id))) || (await get('SELECT * FROM calendars WHERE is_default=1')) || {};
  return { id: c.id, name: c.name, weekend: json(c.weekend, DEFAULT_WEEKEND), holidays: json(c.holidays, []) };
};
export const statusMap = async () => new Map((await all('SELECT * FROM statuses')).map((s) => [s.id, s]));
export const thresholds = async () => ({ ...DEFAULT_THRESHOLDS, ...((await getSetting('thresholds', {}))) });

// Everything the UI/exports need for one project, with progress and health computed consistently from tasks.
export async function computeProject(p) {
  const cal = (await calendarOf(p)); const statusDate = p.status_date || today(); const sm = (await statusMap()); const th = (await thresholds());
  const phases = (await all('SELECT * FROM phases WHERE project_id=? ORDER BY sort_order,id', p.id));
  const tasks = (await all('SELECT * FROM tasks WHERE project_id=? ORDER BY sort_order,id', p.id));
  const deps = (await all('SELECT * FROM dependencies WHERE project_id=?', p.id));
  const owners = new Map((await all('SELECT id,name FROM users')).map((u) => [u.id, u.name]));
  const depts = new Map((await all('SELECT id,name,client_label FROM departments')).map((d) => [d.id, d]));
  let tOut = tasks.map((t) => {
    const cat = sm.get(t.status_id)?.category; const planned = plannedProgress(t, statusDate, cal); const actual = cat === 'done' ? 1 : actualProgress(t);
    const roll = { planned, actual, start: t.planned_start, end: t.planned_end, aStart: t.actual_start, category: cat };
    return { ...t, kind: 'task', category: cat, custom: json(t.custom, {}), client_visible: !!t.client_visible, owner_name: t.owner_name || owners.get(t.owner_id) || null, department_name: depts.get(t.department_id)?.name || null,
      planned_progress: planned, actual_progress: actual, health: health(roll, statusDate, th), overdue: !!(t.planned_end && statusDate > t.planned_end && actual < 1 && cat !== 'cancelled') };
  });
  // Subtasks: a task that has subtasks takes its progress from them (weighted); its own dates stay as planned.
  const byId = new Map(tOut.map((t) => [t.id, t])); const kids = new Map();
  for (const t of tOut) if (t.parent_id && byId.has(t.parent_id)) { if (!kids.has(t.parent_id)) kids.set(t.parent_id, []); kids.get(t.parent_id).push(t); }
  const agg = (t, seen = new Set()) => {
    const ch = kids.get(t.id); if (!ch || seen.has(t.id)) return t; seen.add(t.id); ch.forEach((c) => agg(c, seen));
    const r = rollup(ch, statusDate, cal); const sub = { subtask_count: ch.length, subtasks_done: ch.filter((c) => c.actual_progress >= 1).length }; if (t.category === 'done') return Object.assign(t, sub);
    return Object.assign(t, { actual_progress: r.actual, planned_progress: r.planned, ...sub,
      health: health({ planned: r.planned, actual: r.actual, start: t.planned_start, end: t.planned_end, aStart: r.aStart || t.actual_start, category: t.category }, statusDate, th), overdue: !!(t.planned_end && statusDate > t.planned_end && r.actual < 1 && t.category !== 'cancelled') });
  };
  tOut.filter((t) => !t.parent_id || !byId.has(t.parent_id)).forEach((t) => agg(t));
  const top = tOut.filter((t) => !t.parent_id || !byId.has(t.parent_id)); // phases and the project roll up from top-level tasks (which include their subtasks)
  const phOut = phases.map((ph) => {
    const ts = top.filter((t) => t.phase_id === ph.id); const r = rollup(ts, statusDate, cal);
    return { ...ph, planned_progress: r.planned, actual_progress: r.actual, planned_start: r.start, planned_end: r.end, actual_start: r.aStart, actual_end: r.aEnd,
      health: health({ ...r, category: sm.get(ph.status_id)?.category }, statusDate, th), task_ids: tOut.filter((t) => t.phase_id === ph.id).map((t) => t.id) };
  });
  const folders = await all('SELECT * FROM folders WHERE project_id=? ORDER BY sort_order,id', p.id);
  // Display/export order: folders and loose phases share one top-level order; phases inside a folder follow the folder.
  const fpos = new Map(folders.map((f) => [f.id, f.sort_order])); const key = (ph) => (ph.folder_id && fpos.has(ph.folder_id) ? [fpos.get(ph.folder_id), 0, ph.sort_order] : [ph.sort_order, 1, 0]);
  phOut.sort((a, b) => { const x = key(a), y = key(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.id - b.id; });
  const fOut = folders.map((f) => { const ts = top.filter((t) => phOut.some((ph) => ph.id === t.phase_id && ph.folder_id === f.id)); const r = rollup(ts, statusDate, cal); return { ...f, actual_progress: r.actual, planned_progress: r.planned, planned_start: r.start, planned_end: r.end }; });
  const r = rollup(top, statusDate, cal);
  const proj = { ...p, archived: !!p.archived, is_template: !!p.is_template, status_date_effective: statusDate, planned_progress: r.planned, actual_progress: r.actual,
    computed_start: r.start, computed_end: r.end, health: health({ ...r, category: sm.get(p.status_id)?.category }, statusDate, th) };
  return { project: proj, folders: fOut, phases: phOut, tasks: tOut, dependencies: deps.map((d) => ({ ...d, client_visible: !!d.client_visible })), calendar: cal };
}
// Keep the project's planned window in sync with its tasks (expected completion stays a manual forecast unless empty).
export async function syncProjectDates(pid) {
  const r = (await get('SELECT MIN(planned_start) s, MAX(planned_end) e FROM tasks WHERE project_id=?', pid));
  const p = (await get('SELECT * FROM projects WHERE id=?', pid));
  (await run('UPDATE projects SET planned_start=?, planned_end=?, expected_completion=COALESCE(NULLIF(expected_completion,\'\'),?) WHERE id=?', r.s, r.e, r.e, pid));
  return p;
}
export async function runCascade(pid) {
  const p = (await get('SELECT * FROM projects WHERE id=?', pid)); const cal = (await calendarOf(p));
  const tasks = (await all('SELECT id, planned_start, planned_end, duration FROM tasks WHERE project_id=?', pid));
  const deps = (await all('SELECT predecessor_id, successor_id, type, lag FROM dependencies WHERE project_id=?', pid));
  const res = cascade(tasks, deps, cal);
  for (const t of tasks.filter((x) => res.changed.includes(x.id))) await run('UPDATE tasks SET planned_start=?, planned_end=? WHERE id=?', t.planned_start, t.planned_end, t.id);
  (await syncProjectDates(pid)); return res;
}
// Normalise a task's dates/duration using the project's working calendar.
export function normalizeTaskDates(t, cal) {
  const w = cal.weekend, h = cal.holidays;
  if (t.kind === 'milestone') { t.duration = 1; if (t.planned_start && !t.planned_end) t.planned_end = t.planned_start; if (t.planned_end && !t.planned_start) t.planned_start = t.planned_end; return t; }
  if (t.planned_start) t.planned_start = nextWorkday(t.planned_start, w, h);
  if (t.planned_start && t.duration) t.planned_end = workdayIntl(t.planned_start, Math.max(0, Number(t.duration) - 1), w, h);
  else if (t.planned_start && t.planned_end) t.duration = networkdays(t.planned_start, t.planned_end, w, h) || 1;
  else if (t.planned_start) { t.duration = 1; t.planned_end = t.planned_start; } // a start date alone = a one-day task (never leave the end empty)
  else if (t.planned_end) { t.planned_start = t.planned_end; t.duration = 1; }
  return t;
}
export async function nextStartFor(pid, cal) {
  const last = (await get('SELECT MAX(planned_end) e FROM tasks WHERE project_id=?', pid)).e; const p = (await get('SELECT kickoff_date FROM projects WHERE id=?', pid));
  return last ? workdayIntl(last, 1, cal.weekend, cal.holidays) : nextWorkday(p.kickoff_date || today(), cal.weekend, cal.holidays);
}
export async function resequence(table, where, ids) { for (const [i, id] of ids.entries()) await run(`UPDATE ${table} SET sort_order=? WHERE id=?`, i + 1, id); }

// Duplicate: independent copy of structure, dates (shifted to a new kick-off), dependencies and Excel template. Never links back to the original.
export async function duplicateProject(src, { name, client_id, kickoff_date, pm_id, as_template = false, reset_progress = true, copy = {} }) {
  const c = { phases: true, tasks: true, dependencies: true, template: true, fields: true, ...copy };
  return (await tx(async () => {
    const shift = kickoff_date && src.kickoff_date ? diffDays(src.kickoff_date, kickoff_date) : 0; const cal = (await calendarOf(src));
    const mv = (d) => (d ? (shift ? nextWorkday(addDays(d, shift), cal.weekend, cal.holidays) : d) : d);
    const np = (await run(`INSERT INTO projects(client_id,pm_id,name,description,kickoff_date,planned_start,planned_end,expected_completion,status_id,calendar_id,note,status_date,is_template,source_project_id,contact_name,contact_email,contact_phone,client_view)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, client_id ?? src.client_id, pm_id ?? src.pm_id, name, src.description, kickoff_date || src.kickoff_date, mv(src.planned_start), mv(src.planned_end), mv(src.expected_completion),
      (await get("SELECT id FROM statuses WHERE scope='project' AND is_default=1"))?.id, src.calendar_id, src.note, null, as_template ? 1 : 0, src.id, src.contact_name, src.contact_email, src.contact_phone, src.client_view)).id;
    const folderMap = new Map(); const phaseMap = new Map(); const taskMap = new Map(); const fieldMap = new Map();
    if (c.fields) for (const f of await all('SELECT * FROM custom_fields WHERE project_id=? ORDER BY sort_order,id', src.id))
      fieldMap.set(String(f.id), String((await run('INSERT INTO custom_fields(project_id,name,type,options,description,client_visible,required,show_in_list,sort_order) VALUES(?,?,?,?,?,?,?,?,?)', np, f.name, f.type, f.options, f.description, f.client_visible, f.required, f.show_in_list, f.sort_order)).id));
    const remap = (custom) => { const o = json(custom, {}); const out = {}; for (const [k, v] of Object.entries(o)) out[fieldMap.get(k) || k] = v; return JSON.stringify(out); };
    if (c.phases) for (const f of await all('SELECT * FROM folders WHERE project_id=? ORDER BY sort_order,id', src.id)) folderMap.set(f.id, (await run('INSERT INTO folders(project_id,name,color,sort_order) VALUES(?,?,?,?)', np, f.name, f.color, f.sort_order)).id);
    if (c.phases) for (const ph of (await all('SELECT * FROM phases WHERE project_id=? ORDER BY sort_order,id', src.id)))
      phaseMap.set(ph.id, (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id,folder_id) VALUES(?,?,?,?,?,?)', np, ph.name, ph.subtitle, ph.sort_order, reset_progress ? null : ph.status_id, folderMap.get(ph.folder_id) ?? null)).id);
    if (c.phases && c.tasks) {
      const src_tasks = await all('SELECT * FROM tasks WHERE project_id=? ORDER BY sort_order,id', src.id); const dflt = (await get("SELECT id FROM statuses WHERE scope='task' AND is_default=1"))?.id;
      for (const t of src_tasks) taskMap.set(t.id, (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_start,actual_end,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible,department_id,custom)
        VALUES(?,?,'task',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, np, phaseMap.get(t.phase_id), t.name, t.description, t.sort_order, mv(t.planned_start), mv(t.planned_end), t.duration,
        reset_progress ? null : mv(t.actual_start), reset_progress ? null : mv(t.actual_end), reset_progress ? 0 : t.actual_progress, t.weight, reset_progress ? dflt : t.status_id, t.owner_id, t.owner_name, t.responsible_party, t.client_visible, t.department_id, remap(t.custom))).id);
      for (const t of src_tasks) if (t.parent_id && taskMap.has(t.parent_id)) await run('UPDATE tasks SET parent_id=? WHERE id=?', taskMap.get(t.parent_id), taskMap.get(t.id));
    }
    if (c.dependencies) for (const d of (await all('SELECT * FROM dependencies WHERE project_id=?', src.id))) if (taskMap.has(d.predecessor_id) && taskMap.has(d.successor_id))
      (await run(`INSERT INTO dependencies(project_id,predecessor_id,successor_id,type,lag,responsible_party,third_party_name,dependency_type,dep_status,note,client_visible) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        np, taskMap.get(d.predecessor_id), taskMap.get(d.successor_id), d.type, d.lag, d.responsible_party, d.third_party_name, d.dependency_type, reset_progress ? 'pending' : d.dep_status, d.note, d.client_visible));
    if (c.template) for (const t of (await all('SELECT * FROM excel_templates WHERE project_id=?', src.id))) (await run('INSERT INTO excel_templates(project_id,name,path,manifest,sha256) VALUES(?,?,?,?,?)', np, t.name, t.path, t.manifest, t.sha256));
    return np;
  }));
}
