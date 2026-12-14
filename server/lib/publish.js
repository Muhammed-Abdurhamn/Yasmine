// Client update approval workflow: Draft → Pending approval → Approved → Published (or Rejected), older published versions → Archived.
// Nothing reaches the client portal except through publishUpdate().
import { all, get, run, json } from './db.js';
import { bad, forbidden, notFound } from './http.js';
import { logActivity, notify } from './activity.js';
import { enqueue, cancelJobs, onJob } from './jobs.js';
import { isApprover, canEdit } from './service.js';

export const UPDATE_KINDS = ['item', 'progress', 'note', 'file', 'minutes', 'approval'];
const nowIso = () => new Date().toISOString();
const updHref = (pid, id) => `#/projects/${pid}/client-updates?update=${id}`;

/** Working values of a client item that the client would see once published. */
export const itemSnapshot = (it, deptName = null) => ({ name: it.name, description: it.description || null, kind: it.kind, status: it.status, progress: it.kind === 'request' ? null : it.progress,
  committed_date: it.committed_date || null, agreed_date: it.agreed_date || null, actual_date: it.actual_date || null, department: deptName, milestone_id: it.milestone_id || null });
export async function itemDept(it) { if (!it.department_id) return null; const d = await get('SELECT name, client_label FROM departments WHERE id=?', it.department_id); return d ? d.client_label || d.name : null; }

