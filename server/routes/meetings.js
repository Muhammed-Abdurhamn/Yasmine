import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { route, bad, forbidden, notFound, HttpError } from '../lib/http.js';
import { all, get, run, tx, json, saveBlob, readBlob, removeBlob, filterAsync, mapAsync } from '../lib/db.js';
import { loadProject, canView as canViewAny, canEdit, requireRole, isMember, isRestricted, isAssignedOnly } from '../lib/service.js';
// Meetings belong to the whole project: people with "assigned tasks only" access do not see them.
const canView = async (u, p) => (await canViewAny(u, p)) && !(await isAssignedOnly(u, p));
import { requestShare } from '../lib/publish.js';
import { sanitizeHtml, htmlToText, fillTemplate, buildDefaultTemplate, convertToPdf } from '../lib/mom.js';
import { parseISO } from '../lib/schedule.js';

const str = (v, max = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, max));
const req = (v, l) => { if (v == null || String(v).trim() === '') throw bad(`${l} is required`); return String(v).trim(); };
const safeName = (n) => String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 180) || 'file';

// ---- permissions: PM/Admin edit minutes for projects they manage (or client-level meetings); viewers read finalized minutes of permitted projects ----
async function meetingAccess(ctx, id, { edit = false } = {}) {
  const m = (await get('SELECT * FROM meetings WHERE id=?', Number(id))); if (!m) throw notFound('Meeting not found');
  const u = ctx.user; const p = m.project_id ? (await get('SELECT * FROM projects WHERE id=?', m.project_id)) : null;
  if (isRestricted(u)) { if (edit || !p || !(await canView(u, p))) throw notFound('Meeting not found'); return { m, p, readFinalOnly: true }; }
  if (edit && u.role !== 'super_admin' && !(p ? (await canEdit(u, p)) : true)) throw forbidden('You can only edit minutes for projects assigned to you');
  return { m, p };
}
const revMeta = (r) => ({ id: r.id, rev_no: r.rev_no, state: r.state, kind: r.kind, based_on: r.based_on, title: r.title, created_at: r.created_at, finalized_at: r.finalized_at, created_by: r.created_by, finalized_by: r.finalized_by });
const userName = async (id) => (await get('SELECT name FROM users WHERE id=?', id))?.name || null;
const cleanData = (d = {}) => ({
  attendees: (d.attendees || []).map((a) => ({ name: str(a.name, 120), email: str(a.email, 200) })).filter((a) => a.name),
  agenda: str(d.agenda, 8000) || '', decisions: str(d.decisions, 8000) || '', notes: str(d.notes, 8000) || '',
  action_items: (d.action_items || []).map((a) => ({ text: str(a.text, 1000), responsible: str(a.responsible, 120), due: parseISO(a.due) || null, done: !!a.done })).filter((a) => a.text),
});
const revFull = async (r) => ({ ...revMeta(r), meeting_at: r.meeting_at, data: json(r.data, {}), content_html: r.content_html, created_by_name: (await userName(r.created_by)), finalized_by_name: (await userName(r.finalized_by)) });
const searchText = (title, data, html) => [title, htmlToText(html), data.agenda, data.decisions, data.notes, ...data.attendees.map((a) => a.name), ...data.action_items.map((a) => `${a.text} ${a.responsible || ''}`)].join('\n');

