// Client delivery layer: milestones, deliverables and client action requests, their client-facing dates (editable, with full history),
// manual client progress, the client update approval workflow, and the commitments report.
import { route, bad, notFound } from '../lib/http.js';
import { all, get, run, tx, json, filterAsync } from '../lib/db.js';
import { loadProject, computeProject, canView, isApprover, requireRole } from '../lib/service.js';
import { parseISO, diffDays, today } from '../lib/schedule.js';
import { logActivity } from '../lib/activity.js';
import { createUpdate, submitUpdate, approveUpdate, rejectUpdate, publishUpdate, itemSnapshot, itemDept } from '../lib/publish.js';
import { cancelJobs } from '../lib/jobs.js';
import { buildReportXlsx } from '../lib/reportXlsx.js';

const str = (v, max = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, max));
const req = (v, l) => { if (v == null || String(v).trim() === '') throw bad(`${l} is required`); return String(v).trim(); };
const date = (v, l) => { if (v == null || v === '') return null; const d = parseISO(v); if (!d) throw bad(`${l} must be a valid date (YYYY-MM-DD)`); return d; };
export const ITEM_STATUSES = { milestone: ['not_started', 'in_progress', 'awaiting_client', 'on_hold', 'completed'], deliverable: ['not_started', 'in_progress', 'awaiting_client', 'on_hold', 'completed'], request: ['open', 'received', 'closed'] };
const DATE_FIELDS = { committed_date: 'Original commitment', agreed_date: 'Current agreed date', actual_date: 'Actual completion' };

