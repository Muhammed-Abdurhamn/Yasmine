// What happens around a task save: assignees, task type, recurrence, activity history and notifications.
import { all, get, run, json } from './db.js';
import { bad } from './http.js';
import { logActivity, notify } from './activity.js';
import { calendarOf, normalizeTaskDates } from './service.js';
import { addDays, nextWorkday, parseISO } from './schedule.js';

export async function cleanTypeId(v) { if (v == null || v === '') return null; if (!(await get('SELECT 1 FROM task_types WHERE id=?', Number(v)))) throw bad('Task type not found'); return Number(v); }
export const defaultTypeId = async () => (await get('SELECT id FROM task_types WHERE is_default=1 ORDER BY id LIMIT 1'))?.id ?? null;
/** { freq: 'daily'|'weekly'|'monthly', interval: 1..365, until?: 'YYYY-MM-DD' } or null */
export function cleanRecurrence(v) {
  if (v == null || v === '' || v === false) return null; const r = typeof v === 'string' ? json(v, null) : v; if (!r || !r.freq) return null;
  if (!['daily', 'weekly', 'monthly'].includes(r.freq)) throw bad('Repeat must be daily, weekly or monthly');
  const interval = Math.max(1, Math.min(365, Math.round(Number(r.interval) || 1))); const until = r.until ? parseISO(r.until) : null; if (r.until && !until) throw bad('Repeat-until must be a date');
  return JSON.stringify({ freq: r.freq, interval, ...(until ? { until } : {}) });
}
export async function assigneesOf(taskId) { return (await all('SELECT user_id FROM task_assignees WHERE task_id=? ORDER BY user_id', taskId)).map((r) => r.user_id); }
export async function setAssignees(taskId, ids) {
  const valid = new Set((await all('SELECT id FROM users WHERE active=1')).map((u) => u.id)); const want = [...new Set((ids || []).map(Number).filter((i) => valid.has(i)))];
  await run('DELETE FROM task_assignees WHERE task_id=?', taskId); for (const u of want) await run('INSERT INTO task_assignees(task_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING', taskId, u);
  return want;
}
const FIELDS = { name: 'Name', status_id: 'Status', planned_start: 'Planned start', planned_end: 'Planned end', duration: 'Duration', actual_progress: 'Progress', actual_start: 'Actual start', actual_end: 'Actual end',
  owner_id: 'Owner', department_id: 'Department', type_id: 'Type', phase_id: 'Phase', parent_id: 'Parent task', responsible_party: 'Responsible party', description: 'Description', recurrence: 'Repeat', client_visible: 'Shown to client' };
/** Record what changed, notify new owner / assignees, create the next occurrence of a repeating task that was just completed. */
export async function afterTaskSaved(user, p, before, after, { assigneesBefore = [], assigneesAfter = null, created = false } = {}) {
  const href = `#/projects/${p.id}/structure?task=${after.id}`;
  if (created) await logActivity(user, { project_id: p.id, task_id: after.id, entity: 'task', entity_id: after.id, entity_name: after.name, action: 'created' });
  else {
    const changes = Object.keys(FIELDS).filter((k) => String(before[k] ?? '') !== String(after[k] ?? '')).map((k) => ({ field: FIELDS[k], key: k, from: k === 'description' ? undefined : before[k] ?? null, to: k === 'description' ? undefined : after[k] ?? null }));
    if (assigneesAfter && assigneesAfter.join(',') !== assigneesBefore.join(',')) changes.push({ field: 'Assignees', key: 'assignees', from: assigneesBefore, to: assigneesAfter });
    if (changes.length) await logActivity(user, { project_id: p.id, task_id: after.id, entity: 'task', entity_id: after.id, entity_name: after.name, action: 'updated', detail: { changes } });
  }
  const newPeople = [...(assigneesAfter || []).filter((u) => !assigneesBefore.includes(u)), ...(after.owner_id && after.owner_id !== before?.owner_id ? [after.owner_id] : [])];
  if (newPeople.length) await notify(newPeople, { kind: 'assigned', title: `Assigned to you: ${after.name}`, body: p.name, href, project_id: p.id }, user);
  const catOf = async (id) => (id ? (await get('SELECT category FROM statuses WHERE id=?', id))?.category : null);
  if (!created && after.recurrence && (await catOf(after.status_id)) === 'done' && (await catOf(before.status_id)) !== 'done') await spawnNext(user, p, after);
}
async function spawnNext(user, p, t) {
  const r = json(t.recurrence, null); if (!r) return null; const cal = await calendarOf(p);
  const base = t.planned_start || new Date().toISOString().slice(0, 10);
  let start = r.freq === 'daily' ? addDays(base, r.interval) : r.freq === 'weekly' ? addDays(base, 7 * r.interval) : (() => { const d = new Date(base + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + r.interval); return d.toISOString().slice(0, 10); })();
  start = nextWorkday(start, cal.weekend, cal.holidays); if (r.until && start > r.until) { await run('UPDATE tasks SET recurrence=NULL WHERE id=?', t.id); return null; }
  const nt = { planned_start: start, duration: t.duration || 1, kind: 'task' }; normalizeTaskDates(nt, cal);
  const dflt = (await get("SELECT id FROM statuses WHERE scope='task' AND is_default=1"))?.id;
  const id = (await run(`INSERT INTO tasks(project_id,phase_id,kind,name,description,sort_order,planned_start,planned_end,duration,actual_progress,weight,status_id,owner_id,owner_name,responsible_party,client_visible,parent_id,department_id,custom,type_id,recurrence,recur_source_id)
    VALUES(?,?,'task',?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?)`, t.project_id, t.phase_id, t.name, t.description, t.sort_order + 0.5, nt.planned_start, nt.planned_end, nt.duration, t.weight, dflt, t.owner_id, t.owner_name, t.responsible_party, t.client_visible,
    t.parent_id, t.department_id, t.custom, t.type_id, t.recurrence, t.recur_source_id || t.id)).id;
  await run('UPDATE tasks SET recurrence=NULL WHERE id=?', t.id); // the repeat moves to the new occurrence
  for (const a of await assigneesOf(t.id)) await run('INSERT INTO task_assignees(task_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING', id, a);
  for (const c of await all('SELECT * FROM checklist_items WHERE task_id=? ORDER BY sort_order,id', t.id)) await run('INSERT INTO checklist_items(task_id,text,assignee_id,sort_order) VALUES(?,?,?,?)', id, c.text, c.assignee_id, c.sort_order);
  await logActivity(user, { project_id: p.id, task_id: id, entity: 'task', entity_id: id, entity_name: t.name, action: 'repeated', detail: { from_task: t.id, start: nt.planned_start } });
  await notify(await assigneesOf(id), { kind: 'recurring', title: `Next occurrence: ${t.name}`, body: `Starts ${nt.planned_start}`, href: `#/projects/${p.id}/structure?task=${id}`, project_id: p.id }, user);
  return id;
}