// ---- list / search ----
route('GET', '/api/meetings', async (ctx) => {
  const q = ctx.query; const like = `%${q.q || ''}%`;
  const where = ["(? = '%%' OR m.title ILIKE ? OR c.name ILIKE ? OR COALESCE(p.name,'') ILIKE ? OR EXISTS(SELECT 1 FROM meeting_revisions r WHERE r.meeting_id=m.id AND r.content_text ILIKE ?))"]; const params = [like, like, like, like, like];
  if (q.client_id) { where.push('m.client_id=?'); params.push(Number(q.client_id)); }
  if (q.project_id) { where.push('m.project_id=?'); params.push(Number(q.project_id)); }
  if (q.from) { where.push('m.meeting_at>=?'); params.push(String(q.from)); }
  if (q.to) { where.push('m.meeting_at<=?'); params.push(String(q.to) + 'T23:59'); }
  let rows = (await all(`SELECT m.*, c.name AS client_name, p.name AS project_name,
      (SELECT rev_no FROM meeting_revisions WHERE id=m.official_rev_id) AS official_rev, (SELECT MAX(rev_no) FROM meeting_revisions WHERE meeting_id=m.id) AS latest_rev,
      (SELECT COUNT(*) FROM meeting_revisions WHERE meeting_id=m.id AND state='draft') AS has_draft, (SELECT COUNT(*) FROM files WHERE owner_type='meeting' AND owner_id=m.id) AS attachment_count
    FROM meetings m JOIN clients c ON c.id=m.client_id LEFT JOIN projects p ON p.id=m.project_id
    WHERE ${where.join(' AND ')} ORDER BY m.meeting_at ${q.order === 'asc' ? 'ASC' : 'DESC'}`, ...params));
  if (isRestricted(ctx.user)) rows = await filterAsync(rows, async (m) => m.project_id && m.official_rev_id && (await canView(ctx.user, (await get('SELECT * FROM projects WHERE id=?', m.project_id)))));
  if (q.status === 'draft') rows = rows.filter((m) => m.has_draft); if (q.status === 'final') rows = rows.filter((m) => m.official_rev_id);
  return rows.map((m) => ({ ...m, has_draft: !!m.has_draft, status: m.has_draft ? (m.official_rev_id ? 'revising' : 'draft') : 'final' }));
});

// ---- create ----
route('POST', '/api/meetings', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const b = ctx.body;
  const client = (await get('SELECT * FROM clients WHERE id=?', Number(b.client_id))); if (!client) throw bad('Client is required');
  let pid = null; if (b.project_id) { const p = (await loadProject(ctx, b.project_id, { edit: true })); if (p.client_id !== client.id) throw bad('Project does not belong to that client'); pid = p.id; }
  const title = req(b.title, 'Title'); const at = req(b.meeting_at, 'Meeting date and time'); if (isNaN(new Date(at))) throw bad('Invalid meeting date');
  const data = cleanData(b.data); const html = sanitizeHtml(b.content_html || '');
  return (await tx(async () => {
    const id = (await run('INSERT INTO meetings(client_id,project_id,title,meeting_at,location,created_by) VALUES(?,?,?,?,?,?)', client.id, pid, title, at, str(b.location, 200), ctx.user.id)).id;
    (await run("INSERT INTO meeting_revisions(meeting_id,rev_no,state,kind,title,meeting_at,data,content_html,content_text,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)", id, 1, 'draft', 'initial', title, at, JSON.stringify(data), html, searchText(title, data, html), ctx.user.id));
    return { id };
  }));
});

// ---- read ----
route('GET', '/api/meetings/:id', async (ctx) => {
  const { m, p, readFinalOnly } = (await meetingAccess(ctx, ctx.params.id));
  if (readFinalOnly && !m.official_rev_id) throw notFound('Meeting not found');
  const can_edit = ctx.user.role === 'super_admin' || (ctx.user.role === 'project_manager' && (!p || (await canEdit(ctx.user, p))));
  let revs = (await all('SELECT * FROM meeting_revisions WHERE meeting_id=? ORDER BY rev_no DESC', m.id)); if (readFinalOnly) revs = revs.filter((r) => r.state !== 'draft');
  const draft = revs.find((r) => r.state === 'draft'); const official = revs.find((r) => r.id === m.official_rev_id);
  const client = (await get('SELECT id,name FROM clients WHERE id=?', m.client_id)); const project = m.project_id ? (await get('SELECT id,name FROM projects WHERE id=?', m.project_id)) : null;
  return { ...m, client, project, revisions: revs.map(revMeta), draft: draft ? (await revFull(draft)) : null, official: official ? (await revFull(official)) : null,
    status: draft ? (official ? 'revising' : 'draft') : 'final', can_edit, files: (await all("SELECT id,name,size,mime,created_at FROM files WHERE owner_type='meeting' AND owner_id=? ORDER BY id", m.id)) };
});
route('GET', '/api/meetings/:id/revisions/:rev', async (ctx) => {
  const { m, readFinalOnly } = (await meetingAccess(ctx, ctx.params.id)); const r = (await get('SELECT * FROM meeting_revisions WHERE meeting_id=? AND rev_no=?', m.id, Number(ctx.params.rev))); if (!r || (readFinalOnly && r.state === 'draft')) throw notFound(); return (await revFull(r));
});