// ---------- client items ----------
async function itemsFor(p) {
  const items = await all('SELECT * FROM client_items WHERE project_id=? ORDER BY sort_order, id', p.id); if (!items.length) return [];
  const c = await computeProject(p); const tmap = new Map(c.tasks.map((t) => [t.id, t]));
  const links = await all(`SELECT * FROM client_item_tasks WHERE item_id IN (${items.map((i) => i.id).join(',')})`);
  const depts = new Map((await all('SELECT id, name, client_label FROM departments')).map((d) => [d.id, d]));
  const hist = new Map((await all(`SELECT entity_id, COUNT(*)::int AS n FROM date_history WHERE entity='client_item' AND entity_id IN (${items.map((i) => i.id).join(',')}) GROUP BY entity_id`)).map((r) => [r.entity_id, r.n]));
  const open = new Map((await all("SELECT payload, state FROM client_updates WHERE project_id=? AND kind='item' AND state IN('draft','pending','approved')", p.id)).map((u) => [json(u.payload, {}).item_id, u.state]));
  return items.map((it) => {
    const lk = links.filter((l) => l.item_id === it.id).map((l) => ({ task_id: l.task_id, counts: !!l.counts, name: tmap.get(l.task_id)?.name, progress: tmap.get(l.task_id)?.actual_progress ?? 0, planned_end: tmap.get(l.task_id)?.planned_end, done: (tmap.get(l.task_id)?.actual_progress ?? 0) >= 1 }));
    const counted = lk.filter((l) => l.counts && tmap.has(l.task_id)); const internal = counted.length ? counted.reduce((s, l) => s + l.progress, 0) / counted.length : null;
    const forecast = lk.map((l) => l.planned_end).filter(Boolean).sort().pop() || null; const pub = json(it.pub, null); const dept = depts.get(it.department_id);
    const snap = itemSnapshot(it, dept ? dept.client_label || dept.name : null); const changed = !pub ? true : Object.keys(snap).some((k) => String(snap[k] ?? '') !== String(pub[k] ?? ''));
    const flags = [];
    if (changed) flags.push(pub ? 'Changes not published' : 'Not published yet');
    if (counted.length && counted.every((l) => l.done) && it.status !== 'completed' && it.kind !== 'request') flags.push('All linked tasks are done');
    if (internal != null && Math.abs(internal - it.progress) >= 0.1 && it.kind !== 'request') flags.push(`Internal progress is ${Math.round(internal * 100)}%`);
    if (forecast && it.agreed_date && forecast > it.agreed_date && it.status !== 'completed') flags.push(`Internal forecast ${forecast} is after the agreed date`);
    return { ...it, pub, published: !!it.published, links: lk, internal_progress: internal, forecast_date: forecast, department_name: dept?.name || null, client_department: dept ? dept.client_label || dept.name : null,
      unpublished_changes: changed, flags, open_update: open.get(it.id) || null, date_changes: hist.get(it.id) || 0,
      variance_days: it.actual_date && it.committed_date ? diffDays(it.committed_date, it.actual_date) : null };
  });
}
const itemOf = async (ctx, edit = true) => { const it = await get('SELECT * FROM client_items WHERE id=?', Number(ctx.params.id)); if (!it) throw notFound('Item not found'); const p = await loadProject(ctx, it.project_id, { edit }); return { it, p }; };
async function itemFields(b, cur, pid) {
  const m = { ...cur, ...b }; const kind = cur?.kind || m.kind; if (!ITEM_STATUSES[kind]) throw bad('Choose milestone, deliverable or client action');
  const status = m.status || ITEM_STATUSES[kind][0]; if (!ITEM_STATUSES[kind].includes(status)) throw bad('Invalid status');
  const ms = m.milestone_id ? await get("SELECT id FROM client_items WHERE id=? AND project_id=? AND kind='milestone'", Number(m.milestone_id), pid) : null; if (m.milestone_id && !ms) throw bad('Milestone not found in this project');
  const ph = m.phase_id ? await get('SELECT id FROM phases WHERE id=? AND project_id=?', Number(m.phase_id), pid) : null; if (m.phase_id && !ph) throw bad('Phase not found in this project');
  const dept = m.department_id ? await get('SELECT id FROM departments WHERE id=?', Number(m.department_id)) : null; if (m.department_id && !dept) throw bad('Department not found');
  const committed = date(m.committed_date, 'Original commitment'); const agreed = date(m.agreed_date, 'Current agreed date') || (!cur?.id ? committed : null);
  let progress = Math.max(0, Math.min(1, Number(m.progress) || 0)); let actual = date(m.actual_date, 'Actual completion');
  if (status === 'completed' && kind !== 'request') { progress = 1; actual = actual || today(); }
  return { kind, name: req(m.name, 'Name').slice(0, 200), description: str(m.description, 4000), milestone_id: kind === 'milestone' ? null : ms?.id ?? null, phase_id: ph?.id ?? null, department_id: dept?.id ?? null, status, progress, committed_date: committed, agreed_date: agreed, actual_date: actual };
}
route('GET', '/api/projects/:id/client-items', async (ctx) => { const p = await loadProject(ctx, ctx.params.id); return itemsFor(p); });
route('POST', '/api/projects/:id/client-items', async (ctx) => {
  const p = await loadProject(ctx, ctx.params.id, { edit: true }); const f = await itemFields(ctx.body, {}, p.id);
  const max = (await get('SELECT COALESCE(MAX(sort_order),0) m FROM client_items WHERE project_id=?', p.id)).m;
  const id = (await run(`INSERT INTO client_items(project_id,kind,name,description,milestone_id,phase_id,department_id,status,progress,committed_date,agreed_date,actual_date,sort_order,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    p.id, f.kind, f.name, f.description, f.milestone_id, f.phase_id, f.department_id, f.status, f.progress, f.committed_date, f.agreed_date, f.actual_date, max + 1, ctx.user.id)).id;
  for (const k of Object.keys(DATE_FIELDS)) if (f[k]) await run("INSERT INTO date_history(project_id,entity,entity_id,field,old_value,new_value,reason,user_id) VALUES(?,'client_item',?,?,NULL,?,?,?)", p.id, id, k, f[k], 'Initial value', ctx.user.id);
  if (Array.isArray(ctx.body.links)) await setLinks(id, p.id, ctx.body.links); else if (Array.isArray(ctx.body.task_ids)) await setLinks(id, p.id, ctx.body.task_ids.map((t) => ({ task_id: t, counts: true })));
  await logActivity(ctx.user, { project_id: p.id, entity: 'client_item', entity_id: id, entity_name: f.name, action: 'created', detail: { kind: f.kind } });
  return { id };
});
// Any date can be edited at any time; every change is kept (old value, new value, reason, who agreed, who, when).
route('PATCH', '/api/client-items/:id', async (ctx) => {
  const { it, p } = await itemOf(ctx); const f = await itemFields(ctx.body, it, p.id); const b = ctx.body;
  await run('UPDATE client_items SET name=?,description=?,milestone_id=?,phase_id=?,department_id=?,status=?,progress=?,committed_date=?,agreed_date=?,actual_date=? WHERE id=?',
    f.name, f.description, f.milestone_id, f.phase_id, f.department_id, f.status, f.progress, f.committed_date, f.agreed_date, f.actual_date, it.id);
  const changes = [];
  for (const k of Object.keys(DATE_FIELDS)) if ((it[k] || null) !== (f[k] || null)) {
    await run("INSERT INTO date_history(project_id,entity,entity_id,field,old_value,new_value,reason,agreed_by,user_id) VALUES(?,'client_item',?,?,?,?,?,?,?)", p.id, it.id, k, it[k] || null, f[k] || null, str(b.reason, 500), str(b.agreed_by, 200), ctx.user.id);
    changes.push({ field: DATE_FIELDS[k], from: it[k], to: f[k] });
  }
  for (const [k, l] of [['status', 'Status'], ['progress', 'Client progress'], ['name', 'Name']]) if (String(it[k]) !== String(f[k])) changes.push({ field: l, from: it[k], to: f[k] });
  if (changes.length) await logActivity(ctx.user, { project_id: p.id, entity: 'client_item', entity_id: it.id, entity_name: f.name, action: 'updated', detail: { changes, reason: str(b.reason, 500) } });
  if (Array.isArray(b.links)) await setLinks(it.id, p.id, b.links);
  return { ok: true };
});
async function setLinks(itemId, pid, links) {
  await run('DELETE FROM client_item_tasks WHERE item_id=?', itemId);
  for (const l of links) { const t = await get('SELECT id FROM tasks WHERE id=? AND project_id=?', Number(l.task_id), pid); if (t) await run('INSERT INTO client_item_tasks(item_id,task_id,counts) VALUES(?,?,?) ON CONFLICT DO NOTHING', itemId, t.id, l.counts === false ? 0 : 1); }
}
route('DELETE', '/api/client-items/:id', async (ctx) => { const { it, p } = await itemOf(ctx); await run('DELETE FROM client_items WHERE id=?', it.id); await logActivity(ctx.user, { project_id: p.id, entity: 'client_item', entity_id: it.id, entity_name: it.name, action: 'deleted' }); return { ok: true }; });
route('POST', '/api/client-items/:id/unpublish', async (ctx) => { const { it, p } = await itemOf(ctx); await run('UPDATE client_items SET published=0 WHERE id=?', it.id); await logActivity(ctx.user, { project_id: p.id, entity: 'client_item', entity_id: it.id, entity_name: it.name, action: 'hidden from client' }); return { ok: true }; });
route('GET', '/api/client-items/:id/history', async (ctx) => {
  const { it } = await itemOf(ctx, false);
  return { dates: await all("SELECT h.*, u.name AS user_name FROM date_history h LEFT JOIN users u ON u.id=h.user_id WHERE entity='client_item' AND entity_id=? ORDER BY h.id DESC", it.id),
    updates: (await all("SELECT u.id, u.title, u.state, u.created_at, u.published_at, x.name AS created_by_name FROM client_updates u LEFT JOIN users x ON x.id=u.created_by WHERE kind='item' AND payload::jsonb->>'item_id'=? ORDER BY u.id DESC", String(it.id))) };
});
route('POST', '/api/projects/:id/client-items/reorder', async (ctx) => { const p = await loadProject(ctx, ctx.params.id, { edit: true }); for (const [i, id] of (ctx.body.ids || []).entries()) await run('UPDATE client_items SET sort_order=? WHERE id=? AND project_id=?', i + 1, Number(id), p.id); return { ok: true }; });
route('PUT', '/api/projects/:id/client-progress', async (ctx) => {
  const p = await loadProject(ctx, ctx.params.id, { edit: true }); const v = ctx.body.progress === null || ctx.body.progress === '' ? null : Math.max(0, Math.min(1, Number(ctx.body.progress)));
  await run('UPDATE projects SET client_progress=? WHERE id=?', v, p.id); return { ok: true, client_progress: v };
});

// ---------- client updates (approval workflow) ----------
const updOut = (u) => ({ ...u, payload: json(u.payload, {}), before: json(u.before, null) });
route('GET', '/api/projects/:id/client-updates', async (ctx) => {
  const p = await loadProject(ctx, ctx.params.id, { edit: true }); const c = await computeProject(p);
  const rows = (await all(`SELECT u.*, a.name AS created_by_name, b.name AS decided_by_name, x.name AS published_by_name FROM client_updates u LEFT JOIN users a ON a.id=u.created_by LEFT JOIN users b ON b.id=u.decided_by LEFT JOIN users x ON x.id=u.published_by
    WHERE u.project_id=? ORDER BY CASE u.state WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'draft' THEN 2 WHEN 'rejected' THEN 3 WHEN 'published' THEN 4 ELSE 5 END, u.id DESC`, p.id)).map(updOut);
  return { updates: rows, can_approve: isApprover(ctx.user), progress: { internal: c.project.actual_progress, draft: p.client_progress, published: p.pub_progress, published_at: p.pub_progress_at } };
});
route('POST', '/api/projects/:id/client-updates', async (ctx) => {
  const p = await loadProject(ctx, ctx.params.id, { edit: true }); const b = ctx.body;
  const id = await createUpdate(ctx.user, p, b); let u = await get('SELECT * FROM client_updates WHERE id=?', id);
  if (b.publish_now) { if (!isApprover(ctx.user)) throw bad('Only approvers can publish straight away — submit it for approval instead'); await approveUpdate(ctx.user, p, u, { note: 'Published by approver', publish: 'now' }); }
  else if (b.submit) await submitUpdate(ctx.user, p, u);
  u = await get('SELECT * FROM client_updates WHERE id=?', id); return updOut(u);
});
const updOf = async (ctx) => { const u = await get('SELECT * FROM client_updates WHERE id=?', Number(ctx.params.id)); if (!u) throw notFound('Client update not found'); const p = await loadProject(ctx, u.project_id, { edit: true }); return { u, p }; };
route('PATCH', '/api/client-updates/:id', async (ctx) => { const { u } = await updOf(ctx); if (!['draft', 'rejected'].includes(u.state)) throw bad('Only drafts can be edited'); await run('UPDATE client_updates SET title=?, note=? WHERE id=?', str(ctx.body.title, 200) || u.title, ctx.body.note !== undefined ? str(ctx.body.note, 2000) : u.note, u.id); return { ok: true }; });
route('POST', '/api/client-updates/:id/refresh', async (ctx) => { // re-take the current values into a draft
  const { u, p } = await updOf(ctx); if (!['draft', 'rejected'].includes(u.state)) throw bad('Only drafts can be refreshed'); const pl = json(u.payload, {});
  if (u.kind === 'item') { const it = await get('SELECT * FROM client_items WHERE id=?', pl.item_id); if (!it) throw bad('Item was deleted'); await run('UPDATE client_updates SET payload=? WHERE id=?', JSON.stringify({ item_id: it.id, fields: itemSnapshot(it, await itemDept(it)) }), u.id); }
  if (u.kind === 'progress' && p.client_progress != null) await run('UPDATE client_updates SET payload=?, title=? WHERE id=?', JSON.stringify({ progress: p.client_progress }), `Overall progress: ${Math.round(p.client_progress * 100)}%`, u.id);
  return { ok: true };
});
route('POST', '/api/client-updates/:id/submit', async (ctx) => { const { u, p } = await updOf(ctx); await submitUpdate(ctx.user, p, u); return { ok: true }; });
route('POST', '/api/client-updates/:id/approve', async (ctx) => { const { u, p } = await updOf(ctx); return approveUpdate(ctx.user, p, u, { note: str(ctx.body.note, 1000), publish: ctx.body.publish || 'now', publish_at: ctx.body.publish_at }); });
route('POST', '/api/client-updates/:id/reject', async (ctx) => { const { u, p } = await updOf(ctx); await rejectUpdate(ctx.user, p, u, str(ctx.body.note, 1000)); return { ok: true }; });
route('POST', '/api/client-updates/:id/publish', async (ctx) => { const { u } = await updOf(ctx); if (!isApprover(ctx.user)) throw bad('Only approvers can publish'); await publishUpdate(ctx.user, u.id); return { ok: true }; });
route('POST', '/api/client-updates/:id/withdraw', async (ctx) => {
  const { u, p } = await updOf(ctx); if (!['pending', 'approved'].includes(u.state)) throw bad('Only pending or approved updates can be withdrawn');
  await run("UPDATE client_updates SET state='draft', publish_at=NULL WHERE id=?", u.id); await cancelJobs(`publish:${u.id}:${u.publish_at}`);
  await logActivity(ctx.user, { project_id: p.id, entity: 'client_update', entity_id: u.id, entity_name: u.title, action: 'withdrawn' }); return { ok: true };
});
route('DELETE', '/api/client-updates/:id', async (ctx) => { const { u } = await updOf(ctx); if (!['draft', 'rejected'].includes(u.state)) throw bad('Only drafts and rejected updates can be deleted'); await run('DELETE FROM client_updates WHERE id=?', u.id); return { ok: true }; });
route('GET', '/api/client-updates/pending', async (ctx) => { // approvals waiting for me (dashboard + inbox)
  if (!isApprover(ctx.user)) return [];
  const rows = await all("SELECT u.id, u.title, u.kind, u.project_id, u.submitted_at, p.name AS project, x.name AS created_by_name, p.pm_id FROM client_updates u JOIN projects p ON p.id=u.project_id LEFT JOIN users x ON x.id=u.created_by WHERE u.state='pending' ORDER BY u.submitted_at");
  return filterAsync(rows, async (r) => ctx.user.role === 'super_admin' || r.pm_id === ctx.user.id || !!(await get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?', r.project_id, ctx.user.id)));
});

// ---------- commitments report: original vs current vs actual ----------
async function commitmentRows(ctx) {
  requireRole(ctx, 'super_admin', 'project_manager'); const q = ctx.query; let projects = await filterAsync(await all('SELECT p.*, c.name AS client_name, u.name AS pm_name FROM projects p JOIN clients c ON c.id=p.client_id LEFT JOIN users u ON u.id=p.pm_id WHERE p.is_template=0'), (p) => canView(ctx.user, p));
  if (q.client_id) projects = projects.filter((p) => p.client_id === Number(q.client_id)); if (q.project_id) projects = projects.filter((p) => p.id === Number(q.project_id));
  if (q.pm_id) projects = projects.filter((p) => p.pm_id === Number(q.pm_id)); if (q.status_id) projects = projects.filter((p) => p.status_id === Number(q.status_id));
  if (!projects.length) return [];
  const items = await all(`SELECT * FROM client_items WHERE kind<>'request' AND project_id IN (${projects.map((p) => p.id).join(',')}) ORDER BY project_id, sort_order, id`);
  const pmap = new Map(projects.map((p) => [p.id, p])); const t = today();
  const firstCommit = new Map((await all("SELECT DISTINCT ON (entity_id) entity_id, new_value FROM date_history WHERE entity='client_item' AND field='committed_date' AND new_value IS NOT NULL ORDER BY entity_id, id")).map((r) => [r.entity_id, r.new_value]));
  const revisions = new Map((await all("SELECT entity_id, COUNT(*)::int AS n FROM date_history WHERE entity='client_item' AND field='agreed_date' AND old_value IS NOT NULL GROUP BY entity_id")).map((r) => [r.entity_id, r.n]));
  return items.map((it) => {
    const p = pmap.get(it.project_id); const original = firstCommit.get(it.id) || it.committed_date; const ref = it.agreed_date || it.committed_date; const done = it.status === 'completed' && it.actual_date;
    const vsOriginal = done && original ? diffDays(original, it.actual_date) : null; const vsCurrent = done && ref ? diffDays(ref, it.actual_date) : null;
    const outcome = done ? (vsCurrent == null ? 'Delivered' : vsCurrent < 0 ? 'Early' : vsCurrent === 0 ? 'On time' : 'Late') : ref && ref < t ? 'Overdue' : 'Open';
    return { project_id: p.id, project: p.name, client: p.client_name, pm: p.pm_name, kind: it.kind, item: it.name, original, committed: it.committed_date, current: it.agreed_date, actual: it.actual_date, revisions: revisions.get(it.id) || 0,
      vs_original: vsOriginal, vs_current: vsCurrent, outcome, published: !!it.published };
  }).filter((r) => (!q.from || (r.actual || r.current || '') >= q.from) && (!q.to || (r.actual || r.current || '') <= q.to) && (!q.outcome || r.outcome === q.outcome));
}
route('GET', '/api/reports/commitments', async (ctx) => {
  const rows = await commitmentRows(ctx); const count = (o) => rows.filter((r) => r.outcome === o).length; const delivered = rows.filter((r) => r.actual);
  return { rows, summary: { total: rows.length, early: count('Early'), on_time: count('On time'), late: count('Late'), overdue: count('Overdue'), open: count('Open'),
    on_time_rate: delivered.length ? (count('Early') + count('On time')) / delivered.length : null, avg_days_vs_current: delivered.length ? delivered.reduce((s, r) => s + (r.vs_current || 0), 0) / delivered.length : null } };
});
route('GET', '/api/reports/commitments/export', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager', 'internal_viewer', 'team_member'); const rows = await commitmentRows(ctx);
  const columns = [{ key: 'client', label: 'Client', width: 22 }, { key: 'project', label: 'Project', width: 30 }, { key: 'kind', label: 'Type', width: 12 }, { key: 'item', label: 'Milestone / deliverable', width: 38 },
    { key: 'original', label: 'Original commitment', width: 16, type: 'date' }, { key: 'current', label: 'Current agreed', width: 16, type: 'date' }, { key: 'actual', label: 'Actual', width: 14, type: 'date' },
    { key: 'revisions', label: 'Date changes', width: 12, type: 'int' }, { key: 'vs_original', label: 'Days vs original', width: 14, type: 'int' }, { key: 'vs_current', label: 'Days vs agreed', width: 14, type: 'int' }, { key: 'outcome', label: 'Outcome', width: 12 }];
  const buf = await buildReportXlsx({ title: 'Trendlix — Delivery commitments', subtitle: `Generated ${today()} · ${rows.length} item(s) · negative days = early`, columns, rows });
  return { __file: true, buffer: buf, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `Trendlix commitments ${today()}.xlsx` };
});

// ---------- what the client portal shows from this layer (published values only) ----------
export async function portalClientData(p, v) {
  const out = {};
  if (v.milestones || v.requests) {
    const items = (await all('SELECT id, kind, milestone_id, pub, published_at FROM client_items WHERE project_id=? AND published=1 ORDER BY sort_order, id', p.id)).map((i) => ({ id: i.id, kind: i.kind, published_at: i.published_at, ...json(i.pub, {}) }));
    const strip = (i) => ({ id: i.id, kind: i.kind, name: i.name, description: i.description, status: i.status, progress: i.progress, committed_date: i.committed_date, agreed_date: i.agreed_date, actual_date: i.actual_date, department: v.departments ? i.department : undefined });
    if (v.milestones) {
      const ms = items.filter((i) => i.kind === 'milestone'); const dl = items.filter((i) => i.kind === 'deliverable'); const msIds = new Set(ms.map((m) => m.id));
      out.milestones = ms.map((m) => ({ ...strip(m), deliverables: dl.filter((d) => d.milestone_id === m.id).map(strip) }));
      out.deliverables = dl.filter((d) => !msIds.has(d.milestone_id)).map(strip);
    }
    if (v.requests) out.requests = items.filter((i) => i.kind === 'request').map(strip);
  }
  if (v.minutes) {
    const ms = await all('SELECT id, title, meeting_at, location FROM meetings WHERE project_id=? AND client_visible=1 ORDER BY meeting_at DESC', p.id);
    out.minutes = [];
    for (const m of ms) { // the revision that was approved, never a later unapproved rewrite
      const up = await get("SELECT payload FROM client_updates WHERE project_id=? AND kind='minutes' AND state IN('published','archived') AND payload::jsonb->>'meeting_id'=? ORDER BY id DESC LIMIT 1", p.id, String(m.id));
      const rev = up ? await get('SELECT title, meeting_at, content_html FROM meeting_revisions WHERE id=?', json(up.payload, {}).rev_id) : null;
      if (rev) out.minutes.push({ id: m.id, title: rev.title, meeting_at: rev.meeting_at, location: m.location, content_html: rev.content_html });
    }
  }
  return out;
}