/** Build a draft for one change. Returns the new update's id. */
export async function createUpdate(user, p, { kind, item_id, file_id, update_id, meeting_id, approval_id, progress, note, title }) {
  if (!UPDATE_KINDS.includes(kind)) throw bad('Unknown client update type');
  let payload = {}; let before = null; let t = title;
  if (kind === 'item') {
    const it = await get('SELECT * FROM client_items WHERE id=? AND project_id=?', Number(item_id), p.id); if (!it) throw notFound('Milestone or deliverable not found');
    payload = { item_id: it.id, fields: itemSnapshot(it, await itemDept(it)) }; before = json(it.pub, null); t = t || `${{ milestone: 'Milestone', deliverable: 'Deliverable', request: 'Client action' }[it.kind]}: ${it.name}`;
  } else if (kind === 'progress') {
    const v = progress !== undefined && progress !== null && progress !== '' ? Number(progress) : p.client_progress; if (v == null || !(v >= 0 && v <= 1)) throw bad('Set the client progress (0–100%) first');
    payload = { progress: v }; before = { progress: p.pub_progress }; t = t || `Overall progress: ${Math.round(v * 100)}%`;
  } else if (kind === 'note') {
    const u = await get('SELECT * FROM project_updates WHERE id=? AND project_id=?', Number(update_id), p.id); if (!u) throw notFound('Project update not found');
    payload = { update_id: u.id, body: u.body }; t = t || `Project update: ${u.body.slice(0, 60)}${u.body.length > 60 ? '…' : ''}`;
  } else if (kind === 'file') {
    const f = await get("SELECT * FROM files WHERE id=? AND owner_type='project' AND owner_id=?", Number(file_id), p.id); if (!f) throw notFound('File not found');
    payload = { file_id: f.id, name: f.name }; t = t || `File: ${f.name}`;
  } else if (kind === 'minutes') {
    const m = await get('SELECT * FROM meetings WHERE id=? AND project_id=?', Number(meeting_id), p.id); if (!m) throw notFound('Meeting not found in this project');
    if (!m.official_rev_id) throw bad('Finalize the minutes before sharing them with the client');
    payload = { meeting_id: m.id, title: m.title, rev_id: m.official_rev_id }; t = t || `Minutes: ${m.title}`;
  } else if (kind === 'approval') {
    const a = await get('SELECT * FROM project_approvals WHERE id=? AND project_id=?', Number(approval_id), p.id); if (!a) throw notFound('Approval record not found');
    payload = { approval_id: a.id, title: a.title }; t = t || `Approval on record: ${a.title}`;
  }
  const id = (await run('INSERT INTO client_updates(project_id,kind,title,note,payload,before,created_by) VALUES(?,?,?,?,?,?,?)', p.id, kind, String(t).slice(0, 200), note ? String(note).slice(0, 2000) : null, JSON.stringify(payload), before ? JSON.stringify(before) : null, user?.id ?? null)).id;
  await logActivity(user, { project_id: p.id, entity: 'client_update', entity_id: id, entity_name: t, action: 'drafted' });
  return id;
}
export async function approversFor(p) {
  const cands = await all("SELECT * FROM users WHERE active=1 AND (role='super_admin' OR (role='project_manager' AND can_approve=1))");
  const out = []; for (const u of cands) if (await canEdit(u, p)) out.push(u.id); return out;
}
export async function submitUpdate(user, p, u) {
  if (!['draft', 'rejected'].includes(u.state)) throw bad('Only drafts can be submitted');
  await run("UPDATE client_updates SET state='pending', submitted_at=?, decided_by=NULL, decided_at=NULL, decision_note=NULL WHERE id=?", nowIso(), u.id);
  await logActivity(user, { project_id: p.id, entity: 'client_update', entity_id: u.id, entity_name: u.title, action: 'submitted' });
  await notify(await approversFor(p), { kind: 'approval_request', title: `Approval needed: ${u.title}`, body: p.name, href: updHref(p.id, u.id), project_id: p.id }, user);
}
export async function approveUpdate(user, p, u, { note, publish = 'now', publish_at } = {}) {
  if (!isApprover(user)) throw forbidden('You do not have the right to approve client updates');
  if (!['pending', 'draft'].includes(u.state)) throw bad('This update is not waiting for approval');
  await run("UPDATE client_updates SET state='approved', decided_by=?, decided_at=?, decision_note=?, submitted_at=COALESCE(submitted_at, ?) WHERE id=?", user.id, nowIso(), note || null, nowIso(), u.id);
  await logActivity(user, { project_id: p.id, entity: 'client_update', entity_id: u.id, entity_name: u.title, action: 'approved' });
  if (publish === 'schedule') {
    const at = new Date(publish_at); if (isNaN(at) || at < new Date()) throw bad('Choose a publishing time in the future');
    await run('UPDATE client_updates SET publish_at=? WHERE id=?', at.toISOString(), u.id); await enqueue('publish_update', { id: u.id }, { runAt: at.toISOString(), dedupe: `publish:${u.id}:${at.toISOString()}` });
    if (u.created_by) await notify([u.created_by], { kind: 'approved', title: `Approved, publishing ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC: ${u.title}`, href: updHref(p.id, u.id), project_id: p.id }, user);
    return { state: 'approved', publish_at: at.toISOString() };
  }
  if (publish === 'now') { await publishUpdate(user, u.id); return { state: 'published' }; }
  if (u.created_by) await notify([u.created_by], { kind: 'approved', title: `Approved: ${u.title}`, href: updHref(p.id, u.id), project_id: p.id }, user);
  return { state: 'approved' };
}
export async function rejectUpdate(user, p, u, note) {
  if (!isApprover(user)) throw forbidden('You do not have the right to approve client updates');
  if (!['pending', 'approved'].includes(u.state)) throw bad('Only updates waiting for approval can be rejected');
  await run("UPDATE client_updates SET state='rejected', decided_by=?, decided_at=?, decision_note=?, publish_at=NULL WHERE id=?", user.id, nowIso(), note || null, u.id);
  for (const j of await all("SELECT dedupe FROM jobs WHERE kind='publish_update' AND state='queued' AND payload=?", JSON.stringify({ id: u.id }))) await cancelJobs(j.dedupe);
  await logActivity(user, { project_id: p.id, entity: 'client_update', entity_id: u.id, entity_name: u.title, action: 'rejected', detail: { note } });
  if (u.created_by) await notify([u.created_by], { kind: 'rejected', title: `Changes requested: ${u.title}`, body: note || null, href: updHref(p.id, u.id), project_id: p.id }, user);
}
/** Apply an approved update to what the client sees. Older published versions of the same thing are archived. */
export async function publishUpdate(user, id) {
  const u = await get('SELECT * FROM client_updates WHERE id=?', id); if (!u) throw notFound('Client update not found');
  if (u.state === 'published') return; if (u.state !== 'approved') throw bad('Only approved updates can be published');
  const pl = json(u.payload, {}); const at = nowIso(); const sameKey = async (where, ...args) => run(`UPDATE client_updates SET state='archived' WHERE project_id=? AND state='published' AND kind=? AND id<>? ${where}`, u.project_id, u.kind, u.id, ...args);
  if (u.kind === 'item') {
    const it = await get('SELECT id FROM client_items WHERE id=?', pl.item_id); if (!it) throw bad('That milestone or deliverable was deleted');
    await run('UPDATE client_items SET pub=?, published=1, published_at=? WHERE id=?', JSON.stringify(pl.fields), at, pl.item_id); await sameKey("AND payload::jsonb->>'item_id' = ?", String(pl.item_id));
  } else if (u.kind === 'progress') { await run('UPDATE projects SET pub_progress=?, pub_progress_at=? WHERE id=?', pl.progress, at, u.project_id); await sameKey(''); }
  else if (u.kind === 'note') await run('UPDATE project_updates SET client_visible=1 WHERE id=?', pl.update_id);
  else if (u.kind === 'file') await run('UPDATE files SET client_visible=1 WHERE id=?', pl.file_id);
  else if (u.kind === 'minutes') await run('UPDATE meetings SET client_visible=1 WHERE id=?', pl.meeting_id);
  else if (u.kind === 'approval') await run('UPDATE project_approvals SET client_visible=1 WHERE id=?', pl.approval_id);
  await run("UPDATE client_updates SET state='published', published_at=?, published_by=? WHERE id=?", at, user?.id ?? null, u.id);
  await logActivity(user, { project_id: u.project_id, entity: 'client_update', entity_id: u.id, entity_name: u.title, action: 'published' });
  if (u.created_by) await notify([u.created_by], { kind: 'published', title: `Published to the client: ${u.title}`, href: updHref(u.project_id, u.id), project_id: u.project_id }, user);
}
onJob('publish_update', async ({ id }) => { const u = await get('SELECT state FROM client_updates WHERE id=?', id); if (u?.state === 'approved') await publishUpdate(null, id); });

/** “Show this to the client” on a file, written update, minutes or approval record = a pending client update, never an instant publish. */
export async function requestShare(user, p, kind, refs) {
  const open = await get("SELECT id FROM client_updates WHERE project_id=? AND kind=? AND state IN('draft','pending','approved') AND payload::jsonb->>? = ?", p.id, kind, Object.keys(refs)[0], String(Object.values(refs)[0]));
  if (open) return open.id;
  const id = await createUpdate(user, p, { kind, ...refs }); const u = await get('SELECT * FROM client_updates WHERE id=?', id); await submitUpdate(user, p, u); return id;
}