// ---- edit draft (autosave-friendly) ----
route('PUT', '/api/meetings/:id/draft', async (ctx) => {
  const { m } = (await meetingAccess(ctx, ctx.params.id, { edit: true })); const r = (await get("SELECT * FROM meeting_revisions WHERE meeting_id=? AND state='draft'", m.id));
  if (!r) throw new HttpError(409, 'There is no open draft. Reopen the finalized minutes first.');
  const b = ctx.body; const title = req(b.title ?? r.title, 'Title'); const at = b.meeting_at ?? r.meeting_at; if (isNaN(new Date(at))) throw bad('Invalid meeting date');
  const data = cleanData(b.data ?? json(r.data, {})); const html = sanitizeHtml(b.content_html ?? r.content_html);
  (await tx(async () => {
    const u = await run("UPDATE meeting_revisions SET title=?, meeting_at=?, data=?, content_html=?, content_text=? WHERE id=? AND state='draft'", title, at, JSON.stringify(data), html, searchText(title, data, html), r.id);
    if (!u.changes) throw new HttpError(409, 'This draft was finalized in the meantime. Reload the page.');
    let pid = m.project_id; if (b.project_id !== undefined) { if (b.project_id) { const p = (await loadProject(ctx, b.project_id, { edit: true })); if (p.client_id !== m.client_id) throw bad('Project does not belong to this client'); pid = p.id; } else pid = null; }
    if (!m.official_rev_id) (await run('UPDATE meetings SET title=?, meeting_at=?, project_id=?, location=? WHERE id=?', title, at, pid, str(b.location ?? m.location, 200), m.id));
    else (await run('UPDATE meetings SET project_id=?, location=? WHERE id=?', pid, str(b.location ?? m.location, 200), m.id));
  }));
  return { ok: true, saved_at: new Date().toISOString() };
});

