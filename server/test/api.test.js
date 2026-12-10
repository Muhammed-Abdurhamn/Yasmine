import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-test-'));
process.env.PGLITE_DIR = process.env.TEST_DATABASE_URL ? '' : 'memory://'; if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.ADMIN_EMAIL = 'admin@test.local'; process.env.ADMIN_PASSWORD = 'AdminPassword!1'; process.env.SESSION_SECRET = 'test-secret';

const { createServer } = await import('../lib/http.js');
if (process.env.TEST_DATABASE_URL) { const { default: pg } = await import('pg'); const c = new pg.Client(process.env.TEST_DATABASE_URL); await c.connect(); await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public'); await c.end(); }
const { init, closeDb, serializable } = await import('../lib/db.js');
const { authenticate } = await import('../routes/core.js');
await import('../routes/projects.js'); await import('../routes/meetings.js'); await import('../routes/notes.js');
await init();
let server, base;
before(async () => { server = createServer({ authenticate, atomic: serializable }); await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}`; });
after(async () => { server.close(); await closeDb(); });

class Client {
  constructor() { this.cookie = ''; }
  async call(method, url, body, { raw, headers = {} } = {}) {
    const res = await fetch(base + url, { method, headers: { ...(raw ? {} : body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers }, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') || ''; const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  get(u) { return this.call('GET', u); } post(u, b = {}) { return this.call('POST', u, b); } patch(u, b) { return this.call('PATCH', u, b); } put(u, b) { return this.call('PUT', u, b); } del(u) { return this.call('DELETE', u); }
  async login(email, password) { const r = await this.post('/api/auth/login', { email, password }); assert.equal(r.status, 200, 'login ' + email); return this; }
}
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.data).slice(0, 300)); return r.data; };
const ctx = {};
const has = (str, re, msg) => assert.ok(re.test(String(str)), msg || String(re));

test('auth: bad login rejected, unauthenticated API blocked', async () => {
  assert.equal((await new Client().post('/api/auth/login', { email: 'admin@test.local', password: 'nope' })).status, 401);
  assert.equal((await new Client().get('/api/clients')).status, 401);
  ctx.admin = await new Client().login('admin@test.local', 'AdminPassword!1');
});

test('users + roles', async () => {
  const a = ctx.admin;
  ctx.pmId = ok(await a.post('/api/users', { email: 'pm@test.local', name: 'Pat PM', role: 'project_manager', password: 'PmPassword!234' })).id;
  ctx.pm2Id = ok(await a.post('/api/users', { email: 'pm2@test.local', name: 'Sam PM', role: 'project_manager', password: 'PmPassword!234' })).id;
  ctx.viewerId = ok(await a.post('/api/users', { email: 'v@test.local', name: 'Vic Viewer', role: 'internal_viewer', password: 'ViewPassword!234' })).id;
  ctx.pm = await new Client().login('pm@test.local', 'PmPassword!234'); ctx.pm2 = await new Client().login('pm2@test.local', 'PmPassword!234'); ctx.viewer = await new Client().login('v@test.local', 'ViewPassword!234');
  assert.equal((await ctx.pm.get('/api/users')).status, 403, 'PM cannot list users');
  assert.equal((await ctx.pm.post('/api/statuses', { scope: 'task', name: 'X', color: '#112233' })).status, 403, 'PM cannot create statuses');
});

test('Excel import preview + commit from the reference workbook', async () => {
  ctx.clientId = ok(await ctx.admin.post('/api/clients', { name: 'Elite Home', code: 'ELT', industry: 'Real estate' })).id;
  const buf = fs.readFileSync('data/default-template.xlsx');
  const up = ok(await ctx.admin.call('POST', '/api/import/upload?name=elite.xlsx', buf, { raw: true }));
  assert.equal(up.rows.length, 12); assert.equal(up.issues.length, 0); assert.equal(up.map.pStart, 'H'); assert.ok(up.sheets.some((s) => s.hidden), 'hidden sheet reported');
  const r = ok(await ctx.admin.post('/api/import/commit', { file_id: up.file_id, client_id: ctx.clientId, name: 'Elite Home Website', pm_id: ctx.pmId, map: up.map, sheet: up.sheet, headerRow: up.headerRow, firstRow: up.firstRow }));
  assert.equal(r.imported, 12); ctx.pid = r.id;
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`));
  assert.equal(p.phases.length, 3); assert.equal(p.tasks.length, 12); assert.ok(p.dependencies.length >= 9, 'sequential chain became dependencies');
  assert.equal(p.project.planned_start, '2026-09-27'); assert.equal(p.project.planned_end, '2027-01-26');
});

