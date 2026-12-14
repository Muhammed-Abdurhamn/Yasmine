// Activity history + in-app notifications (web only — no email).
import { all, get, run, json } from './db.js';

/** Record one change. detail = { changes: [{ field, from, to }] } or any small object. */
export async function logActivity(user, { project_id = null, task_id = null, entity, entity_id = null, entity_name = null, action, detail = {} }) {
  await run('INSERT INTO activity(project_id,task_id,entity,entity_id,entity_name,user_id,action,detail) VALUES(?,?,?,?,?,?,?,?)', project_id, task_id, entity, entity_id, entity_name, user?.id ?? null, action, JSON.stringify(detail));
}
/** Notify people (never the person who did it). */
export async function notify(userIds, { kind, title, body = null, href = null, project_id = null }, actor = null) {
  const ids = [...new Set((userIds || []).map(Number).filter((id) => id && id !== actor?.id))];
  for (const id of ids) await run('INSERT INTO notifications(user_id,kind,title,body,href,project_id,actor_id) VALUES(?,?,?,?,?,?,?)', id, kind, String(title).slice(0, 200), body ? String(body).slice(0, 400) : null, href, project_id, actor?.id ?? null);
  return ids.length;
}
/** @mentions: "@[Name](user:12)" tokens written by the mention picker, or plain "@Full Name" of an active user. */
export async function parseMentions(body) {
  const ids = new Set(); for (const m of String(body).matchAll(/@\[[^\]]{1,80}\]\(user:(\d+)\)/g)) ids.add(Number(m[1]));
  const users = await all('SELECT id, name FROM users WHERE active=1'); const lower = String(body).toLowerCase();
  for (const u of users) if (lower.includes(`@${u.name.toLowerCase()}`)) ids.add(u.id);
  return [...ids].filter((id) => users.some((u) => u.id === id));
}
export const taskPeople = async (taskId) => {
  const t = await get('SELECT owner_id FROM tasks WHERE id=?', taskId);
  return [...new Set([t?.owner_id, ...(await all('SELECT user_id FROM task_assignees WHERE task_id=?', taskId)).map((r) => r.user_id)].filter(Boolean))];
};
export const activityOut = (a) => ({ ...a, detail: json(a.detail, {}) });