// ---- finalize / reopen ----
route('POST', '/api/meetings/:id/finalize', async (ctx) => {
  const { m } = (await meetingAccess(ctx, ctx.params.id, { edit: true })); const r = (await get("SELECT * FROM meeting_revisions WHERE meeting_id=? AND state='draft'", m.id)); if (!r) throw new HttpError(409, 'Nothing to finalize');
  const d = json(r.data, {}); if (!htmlToText(r.content_html) && !d.agenda && !d.decisions && !(d.action_items || []).length) throw bad('Add some minutes before finalizing');
  return (await tx(async () => {
    await get('SELECT id FROM meetings WHERE id=? FOR UPDATE', m.id); // serialize state changes of one meeting
    const now = new Date().toISOString();
    const u = await run("UPDATE meeting_revisions SET state='final', finalized_at=?, finalized_by=? WHERE id=? AND state='draft'", now, ctx.user.id, r.id);
    if (!u.changes) throw new HttpError(409, 'Nothing to finalize');
    if (r.kind === 'rewrite' && m.official_rev_id) (await run("UPDATE meeting_revisions SET state='superseded' WHERE id=?", m.official_rev_id)); // retained, never deleted
    (await run('UPDATE meetings SET official_rev_id=?, title=?, meeting_at=? WHERE id=?', r.id, r.title, r.meeting_at, m.id));
    return { ok: true, rev_no: r.rev_no };
  }));
});
route('POST', '/api/meetings/:id/reopen', async (ctx) => {
  const { m } = (await meetingAccess(ctx, ctx.params.id, { edit: true })); const mode = ctx.body.mode;
  if (!['rewrite', 'revision'].includes(mode)) throw bad('mode must be "rewrite" or "revision"');
  return tx(async () => {
  await get('SELECT id FROM meetings WHERE id=? FOR UPDATE', m.id); // one reopen at a time → never two open drafts
  if ((await get("SELECT 1 FROM meeting_revisions WHERE meeting_id=? AND state='draft'", m.id))) throw new HttpError(409, 'A draft is already open for this meeting');
  const off = (await get('SELECT * FROM meeting_revisions WHERE id=(SELECT official_rev_id FROM meetings WHERE id=?)', m.id)); if (!off) throw bad('Only finalized minutes can be reopened');
  const next = (await get('SELECT MAX(rev_no) n FROM meeting_revisions WHERE meeting_id=?', m.id)).n + 1;
  // Both modes leave the finalized text untouched until the new draft is finalized; they differ in what happens to the old version afterwards:
  //   rewrite  → new text replaces it as the official record; the old one is kept as "superseded" history
  //   revision → both stay finalized records; the new one becomes the current version
  const id = (await run('INSERT INTO meeting_revisions(meeting_id,rev_no,state,kind,based_on,title,meeting_at,data,content_html,content_text,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    m.id, next, 'draft', mode, off.id, off.title, off.meeting_at, off.data, off.content_html, off.content_text, ctx.user.id)).id;
  return { id, rev_no: next };
  });
});
route('POST', '/api/meetings/:id/discard-draft', async (ctx) => {
  const { m } = (await meetingAccess(ctx, ctx.params.id, { edit: true })); const r = (await get("SELECT * FROM meeting_revisions WHERE meeting_id=? AND state='draft'", m.id)); if (!r) throw notFound('No draft');
  if (!m.official_rev_id) throw bad('A first draft cannot be discarded; delete the meeting instead'); (await run('DELETE FROM meeting_revisions WHERE id=?', r.id)); return { ok: true };
});
route('DELETE', '/api/meetings/:id', async (ctx) => {
  const { m } = (await meetingAccess(ctx, ctx.params.id, { edit: true }));
  if ((await get("SELECT 1 FROM meeting_revisions WHERE meeting_id=? AND state IN('final','superseded')", m.id))) throw new HttpError(409, 'Finalized minutes are an official record and cannot be deleted');
  for (const f of await all("SELECT path FROM files WHERE owner_type='meeting' AND owner_id=?", m.id)) await removeBlob(f.path); (await run("DELETE FROM files WHERE owner_type='meeting' AND owner_id=?", m.id)); (await run('DELETE FROM meetings WHERE id=?', m.id)); return { ok: true };
});

// ---- download (Word / PDF) of any revision ----
async function activeTemplate() {
  const t = (await get('SELECT * FROM mom_templates WHERE is_active=1')); if (t) return { buf: (await readBlob(t.path)), name: t.name };
  return { buf: await buildDefaultTemplate(), name: 'Trendlix house template' };
}
route('GET', '/api/meetings/:id/download', async (ctx) => {
  const { m, readFinalOnly } = (await meetingAccess(ctx, ctx.params.id));
  const r = ctx.query.rev ? (await get('SELECT * FROM meeting_revisions WHERE meeting_id=? AND rev_no=?', m.id, Number(ctx.query.rev))) : ((await get('SELECT * FROM meeting_revisions WHERE id=?', m.official_rev_id)) || (await get('SELECT * FROM meeting_revisions WHERE meeting_id=? ORDER BY rev_no DESC', m.id)));
  if (!r || (readFinalOnly && r.state === 'draft')) throw notFound('Revision not found');
  const d = json(r.data, {}); const client = (await get('SELECT name, code FROM clients WHERE id=?', m.client_id)); const project = m.project_id ? (await get('SELECT name FROM projects WHERE id=?', m.project_id)) : null;
  const dateS = String(r.meeting_at).slice(0, 10); const timeS = String(r.meeting_at).includes('T') ? String(r.meeting_at).slice(11, 16) : '';
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dateLong = /^\d{4}-\d{2}-\d{2}/.test(dateS) ? `${MONTHS[Number(dateS.slice(5, 7)) - 1]}, ${Number(dateS.slice(8, 10))}, ${dateS.slice(0, 4)}` : dateS; // house style: "November, 20, 2024"
  // Numbered per project when the meeting belongs to one (otherwise per client); the title shows the project name, not a code.
  const meetingNo = m.project_id ? (await get('SELECT COUNT(*) n FROM meetings WHERE project_id=? AND (meeting_at < ? OR (meeting_at = ? AND id <= ?))', m.project_id, m.meeting_at, m.meeting_at, m.id)).n
    : (await get('SELECT COUNT(*) n FROM meetings WHERE client_id=? AND project_id IS NULL AND (meeting_at < ? OR (meeting_at = ? AND id <= ?))', m.client_id, m.meeting_at, m.meeting_at, m.id)).n;
  const clientShort = client.code || client.name; const titleName = project?.name || client.name; const generic = /minutes of meeting/i.test(r.title) || r.title.trim() === titleName;
  const statusNote = r.state === 'draft' ? `Draft – Rev ${r.rev_no}` : r.state === 'superseded' ? `Superseded – Rev ${r.rev_no}` : r.rev_no > 1 ? `Revision ${r.rev_no}` : '';
  const tpl = await activeTemplate();
  const docx = await fillTemplate(tpl.buf, { fields: { title: r.title, subtitle: generic ? '' : r.title, client: client.name, client_short: clientShort, client_code: client.code || '', title_name: titleName, meeting_no: String(meetingNo), project: project?.name || '', date: dateS, date_long: dateLong, time: timeS,
      location: m.location || '', meta_line: [project?.name, timeS, m.location].filter(Boolean).join(' · '), attendees: (d.attendees || []).map((a) => a.name).join(', '),
      revision: `Rev ${r.rev_no}`, status: r.state === 'draft' ? 'Draft' : r.state === 'superseded' ? 'Superseded' : 'Final', status_note: statusNote, prepared_by: (await userName(r.finalized_by || r.created_by)) || '', generated: new Date().toISOString().slice(0, 10) },
    blocks: { minutes: r.content_html, action_items: d.action_items, agenda: d.agenda, decisions: d.decisions, notes: d.notes, attendees: (d.attendees || []).map((a) => a.name) } });
  const base = safeName(`${titleName} - Minutes of Meeting ${meetingNo}${r.rev_no > 1 ? ` - Rev ${r.rev_no}` : ''}${r.state === 'draft' ? ' (draft)' : ''}`);
  if (ctx.query.format === 'pdf') return { __file: true, buffer: await convertToPdf(docx, 'docx'), type: 'application/pdf', name: `${base}.pdf` };
  return { __file: true, buffer: docx, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: `${base}.docx` };
});

// ---- MoM Word templates (replaceable) ----
route('GET', '/api/mom-templates', async () => (await all('SELECT id,name,is_active,created_at FROM mom_templates ORDER BY id DESC')).map((t) => ({ ...t, is_active: !!t.is_active })));
route('POST', '/api/mom-templates', async (ctx) => {
  requireRole(ctx, 'super_admin'); if (!(ctx.raw[0] === 0x50 && ctx.raw[1] === 0x4b)) throw bad('Upload a .docx file');
  const f = await saveBlob(ctx.raw);
  return { id: (await tx(async () => { (await run('UPDATE mom_templates SET is_active=0')); return (await run('INSERT INTO mom_templates(name,path,is_active) VALUES(?,?,1)', str(ctx.query.name, 120) || 'MoM template', f)).id; })) };
}, { raw: true });
route('POST', '/api/mom-templates/:id/activate', async (ctx) => { requireRole(ctx, 'super_admin'); const id = Number(ctx.params.id); if (id === 0) { (await run('UPDATE mom_templates SET is_active=0')); return { ok: true }; }
  if (!(await get('SELECT 1 FROM mom_templates WHERE id=?', id))) throw notFound(); (await tx(async () => { (await run('UPDATE mom_templates SET is_active=0')); (await run('UPDATE mom_templates SET is_active=1 WHERE id=?', id)); })); return { ok: true }; });
route('GET', '/api/mom-templates/:id/download', async (ctx) => { requireRole(ctx, 'super_admin'); if (ctx.params.id === 'builtin') return { __file: true, buffer: await buildDefaultTemplate(), type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: 'Trendlix MoM template.docx' }; const t = (await get('SELECT * FROM mom_templates WHERE id=?', Number(ctx.params.id))); if (!t) throw notFound();
  return { __file: true, buffer: (await readBlob(t.path)), type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: `${safeName(t.name)}.docx` }; });
route('DELETE', '/api/mom-templates/:id', async (ctx) => { requireRole(ctx, 'super_admin'); const t = (await get('SELECT * FROM mom_templates WHERE id=?', Number(ctx.params.id))); if (!t) throw notFound(); await removeBlob(t.path); (await run('DELETE FROM mom_templates WHERE id=?', t.id)); return { ok: true }; });

// ---- files: meeting attachments + project deliverables (raw body upload, 25 MB) ----
async function ownerAccess(ctx, type, id, edit) {
  if (type === 'meeting') { const a = (await meetingAccess(ctx, id, { edit })); return { proj: a.p }; }
  if (type === 'project') { const p = (await loadProject(ctx, id, { edit })); return { proj: p }; }
  throw bad('Unknown owner type');
}
route('POST', '/api/files', async (ctx) => {
  requireRole(ctx, 'super_admin', 'project_manager'); const { owner_type: type, owner_id: id } = ctx.query; (await ownerAccess(ctx, type, id, true));
  if (!ctx.raw.length) throw bad('Empty file'); if (ctx.raw.length > 25e6) throw new HttpError(413, 'Files are limited to 25 MB');
  const name = safeName(ctx.query.name); const f = await saveBlob(ctx.raw);
  return { id: (await run('INSERT INTO files(owner_type,owner_id,name,path,size,mime,client_visible,created_by) VALUES(?,?,?,?,?,?,?,?)', type, Number(id), name, f, ctx.raw.length, ctx.req.headers['content-type'] || 'application/octet-stream', 0, ctx.user.id)).id, name };
}, { raw: true, limit: 26e6 });
const fileOf = async (ctx, edit) => { const f = (await get('SELECT * FROM files WHERE id=?', Number(ctx.params.id))); if (!f || !['meeting', 'project'].includes(f.owner_type)) throw notFound('File not found'); (await ownerAccess(ctx, f.owner_type, f.owner_id, edit)); return f; };
route('GET', '/api/files/:id/download', async (ctx) => { const f = (await fileOf(ctx, false)); return { __file: true, buffer: (await readBlob(f.path)), type: f.mime || 'application/octet-stream', name: f.name }; });
route('PATCH', '/api/files/:id', async (ctx) => { // showing a project file to the client needs approval; hiding it is immediate
  const f = (await fileOf(ctx, true)); const share = ctx.body.client_visible === true && !f.client_visible && f.owner_type === 'project';
  (await run('UPDATE files SET name=?, client_visible=? WHERE id=?', ctx.body.name ? safeName(ctx.body.name) : f.name, ctx.body.client_visible === false ? 0 : f.client_visible, f.id));
  return { ok: true, pending_client_update: share ? (await requestShare(ctx.user, (await get('SELECT * FROM projects WHERE id=?', f.owner_id)), 'file', { file_id: f.id })) : null }; });
route('POST', '/api/meetings/:id/share-with-client', async (ctx) => { // minutes never show to the client unless the PM picks them and they are approved
  const { m, p } = (await meetingAccess(ctx, ctx.params.id, { edit: true })); if (!p) throw bad('Link the meeting to a project first');
  return { pending_client_update: (await requestShare(ctx.user, p, 'minutes', { meeting_id: m.id })) };
});
route('POST', '/api/meetings/:id/hide-from-client', async (ctx) => { const { m } = (await meetingAccess(ctx, ctx.params.id, { edit: true })); (await run('UPDATE meetings SET client_visible=0 WHERE id=?', m.id)); return { ok: true }; });
route('DELETE', '/api/files/:id', async (ctx) => { const f = (await fileOf(ctx, true)); await removeBlob(f.path); (await run('DELETE FROM files WHERE id=?', f.id)); return { ok: true }; });
route('GET', '/api/projects/:id/files', async (ctx) => { const p = (await loadProject(ctx, ctx.params.id)); return (await all("SELECT id,name,size,mime,client_visible,created_at FROM files WHERE owner_type='project' AND owner_id=? ORDER BY id DESC", p.id)).map((f) => ({ ...f, client_visible: !!f.client_visible })); });