test('progress: planned (time-based) is distinct from actual (recorded)', async () => {
  ok(await ctx.admin.patch(`/api/projects/${ctx.pid}`, { status_date: '2026-10-20' }));
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`));
  const fe = p.tasks.find((t) => t.name === 'Frontend Development');
  assert.ok(fe.planned_progress >= 0 && fe.planned_progress <= 1); assert.ok(p.project.planned_progress > 0);
  assert.notEqual(p.project.planned_progress, p.project.actual_progress, 'planned ≠ actual');
  const done = p.tasks.find((t) => t.name === '2 -3 UI-UX Prototypes'); assert.equal(done.actual_progress, 1);
  ok(await ctx.admin.patch(`/api/projects/${ctx.pid}`, { status_date: '2027-03-01' }));
  const late = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); assert.equal(late.project.health, 'delayed'); assert.ok(late.tasks.some((t) => t.overdue));
  ok(await ctx.admin.patch(`/api/projects/${ctx.pid}`, { status_date: '2026-10-20' }));
});

test('dependencies: cascade pushes successors, cycles rejected, third-party needs a name', async () => {
  let p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); const t = (n) => p.tasks.find((x) => x.name.startsWith(n));
  const first = t('Kick off'); const second = t('Receiving');
  const res = ok(await ctx.admin.patch(`/api/tasks/${first.id}`, { duration: 4 }));
  assert.ok(res.shifted.length > 5, 'downstream tasks shifted');
  p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`));
  assert.ok(p.tasks.find((x) => x.id === second.id).planned_start > second.planned_start);
  assert.equal(ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)).project.planned_end > '2027-01-26', true);
  assert.equal((await ctx.admin.post(`/api/projects/${ctx.pid}/dependencies`, { predecessor_id: p.tasks[11].id, successor_id: p.tasks[0].id })).status, 400, 'cycle');
  const dep = await ctx.admin.post(`/api/projects/${ctx.pid}/dependencies`, { predecessor_id: p.tasks[0].id, successor_id: p.tasks[5].id, responsible_party: 'third_party' });
  assert.equal(dep.status, 400, 'third-party name required');
  ok(await ctx.admin.post(`/api/projects/${ctx.pid}/dependencies`, { predecessor_id: p.tasks[0].id, successor_id: p.tasks[5].id, responsible_party: 'third_party', third_party_name: 'Payment Gateway Co', dependency_type: 'Integration' }));
  ok(await ctx.admin.patch(`/api/tasks/${first.id}`, { duration: 1 }));
});

test('permissions: PM edits only assigned projects; viewer is read-only and scoped', async () => {
  assert.equal((await ctx.pm.get(`/api/projects/${ctx.pid}`)).status, 200);
  assert.equal((await ctx.pm2.get(`/api/projects/${ctx.pid}`)).status, 200, 'PMs can see all projects');
  assert.equal((await ctx.pm2.post(`/api/projects/${ctx.pid}/phases`, { name: 'Hack' })).status, 403, 'unassigned PM cannot edit');
  assert.equal((await ctx.pm.post(`/api/projects/${ctx.pid}/phases`, { name: 'Phase 4', subtitle: 'Support' })).status, 200);
  assert.equal((await ctx.viewer.get(`/api/projects/${ctx.pid}`)).status, 404, 'unassigned viewer cannot see project');
  ok(await ctx.admin.patch(`/api/projects/${ctx.pid}`, { members: [ctx.viewerId] }));
  assert.equal((await ctx.viewer.get(`/api/projects/${ctx.pid}`)).status, 200);
  assert.equal((await ctx.viewer.post(`/api/projects/${ctx.pid}/phases`, { name: 'x' })).status, 403, 'viewer cannot edit');
  assert.equal((await ctx.viewer.post(`/api/projects/${ctx.pid}/share-links`, {})).status, 403, 'viewer cannot manage links');
  assert.equal((await ctx.pm.call('POST', '/api/projects', { client_id: ctx.clientId, name: 'x' }, { headers: { Origin: 'https://evil.example' } })).status, 403, 'cross-origin mutation blocked');
});

test('duplication is independent of the original', async () => {
  const src = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`));
  const nid = ok(await ctx.admin.post(`/api/projects/${ctx.pid}/duplicate`, { name: 'Elite Home Website – v2', kickoff_date: '2026-11-01', as_template: false })).id;
  const copy = ok(await ctx.admin.get(`/api/projects/${nid}`));
  assert.equal(copy.tasks.length, src.tasks.length); assert.equal(copy.dependencies.length, src.dependencies.length);
  assert.ok(copy.tasks.every((t) => t.actual_progress === 0 && !t.actual_start), 'progress reset');
  assert.ok(copy.tasks.every((t) => !src.tasks.some((s) => s.id === t.id)), 'new ids');
  assert.equal(copy.project.planned_start >= '2026-11-01', true);
  ok(await ctx.admin.patch(`/api/tasks/${copy.tasks[0].id}`, { name: 'Changed in copy', duration: 9 }));
  const after = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`));
  assert.equal(after.tasks[0].name, src.tasks[0].name, 'original untouched');
  ok(await ctx.admin.del(`/api/tasks/${copy.tasks[1].id}`)); assert.equal(ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)).tasks.length, src.tasks.length);
  ctx.copyId = nid;
});

