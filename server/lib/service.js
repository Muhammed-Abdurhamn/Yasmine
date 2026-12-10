// Shared domain logic: permissions, project computation (progress + health), duplication.
import { all, get, run, tx, getSetting } from './db.js';
import { HttpError, forbidden, notFound, bad } from './http.js';
import { plannedProgress, actualProgress, rollup, health, today, workdayIntl, networkdays, nextWorkday, addDays, diffDays, cascade, DEFAULT_WEEKEND, DEFAULT_THRESHOLDS } from './schedule.js';
import { json } from './db.js';

export const isAdmin = (u) => u.role === 'super_admin';
export const isMember = async (u, pid) => !!(await get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?', pid, u.id));
export async function canView(u, p) { return u.role !== 'internal_viewer' || (await isMember(u, p.id)); }
export async function canEdit(u, p) { return isAdmin(u) || (u.role === 'project_manager' && (p.pm_id === u.id || (await isMember(u, p.id)))); }
export async function loadProject(ctx, id, { edit = false } = {}) {
  const p = (await get('SELECT * FROM projects WHERE id=?', Number(id)));
  if (!p || !(await canView(ctx.user, p))) throw notFound('Project not found');
  if (edit && !(await canEdit(ctx.user, p))) throw forbidden('You can only change projects assigned to you');
  return p;
}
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
  const tOut = tasks.map((t) => {
    const cat = sm.get(t.status_id)?.category; const planned = plannedProgress(t, statusDate, cal); const actual = cat === 'done' ? 1 : actualProgress(t);
    const roll = { planned, actual, start: t.planned_start, end: t.planned_end, aStart: t.actual_start, category: cat };
    return { ...t, client_visible: !!t.client_visible, owner_name: t.owner_name || owners.get(t.owner_id) || null, planned_progress: planned, actual_progress: actual, health: health(roll, statusDate, th), overdue: !!(t.planned_end && statusDate > t.planned_end && actual < 1 && cat !== 'cancelled') };
  });
  const phOut = phases.map((ph) => {
    const ts = tOut.filter((t) => t.phase_id === ph.id); const r = rollup(ts, statusDate, cal);
    return { ...ph, planned_progress: r.planned, actual_progress: r.actual, planned_start: r.start, planned_end: r.end, actual_start: r.aStart, actual_end: r.aEnd,
      health: health({ ...r, category: sm.get(ph.status_id)?.category }, statusDate, th), task_ids: ts.map((t) => t.id) };
  });
  const r = rollup(tOut, statusDate, cal);
  const proj = { ...p, archived: !!p.archived, is_template: !!p.is_template, status_date_effective: statusDate, planned_progress: r.planned, actual_progress: r.actual,
    computed_start: r.start, computed_end: r.end, health: health({ ...r, category: sm.get(p.status_id)?.category }, statusDate, th) };
  return { project: proj, phases: phOut, tasks: tOut, dependencies: deps.map((d) => ({ ...d, client_visible: !!d.client_visible })), calendar: cal };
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
  return t;
}
export async function nextStartFor(pid, cal) {
  const last = (await get('SELECT MAX(planned_end) e FROM tasks WHERE project_id=?', pid)).e; const p = (await get('SELECT kickoff_date FROM projects WHERE id=?', pid));
  return last ? workdayIntl(last, 1, cal.weekend, cal.holidays) : nextWorkday(p.kickoff_date || today(), cal.weekend, cal.holidays);
}
export async function resequence(table, where, ids) { for (const [i, id] of ids.entries()) await run(`UPDATE ${table} SET sort_order=? WHERE id=?`, i + 1, id); }

// Duplicate: independent copy of structure, dates (shifted to a new kick-off), dependencies and Excel template. Never links back to the original.
export async function duplicateProject(src, { name, client_id, kickoff_date, pm_id, as_template = false, reset_progress = true, copy = {} }) {
  const c = { phases: true, tasks: true, dependencies: true, template: true, ...copy };
  return (await tx(async () => {
    const shift = kickoff_date && src.kickoff_date ? diffDays(src.kickoff_date, kickoff_date) : 0; const cal = (await calendarOf(src));
    const mv = (d) => (d ? (shift ? nextWorkday(addDays(d, shift), cal.weekend, cal.holidays) : d) : d);
    const np = (await run(`INSERT INTO projects(client_id,pm_id,name,description,kickoff_date,planned_start,planned_end,expected_completion,status_id,calendar_id,note,status_date,is_template,source_project_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, client_id ?? src.client_id, pm_id ?? src.pm_id, name, src.description, kickoff_date || src.kickoff_date, mv(src.planned_start), mv(src.planned_end), mv(src.expected_completion),
      (await get("SELECT id FROM statuses WHERE scope='project' AND is_default=1"))?.id, src.calendar_id, src.note, null, as_template ? 1 : 0, src.id)).id;
    const phaseMap = new Map(); const taskMap = new Map();
    if (c.phases) for (const ph of (await all('SELECT * FROM phases WHERE project_id=? ORDER BY sort_order,id', src.id)))
      phaseMap.set(ph.id, (await run('INSERT INTO phases(project_id,name,subtitle,sort_order,status_id) VALUES(?,?,?,?,?)', np, ph.name, ph.subtitle, ph.sort_order, reset_progress ? null : ph.status_id)).id);
    if (c.phases && c.tasks) for (const t of (await all('SELECT * FROM tasks WHERE project_id=? ORDER BY sort_order,id', src.id))) {
      const dflt = (await get("SELECT id FROM statuses WHERE scope=? AND is_default=1", t.kind === 'milestone' ? 'milestone' : 'task'))?.id;
      taskMap.set(t.id, (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_start,actual_end,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, np, phaseMap.get(t.phase_id), t.kind, t.name, t.description, t.sort_order, mv(t.planned_start), mv(t.planned_end), t.duration,
        reset_progress ? null : mv(t.actual_start), reset_progress ? null : mv(t.actual_end), reset_progress ? 0 : t.actual_progress, t.weight, reset_progress ? dflt : t.status_id, t.owner_id, t.owner_name, t.responsible_party, t.client_visible)).id);
      }
    if (c.dependencies) for (const d of (await all('SELECT * FROM dependencies WHERE project_id=?', src.id))) if (taskMap.has(d.predecessor_id) && taskMap.has(d.successor_id))
      (await run(`INSERT INTO dependencies(project_id,predecessor_id,successor_id,type,lag,responsible_party,third_party_name,dependency_type,dep_status,note,client_visible) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        np, taskMap.get(d.predecessor_id), taskMap.get(d.successor_id), d.type, d.lag, d.responsible_party, d.third_party_name, d.dependency_type, reset_progress ? 'pending' : d.dep_status, d.note, d.client_visible));
    if (c.template) for (const t of (await all('SELECT * FROM excel_templates WHERE project_id=?', src.id))) (await run('INSERT INTO excel_templates(project_id,name,path,manifest,sha256) VALUES(?,?,?,?,?)', np, t.name, t.path, t.manifest, t.sha256));
    return np;
  }));
}