test('configurable statuses: rename/recolor, order, delete protection', async () => {
  const st = ok(await ctx.admin.get('/api/statuses?scope=task'));
  const id = ok(await ctx.admin.post('/api/statuses', { scope: 'task', name: 'Waiting on Client', color: '#FF7A00', category: 'on_hold' })).id;
  ok(await ctx.admin.patch(`/api/statuses/${id}`, { name: 'Awaiting Client', color: '#E11D48' }));
  ok(await ctx.admin.post('/api/statuses/reorder', { ids: [id, ...st.map((s) => s.id)] }));
  assert.equal(ok(await ctx.admin.get('/api/statuses?scope=task'))[0].name, 'Awaiting Client');
  assert.equal((await ctx.admin.post('/api/statuses', { scope: 'task', name: 'Bad', color: 'red' })).status, 400);
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); ok(await ctx.admin.patch(`/api/tasks/${p.tasks[3].id}`, { status_id: id }));
  assert.equal((await ctx.admin.del(`/api/statuses/${id}`)).status, 409, 'in-use status protected');
  const ids = ok(await ctx.admin.get('/api/statuses?scope=task')).map((s) => s.id); ok(await ctx.admin.patch(`/api/tasks/${p.tasks[3].id}`, { status_id: ids[ids.length - 1] }));
  ok(await ctx.admin.del(`/api/statuses/${id}`));
});

test('client portal: deny by default, allow-list only, revoke/regenerate/expire', async () => {
  const anon = new Client();
  ok(await ctx.admin.post(`/api/projects/${ctx.pid}/updates`, { body: 'Internal: budget overrun risk', client_visible: false }));
  ok(await ctx.admin.post(`/api/projects/${ctx.pid}/updates`, { body: 'Design approved by client', client_visible: true }));
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); ok(await ctx.admin.patch(`/api/tasks/${p.tasks[2].id}`, { client_visible: false }));
  const link = ok(await ctx.admin.post(`/api/projects/${ctx.pid}/share-links`, { label: 'Elite portal', visibility: {} }));
  assert.ok(link.token.length >= 43, '256-bit token');
  let v = ok(await anon.get(`/api/portal/${link.token}`));
  assert.deepEqual(Object.keys(v.project).sort(), ['client', 'name'], 'nothing but identity when all flags are off'); assert.equal(v.tasks.length, 0); assert.equal(v.updates, undefined); assert.equal(v.phases, undefined);
  ok(await ctx.admin.patch(`/api/share-links/${link.id}`, { visibility: { tasks: true, phases: true, plannedDates: true, status: true, progress: true, updates: true } }));
  v = ok(await anon.get(`/api/portal/${link.token}`));
  const json = JSON.stringify(v);
  assert.equal(v.tasks.length, 11, 'task flagged hidden is excluded'); assert.ok(!json.includes('budget overrun'), 'internal update never leaks');
  assert.ok(!json.includes('Payment Gateway'), 'third-party info hidden'); assert.equal(v.dependencies, undefined); assert.ok(v.tasks.every((t) => t.progress === undefined), 'percentages hidden');
  assert.ok(v.tasks.every((t) => !('owner_name' in t) && !('description' in t) && !('weight' in t)), 'internal fields absent');
  assert.equal(v.updates.length, 1);
  // attempts to reach other data
  assert.equal((await anon.get('/api/projects/1')).status, 401); assert.equal((await anon.get(`/api/portal/${link.token}/../1`)).status, 404);
  assert.equal((await anon.get('/api/portal/not-a-token')).status, 404);
  assert.equal((await anon.post(`/api/portal/${link.token}`, {})).status, 404, 'no write endpoints');
  // regenerate invalidates old token
  const re = ok(await ctx.admin.post(`/api/share-links/${link.id}/regenerate`));
  assert.equal((await anon.get(`/api/portal/${link.token}`)).status, 404); assert.equal((await anon.get(`/api/portal/${re.token}`)).status, 200);
  ok(await ctx.admin.post(`/api/share-links/${link.id}/revoke`)); assert.equal((await anon.get(`/api/portal/${re.token}`)).status, 404);
  const exp = ok(await ctx.admin.post(`/api/projects/${ctx.pid}/share-links`, { expires_at: '2020-01-01', visibility: { tasks: true } })); assert.equal((await anon.get(`/api/portal/${exp.token}`)).status, 404, 'expired');
  const stored = JSON.stringify(ok(await ctx.admin.get(`/api/projects/${ctx.pid}/share-links`))); assert.ok(!stored.includes(re.token) && !stored.includes(link.token), 'raw tokens are never stored/listed');
});

test('Excel export keeps the template: formulas, hidden sheet, chart, CF extension, logo', async () => {
  const r = await ctx.admin.get(`/api/projects/${ctx.pid}/export`); assert.equal(r.status, 200);
  const z = await JSZip.loadAsync(r.data);
  const names = Object.keys(z.files);
  assert.ok(names.some((n) => n.startsWith('xl/media/')), 'logo kept'); assert.ok(names.some((n) => n.includes('charts/chart')), 'chart kept'); assert.ok(names.some((n) => n.includes('drawing')), 'drawings kept');
  const wb = await z.file('xl/workbook.xml').async('string'); has(wb, /state="hidden"/); has(wb, /fullCalcOnLoad="1"/);
  const sheet = await z.file('xl/worksheets/sheet1.xml').async('string');
  has(sheet, /WORKDAY\.INTL\(I\d+,1,(?:"|&quot;)0000110(?:"|&quot;)\)/, 'chained formulas preserved'); has(sheet, /x14:dataBar|<dataBar/, 'data bar preserved'); has(sheet, /SUMPRODUCT\(F7:F18/, 'totals cover the 12 task rows');
  const styles = Buffer.from(await z.file('xl/styles.xml').async('nodebuffer'));
  const orig = await JSZip.loadAsync(fs.readFileSync('data/default-template.xlsx')); assert.ok(styles.equals(Buffer.from(await orig.file('xl/styles.xml').async('nodebuffer'))), 'styles.xml byte-identical');
  const pdf = await ctx.admin.get(`/api/projects/${ctx.pid}/export?format=pdf`); assert.equal(pdf.status, 200); assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
});

test('Excel export grows rows/grid for bigger projects and applies the project calendar', async () => {
  const cal = ok(await ctx.admin.post('/api/calendars', { name: 'Mon–Fri', weekend: [0, 6] }));
  ok(await ctx.admin.patch(`/api/projects/${ctx.copyId}`, { calendar_id: cal.id }));
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.copyId}`));
  for (let i = 0; i < 8; i++) ok(await ctx.admin.post(`/api/projects/${ctx.copyId}/tasks`, { phase_id: p.phases[0].id, name: `Extra ${i}`, duration: 15 }));
  const r = await ctx.admin.get(`/api/projects/${ctx.copyId}/export`); assert.equal(r.status, 200);
  const z = await JSZip.loadAsync(r.data); const sheet = await z.file('xl/worksheets/sheet1.xml').async('string');
  has(sheet, /(?:"|&quot;)0000011(?:"|&quot;)/, 'Mon–Fri mask'); has(sheet, /WEEKDAY\(S\$5,1\)=2/, 'CF uses project calendar'); assert.ok(!/WEEKDAY\(S\$5,1\)&lt;=5/.test(sheet), 'old weekday test removed');
  has(sheet, /<c r="C27"/, 'task rows were added'); has(sheet, /<col min="19" max="\d{3}"/);
  assert.ok((await ctx.admin.get(`/api/projects/${ctx.copyId}/export-check`)).data.extendedWeeks >= 0);
});

test('Meeting minutes: draft → finalize → rewrite / new revision, history retained', async () => {
  const a = ctx.pm;
  const id = ok(await a.post('/api/meetings', { client_id: ctx.clientId, project_id: ctx.pid, title: 'Kick-off', meeting_at: '2026-12-01T10:00', content_html: '<h1>Notes</h1><p onclick="x()">Hello<script>alert(1)</script></p>', data: { attendees: [{ name: 'Ali' }], action_items: [{ text: 'Send brief', responsible: 'Sara', due: '2026-12-05' }] } })).id;
  let m = ok(await a.get(`/api/meetings/${id}`)); assert.equal(m.status, 'draft'); assert.ok(!m.draft.content_html.includes('script') && !m.draft.content_html.includes('onclick'), 'sanitized');
  assert.equal((await ctx.viewer.get(`/api/meetings/${id}`)).status, 404, 'viewers cannot see drafts'); assert.equal((await ctx.pm2.put(`/api/meetings/${id}/draft`, { title: 'x' })).status, 403, 'unassigned PM cannot edit');
  ok(await a.put(`/api/meetings/${id}/draft`, { content_html: '<p>Rev one text</p>' }));
  assert.equal((await a.post(`/api/meetings/${id}/reopen`, { mode: 'rewrite' })).status, 409, 'cannot reopen a draft');
  ok(await a.post(`/api/meetings/${id}/finalize`)); m = ok(await a.get(`/api/meetings/${id}`)); assert.equal(m.status, 'final'); assert.equal(m.official.rev_no, 1);
  assert.equal((await a.put(`/api/meetings/${id}/draft`, { content_html: 'x' })).status, 409, 'finalized minutes cannot be edited directly');
  assert.equal((await a.del(`/api/meetings/${id}`)).status, 409, 'finalized minutes cannot be deleted');
  // rewrite
  ok(await a.post(`/api/meetings/${id}/reopen`, { mode: 'rewrite' })); assert.equal((await a.post(`/api/meetings/${id}/reopen`, { mode: 'revision' })).status, 409, 'one open draft at a time');
  m = ok(await a.get(`/api/meetings/${id}`)); assert.equal(m.official.content_html, '<p>Rev one text</p>', 'official unchanged while rewriting'); assert.equal(m.status, 'revising');
  ok(await a.put(`/api/meetings/${id}/draft`, { content_html: '<p>Rev two corrected</p>' })); ok(await a.post(`/api/meetings/${id}/finalize`));
  m = ok(await a.get(`/api/meetings/${id}`)); assert.equal(m.official.rev_no, 2); assert.deepEqual(m.revisions.map((r) => r.state), ['final', 'superseded']);
  has(ok(await a.get(`/api/meetings/${id}/revisions/1`)).content_html, /Rev one text/, 'previous version retained');
  // new revision
  ok(await a.post(`/api/meetings/${id}/reopen`, { mode: 'revision' })); ok(await a.put(`/api/meetings/${id}/draft`, { content_html: '<p>Rev three</p>' })); ok(await a.post(`/api/meetings/${id}/finalize`));
  m = ok(await a.get(`/api/meetings/${id}`)); assert.deepEqual(m.revisions.map((r) => [r.rev_no, r.state, r.kind]), [[3, 'final', 'revision'], [2, 'final', 'rewrite'], [1, 'superseded', 'initial']]);
  assert.ok(m.revisions.every((r) => r.created_by && r.created_at), 'who/when recorded');
  assert.equal(ok(await ctx.viewer.get(`/api/meetings/${id}`)).official.rev_no, 3, 'assigned viewer reads finalized');
  // search, downloads, attachments
  assert.equal(ok(await a.get('/api/meetings?q=corrected')).length, 1, 'search includes revision text'); assert.equal(ok(await a.get(`/api/meetings?client_id=${ctx.clientId}`)).length, 1);
  const docx = await a.get(`/api/meetings/${id}/download?rev=1`); assert.equal(docx.status, 200); const z = await JSZip.loadAsync(docx.data); const doc = await z.file('word/document.xml').async('string'); has(doc, /Rev one text/); has(doc, /Send brief/);
  assert.equal((await a.get(`/api/meetings/${id}/download?format=pdf`)).data.subarray(0, 4).toString(), '%PDF');
  const f = ok(await a.call('POST', `/api/files?owner_type=meeting&owner_id=${id}&name=agenda.pdf`, Buffer.from('hello'), { raw: true, headers: { 'Content-Type': 'application/pdf' } }));
  ok(await a.patch(`/api/files/${f.id}`, { name: 'Renamed agenda.pdf' })); const dl = await a.get(`/api/files/${f.id}/download`); assert.equal(dl.data.toString(), 'hello'); has(dl.headers.get('content-disposition'), /Renamed/);
  assert.equal((await ctx.pm2.get(`/api/files/${f.id}/download`)).status, 200, 'readable by PMs'); assert.equal((await ctx.pm2.del(`/api/files/${f.id}`)).status, 403);
  ok(await a.del(`/api/files/${f.id}`));
});

test('dashboard + reports respect filters', async () => {
  const d = ok(await ctx.admin.get('/api/dashboard')); assert.ok(d.totals.projects >= 2); assert.ok(Array.isArray(d.attention) && d.byStatus.length >= 5);
  assert.equal(ok(await ctx.admin.get(`/api/dashboard?client_id=99999`)).totals.projects, 0);
  assert.ok(ok(await ctx.admin.get('/api/reports/projects')).every((r) => 'actual_progress' in r));
  assert.equal(ok(await ctx.viewer.get('/api/dashboard')).totals.projects, 1, 'viewer sees only assigned projects');
});

test('Notes & To-Dos are strictly private — no other user, including Super Admin, can reach them', async () => {
  const { pm, pm2, admin, viewer } = ctx;
  const html = '<h2>Prep</h2><p>See <a href="https://example.com">spec</a> <a href="javascript:alert(1)">bad</a></p><ul data-checklist="true"><li data-checked="true">Draft deck</li><li data-checked="false">Send to client</li></ul><script>x</script>';
  const n = ok(await pm.post('/api/notes', { title: 'Client key points', content_html: html, priority: 'high', category: 'Client', project_id: ctx.pid }));
  const g = ok(await pm.post('/api/notes', { title: 'General idea', content_html: '<p>misc</p>', priority: 'low' }));
  const full = ok(await pm.get(`/api/notes/${n.id}`));
  has(full.content_html, /data-checklist="true"/); has(full.content_html, /data-checked="true">Draft deck/); has(full.content_html, /href="https:\/\/example.com"/);
  assert.ok(!/javascript:|<script/i.test(full.content_html), 'unsafe links and scripts removed'); assert.deepEqual(full.checklist, { total: 2, done: 1 });
  // checklist toggle is just a content save
  ok(await pm.patch(`/api/notes/${n.id}`, { content_html: full.content_html.replace('data-checked="false"', 'data-checked="true"') }));
  assert.deepEqual(ok(await pm.get(`/api/notes/${n.id}`)).checklist, { total: 2, done: 2 });
  // filters + sort
  assert.equal(ok(await pm.get('/api/notes?scope=general')).length, 1); assert.equal(ok(await pm.get(`/api/notes?project_id=${ctx.pid}`)).length, 1);
  assert.equal(ok(await pm.get('/api/notes?sort=priority'))[0].priority, 'high'); assert.equal(ok(await pm.get('/api/notes?q=deck')).length, 1);
  ok(await pm.patch(`/api/notes/${g.id}`, { pinned: true })); assert.equal(ok(await pm.get('/api/notes'))[0].id, g.id, 'pinned first');
  const f = ok(await pm.call('POST', `/api/notes/${n.id}/files?name=brief.txt`, Buffer.from('private'), { raw: true }));
  const t = ok(await pm.post('/api/todos', { title: 'Call client', due_date: '2020-01-01', priority: 'high', project_id: ctx.pid }));
  ok(await pm.post('/api/todos', { title: 'Later', due_date: '2099-01-01' }));
  assert.equal(ok(await pm.get('/api/todos?filter=overdue')).length, 1); assert.equal(ok(await pm.get('/api/todos?filter=upcoming')).length, 1);
  ok(await pm.patch(`/api/todos/${t.id}`, { done: true })); const done = ok(await pm.get('/api/todos?filter=completed')); assert.equal(done.length, 1); assert.ok(done[0].completed_at);
  // every other identity gets 404 on every operation, and empty lists
  for (const other of [admin, pm2, viewer]) {
    assert.equal(ok(await other.get('/api/notes')).length, 0); assert.equal(ok(await other.get('/api/todos')).length, 0);
    for (const r of [await other.get(`/api/notes/${n.id}`), await other.patch(`/api/notes/${n.id}`, { title: 'x' }), await other.del(`/api/notes/${n.id}`), await other.get(`/api/notes/${n.id}/files/${f.id}`),
      await other.patch(`/api/todos/${t.id}`, { done: false }), await other.del(`/api/todos/${t.id}`), await other.get(`/api/files/${f.id}/download`)]) assert.equal(r.status, 404);
    assert.ok(!ok(await other.get('/api/search?q=Client key')).results.some((x) => x.type === 'note'), 'search never shows other users\' notes');
  }
  assert.equal(ok(await pm.get(`/api/notes/${n.id}/files/${f.id}`)).toString(), 'private');
  // never leaks through the portal, reports or the dashboard
  const link = ok(await admin.post(`/api/projects/${ctx.pid}/share-links`, { visibility: Object.fromEntries(['overview', 'status', 'progress', 'phases', 'tasks', 'percentages', 'plannedDates', 'milestones', 'dependencies', 'thirdParty', 'updates', 'deliverables', 'approvals'].map((k) => [k, true])) }));
  const portal = JSON.stringify(ok(await new Client().get(`/api/portal/${link.token}`))); assert.ok(!/Client key points|Call client|Draft deck/.test(portal));
  assert.ok(!/Client key points|Call client/.test(JSON.stringify(ok(await admin.get('/api/reports/projects'))) + JSON.stringify(ok(await admin.get('/api/dashboard')))));
  assert.ok(ok(await pm.get('/api/search?q=Client key')).results.some((x) => x.type === 'note'), 'owner finds own note');
  assert.equal((await pm.patch(`/api/notes/${n.id}`, { project_id: 999999 })).status, 404, 'cannot link to an unknown project');
  ok(await pm.del(`/api/notes/${n.id}`)); assert.equal((await pm.get(`/api/notes/${n.id}/files/${f.id}`)).status, 404);
});

test('approvals received externally are recorded by PMs and shown to clients only when allowed', async () => {
  const { admin, pm2, viewer } = ctx; const p = ok(await admin.get(`/api/projects/${ctx.pid}`));
  const a = ok(await admin.post(`/api/projects/${ctx.pid}/approvals`, { title: 'UI prototypes approved', approved_by: 'Mona (Elite Home)', approved_on: '2026-10-15', method: 'email', reference: 'Email 15 Oct', task_id: p.tasks[1].id, note: 'internal remark' }));
  assert.equal((await admin.post(`/api/projects/${ctx.pid}/approvals`, { title: 'x', approved_by: 'y' })).status, 400, 'date required');
  assert.equal((await pm2.post(`/api/projects/${ctx.pid}/approvals`, { title: 'x', approved_by: 'y', approved_on: '2026-10-01' })).status, 403);
  assert.equal(ok(await viewer.get(`/api/projects/${ctx.pid}/approvals`))[0].task_name, p.tasks[1].name);
  const link = ok(await admin.post(`/api/projects/${ctx.pid}/share-links`, { visibility: { overview: true, approvals: true } }));
  assert.equal((ok(await new Client().get(`/api/portal/${link.token}`)).approvals || []).length, 0, 'not client-visible yet');
  ok(await admin.patch(`/api/approvals/${a.id}`, { client_visible: true }));
  const pv = ok(await new Client().get(`/api/portal/${link.token}`)); assert.equal(pv.approvals.length, 1); assert.ok(!('note' in pv.approvals[0]) && !('reference' in pv.approvals[0]), 'internal fields withheld');
  const off = ok(await admin.post(`/api/projects/${ctx.pid}/share-links`, { visibility: { overview: true } })); assert.ok(!('approvals' in ok(await new Client().get(`/api/portal/${off.token}`))), 'deny by default');
});

test('global search respects permissions', async () => {
  assert.ok(ok(await ctx.admin.get('/api/search?q=Elite')).results.some((r) => r.type === 'project'));
  assert.equal(ok(await ctx.admin.get('/api/search?q=E')).results.length, 0, 'short queries ignored');
});

test('portfolio report exports to Excel and PDF', async () => {
  const x = await ctx.admin.get('/api/reports/projects/export'); assert.equal(x.status, 200); const z = await JSZip.loadAsync(x.data);
  const sh = await z.file('xl/worksheets/sheet1.xml').async('string'); has(sh, /Elite Home Website/); has(sh, /autoFilter/);
  assert.equal((await ctx.admin.get('/api/reports/projects/export?format=pdf')).data.subarray(0, 4).toString(), '%PDF');
  assert.equal(ok(await ctx.viewer.get('/api/reports/projects')).length, 1, 'viewer report scoped');
});

test('concurrent edits: parallel task, note and draft writes stay consistent', async () => {
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); const ids = p.tasks.slice(0, 10).map((t) => t.id);
  const rs = await Promise.all(ids.flatMap((id, i) => [ctx.admin.patch(`/api/tasks/${id}?cascade=0`, { actual_progress: (i % 10) / 10 }), ctx.pm.patch(`/api/tasks/${id}?cascade=0`, { description: `edit ${i}` })]));
  assert.ok(rs.every((r) => r.status === 200), 'every concurrent write succeeds');
  const after = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); ids.forEach((id, i) => { const t = after.tasks.find((x) => x.id === id); assert.equal(t.description, `edit ${i}`); });
  const notes = await Promise.all(Array.from({ length: 25 }, (_, i) => ctx.pm2.post('/api/notes', { title: `n${i}` }))); assert.ok(notes.every((r) => r.status === 200));
  assert.equal(ok(await ctx.pm2.get('/api/notes')).length, 25); assert.equal(new Set(notes.map((r) => r.data.id)).size, 25);
  const m = ok(await ctx.admin.post('/api/meetings', { client_id: ctx.clientId, title: 'Race', meeting_at: '2026-12-01T10:00' })).id;
  await Promise.all(Array.from({ length: 12 }, (_, i) => ctx.admin.put(`/api/meetings/${m}/draft`, { content_html: `<p>v${i}</p>` })));
  const mm = ok(await ctx.admin.get(`/api/meetings/${m}`)); assert.equal(mm.revisions.length, 1, 'no duplicate drafts'); has(mm.draft.content_html, /^<p>v\d+<\/p>$/);
  const fin = await Promise.all([ctx.admin.post(`/api/meetings/${m}/finalize`), ctx.admin.post(`/api/meetings/${m}/finalize`)]); assert.deepEqual(fin.map((r) => r.status).sort(), [200, 409], 'double finalize: exactly one wins');
});

test('large project: 300 tasks / 10 phases stay fast, export and portal work', async () => {
  const a = ctx.admin; const pid = ok(await a.post('/api/projects', { client_id: ctx.clientId, name: 'Big build', kickoff_date: '2026-01-04' })).id; let prev = null;
  for (let ph = 0; ph < 10; ph++) { const phid = ok(await a.post(`/api/projects/${pid}/phases`, { name: `Phase ${ph + 1}` })).id;
    for (let i = 0; i < 30; i++) { const t = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: phid, name: `Task ${ph + 1}.${i + 1}`, duration: 1 + (i % 4), kind: i === 29 ? 'milestone' : 'task' })).id;
      if (prev) ok(await a.post(`/api/projects/${pid}/dependencies`, { predecessor_id: prev, successor_id: t })); prev = t; } }
  let t0 = performance.now(); const p = ok(await a.get(`/api/projects/${pid}`)); const ms = performance.now() - t0;
  assert.equal(p.tasks.length, 300); assert.ok(ms < 1500, `project load took ${ms.toFixed(0)} ms`);
  t0 = performance.now(); const r = ok(await a.patch(`/api/tasks/${p.tasks[0].id}`, { duration: 9 })); assert.ok(r.shifted.length > 50, 'cascade reaches far successors'); assert.ok(performance.now() - t0 < 3000);
  t0 = performance.now(); const x = await a.get(`/api/projects/${pid}/export`); assert.equal(x.status, 200); assert.ok(performance.now() - t0 < 8000, 'export under 8 s');
  const sh = await (await JSZip.loadAsync(x.data)).file('xl/worksheets/sheet1.xml').async('string'); has(sh, /Task 10\.29/, 'last task written');
  const link = ok(await a.post(`/api/projects/${pid}/share-links`, { visibility: { tasks: true, milestones: true, plannedDates: true, phases: true } }));
  assert.equal(ok(await new Client().get(`/api/portal/${link.token}`)).tasks.length, 300);
  t0 = performance.now(); ok(await a.get('/api/dashboard')); assert.ok(performance.now() - t0 < 2000, 'dashboard stays fast');
});

test('custom Word MoM template: user placeholders filled, branding kept', async () => {
  const builtin = (await ctx.admin.get('/api/mom-templates/builtin/download')).data; const z = await JSZip.loadAsync(builtin);
  let doc = await z.file('word/document.xml').async('string');
  doc = doc.replace(/<w:body>/, '<w:body><w:p><w:r><w:t>ACME BRANDED HEADER — {{client}} / {{project}} — {{revision}}</w:t></w:r></w:p>');
  z.file('word/document.xml', doc); const custom = await z.generateAsync({ type: 'nodebuffer' });
  const t = ok(await ctx.admin.call('POST', '/api/mom-templates?name=Trendlix%20branded', custom, { raw: true })).id;
  const m = ok(await ctx.admin.get('/api/meetings?q=Kick')).find(Boolean) || ok(await ctx.admin.get('/api/meetings'))[0];
  const out = await JSZip.loadAsync((await ctx.admin.get(`/api/meetings/${m.id}/download?rev=1`)).data); const xml = await out.file('word/document.xml').async('string');
  has(xml, /ACME BRANDED HEADER — Elite Home/); assert.ok(!/\{\{\w+\}\}/.test(xml), 'no unreplaced placeholders');
  ok(await ctx.admin.post('/api/mom-templates/0/activate')); ok(await ctx.admin.del(`/api/mom-templates/${t}`));
});

test('built-in house template: Trendlix MoM format, meeting number, long date, empty sections dropped', async () => {
  const a = ctx.admin; const c = ok(await a.post('/api/clients', { name: 'Arab Mortgage Finance', code: 'AMF' })).id;
  const first = ok(await a.post('/api/meetings', { client_id: c, title: 'Intro', meeting_at: '2024-11-20T11:00' })).id;
  const second = ok(await a.post('/api/meetings', { client_id: c, title: 'Content workshop', meeting_at: '2024-11-24T11:00' })).id;
  ok(await a.put(`/api/meetings/${first}/draft`, { content_html: '<ol><li>Point one<ul><li>sub</li></ul></li></ol>', data: { attendees: [{ name: 'Eng. Ahmed Sukar' }] } }));
  const xml = async (id) => (await (await JSZip.loadAsync((await a.get(`/api/meetings/${id}/download`)).data)).file('word/document.xml').async('string'));
  const d1 = await xml(first); const txt = d1.replace(/<[^>]+>/g, '');
  has(txt, /AMF Minutes of Meeting “1”/); has(txt, /November, 20, 2024/); has(txt, /Attendees:/); has(txt, /Eng\. Ahmed Sukar/); has(txt, /Key points Discussed:/); has(txt, /1\.Point one/); has(txt, /Draft – Rev 1/);
  assert.ok(!/Decisions:|Action Items:|Agenda:|\{\{/.test(txt), 'empty optional sections and markers removed'); has(d1, /w:pgBorders/); has(d1, /rIdLogo/);
  has((await xml(second)).replace(/<[^>]+>/g, ''), /AMF Minutes of Meeting “2”/, 'numbered per client in date order');
});
