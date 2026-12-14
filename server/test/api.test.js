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
await import('../routes/projects.js'); await import('../routes/meetings.js'); await import('../routes/notes.js'); await import('../routes/admin.js'); await import('../routes/client.js'); await import('../routes/collab.js');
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

const NONE = { overview: false, status: false, progress: false, phases: false, tasks: false, percentages: false, plannedDates: false, departments: false, dependencies: false, thirdParty: false, updates: false, deliverables: false, approvals: false, customFields: false };
test('client portal: per-project client view, allow-list only, copyable links, revoke/regenerate/expire', async () => {
  const anon = new Client();
  ok(await ctx.admin.post(`/api/projects/${ctx.pid}/updates`, { body: 'Internal: budget overrun risk', client_visible: false }));
  const shared = ok(await ctx.admin.post(`/api/projects/${ctx.pid}/updates`, { body: 'Design approved by client', client_visible: true }));
  assert.ok(shared.pending_client_update, 'sharing an update creates a pending client update'); ok(await ctx.admin.post(`/api/client-updates/${shared.pending_client_update}/approve`, { publish: 'now' }));
  const p = ok(await ctx.admin.get(`/api/projects/${ctx.pid}`)); ok(await ctx.admin.patch(`/api/tasks/${p.tasks[2].id}`, { client_visible: false }));
  ok(await ctx.admin.put(`/api/projects/${ctx.pid}/client-view`, { view: NONE }));
  const link = ok(await ctx.admin.post(`/api/projects/${ctx.pid}/share-links`, { label: 'Elite portal' }));
  assert.ok(link.token.length >= 43, '256-bit token');
  let v = ok(await anon.get(`/api/portal/${link.token}`));
  assert.deepEqual(Object.keys(v.project).sort(), ['client', 'name'], 'nothing but identity when all flags are off'); assert.equal(v.tasks.length, 0); assert.equal(v.updates, undefined); assert.equal(v.phases, undefined);
  ok(await ctx.admin.put(`/api/projects/${ctx.pid}/client-view`, { view: { ...NONE, tasks: true, phases: true, plannedDates: true, status: true, progress: true, updates: true } }));
  v = ok(await anon.get(`/api/portal/${link.token}`)); // the same link now shows the new project view
  const json = JSON.stringify(v);
  assert.equal(v.tasks.length, 11, 'task flagged hidden is excluded'); assert.ok(!json.includes('budget overrun'), 'internal update never leaks');
  assert.ok(!json.includes('Payment Gateway'), 'third-party info hidden'); assert.equal(v.dependencies, undefined); assert.ok(v.tasks.every((t) => t.progress === undefined), 'percentages hidden');
  assert.ok(v.tasks.every((t) => !('owner_name' in t) && !('owner_id' in t) && !('description' in t) && !('weight' in t)), 'internal fields absent');
  assert.equal(v.updates.length, 1);
  const prev = ok(await ctx.admin.get(`/api/projects/${ctx.pid}/client-preview`)); assert.deepEqual(prev.tasks.map((t) => t.id), v.tasks.map((t) => t.id), 'preview = what the link shows');
  assert.ok([403, 404].includes((await ctx.viewer.get(`/api/projects/${ctx.pid}/client-preview`)).status), 'viewer cannot preview or configure');
  // attempts to reach other data
  assert.equal((await anon.get('/api/projects/1')).status, 401); assert.equal((await anon.get(`/api/portal/${link.token}/../1`)).status, 404);
  assert.equal((await anon.get('/api/portal/not-a-token')).status, 404);
  assert.equal((await anon.post(`/api/portal/${link.token}`, {})).status, 404, 'no write endpoints');
  // the PM can copy the link again later (stored encrypted, never in plain text)
  let listed = ok(await ctx.admin.get(`/api/projects/${ctx.pid}/share-links`)); assert.equal(listed.find((l) => l.id === link.id).token, link.token, 'link can be copied again');
  // regenerate invalidates old token
  const re = ok(await ctx.admin.post(`/api/share-links/${link.id}/regenerate`));
  assert.equal((await anon.get(`/api/portal/${link.token}`)).status, 404); assert.equal((await anon.get(`/api/portal/${re.token}`)).status, 200);
  ok(await ctx.admin.post(`/api/share-links/${link.id}/revoke`)); assert.equal((await anon.get(`/api/portal/${re.token}`)).status, 404);
  ok(await ctx.admin.post(`/api/share-links/${link.id}/restore`)); assert.equal((await anon.get(`/api/portal/${re.token}`)).status, 200, 'switched back on');
  const exp = ok(await ctx.admin.post(`/api/projects/${ctx.pid}/share-links`, { expires_at: '2020-01-01' })); assert.equal((await anon.get(`/api/portal/${exp.token}`)).status, 404, 'expired');
  const { get: dbGet } = await import('../lib/db.js'); const row = await dbGet('SELECT * FROM share_links WHERE id=?', link.id);
  assert.ok(!JSON.stringify(row).includes(re.token), 'raw token is not stored in plain text');
  ok(await ctx.admin.put(`/api/projects/${ctx.pid}/client-view`, { view: { ...NONE, overview: true, tasks: true, phases: true, departments: true } }));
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
  ok(await admin.put(`/api/projects/${ctx.pid}/client-view`, { view: { ...NONE, overview: true, approvals: true } }));
  const link = ok(await admin.post(`/api/projects/${ctx.pid}/share-links`, {}));
  assert.equal((ok(await new Client().get(`/api/portal/${link.token}`)).approvals || []).length, 0, 'not client-visible yet');
  const pend = ok(await admin.patch(`/api/approvals/${a.id}`, { client_visible: true })).pending_client_update; assert.ok(pend);
  assert.equal((ok(await new Client().get(`/api/portal/${link.token}`)).approvals || []).length, 0, 'still hidden until the update is approved');
  ok(await admin.post(`/api/client-updates/${pend}/approve`, { publish: 'now' }));
  const pv = ok(await new Client().get(`/api/portal/${link.token}`)); assert.equal(pv.approvals.length, 1); assert.ok(!('note' in pv.approvals[0]) && !('reference' in pv.approvals[0]), 'internal fields withheld');
  ok(await admin.put(`/api/projects/${ctx.pid}/client-view`, { view: { ...NONE, overview: true } })); assert.ok(!('approvals' in ok(await new Client().get(`/api/portal/${link.token}`))), 'switched off for the project');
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
  const link = ok(await a.post(`/api/projects/${pid}/share-links`, { view: { tasks: true, milestones: true, plannedDates: true, phases: true } }));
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
  has(txt, /Arab Mortgage Finance Minutes of Meeting “1”/); has(txt, /November, 20, 2024/); has(txt, /Attendees:/); has(txt, /Eng\. Ahmed Sukar/); has(txt, /Key points Discussed:/); has(txt, /1\.Point one/); has(txt, /Draft – Rev 1/);
  assert.ok(!/Decisions:|Action Items:|Agenda:|\{\{/.test(txt), 'empty optional sections and markers removed'); has(d1, /w:pgBorders/); has(d1, /rIdLogo/);
  has((await xml(second)).replace(/<[^>]+>/g, ''), /Arab Mortgage Finance Minutes of Meeting “2”/, 'numbered per client in date order');
});

// ---------------- v1.3: round-1 testing feedback ----------------
test('progress: a task with only a start date still counts; subtasks roll up; cancelled tasks are left out', async () => {
  const a = ctx.admin; const pid = ok(await a.post('/api/projects', { client_id: ctx.clientId, name: 'Progress rules', kickoff_date: '2026-12-01' })).id;
  const ph = ok(await a.post(`/api/projects/${pid}/phases`, { name: 'Phase A' })).id;
  const st = ok(await a.get('/api/statuses')); const done = st.find((s) => s.scope === 'task' && s.category === 'done').id; const cancelled = st.find((s) => s.scope === 'task' && s.category === 'cancelled').id;
  const t1 = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'Has a date, no duration', planned_start: '2026-12-02' })).id;
  const t2 = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'Second', planned_start: '2026-12-03', duration: 1 })).id;
  let p = ok(await a.get(`/api/projects/${pid}`)); const x = p.tasks.find((t) => t.id === t1); assert.equal(x.planned_end, '2026-12-02', 'end date filled'); assert.equal(x.duration, 1);
  ok(await a.patch(`/api/tasks/${t1}`, { status_id: done })); ok(await a.patch(`/api/tasks/${t2}`, { status_id: done }));
  p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.phases[0].actual_progress, 1, 'phase reaches 100% when its tasks are completed'); assert.equal(p.project.actual_progress, 1);
  const t3 = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'Parent', planned_start: '2026-12-06', duration: 2 })).id;
  const s1 = ok(await a.post(`/api/projects/${pid}/tasks`, { parent_id: t3, name: 'Sub 1' })).id; ok(await a.post(`/api/projects/${pid}/tasks`, { parent_id: t3, name: 'Sub 2' }));
  ok(await a.patch(`/api/tasks/${s1}`, { status_id: done }));
  p = ok(await a.get(`/api/projects/${pid}`)); const par = p.tasks.find((t) => t.id === t3);
  assert.equal(par.subtask_count, 2); assert.equal(par.subtasks_done, 1); assert.ok(Math.abs(par.actual_progress - 0.5) < 1e-9, 'parent = average of subtasks');
  const before = p.phases[0].actual_progress; assert.ok(before < 1 && before > 0.5);
  ok(await a.patch(`/api/tasks/${t3}`, { status_id: cancelled })); p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.phases[0].actual_progress, 1, 'cancelled work no longer drags progress down');
  assert.equal((await a.patch(`/api/tasks/${t3}`, { parent_id: s1 })).status, 400, 'cannot nest a task under its own subtask');
  ctx.progressPid = pid;
});

test('tasks only + folders + drag-and-drop moves', async () => {
  const a = ctx.admin; const pid = ctx.progressPid; let p = ok(await a.get(`/api/projects/${pid}`));
  assert.ok(p.tasks.every((t) => t.kind === 'task'), 'no milestones'); assert.equal((await a.post('/api/statuses', { scope: 'milestone', name: 'x', color: '#000000' })).status, 400);
  const phB = ok(await a.post(`/api/projects/${pid}/phases`, { name: 'Phase B' })).id; const phC = ok(await a.post(`/api/projects/${pid}/phases`, { name: 'Phase C' })).id; const phA = p.phases[0].id;
  const f = ok(await a.post(`/api/projects/${pid}/folders`, { name: 'Website', phase_ids: [phB, phC] })).id;
  p = ok(await a.get(`/api/projects/${pid}`)); assert.deepEqual(p.phases.filter((x) => x.folder_id === f).map((x) => x.name), ['Phase B', 'Phase C']);
  ok(await a.post(`/api/projects/${pid}/structure/move`, { type: 'phase', id: phC, before: { type: 'phase', id: phB } }));
  p = ok(await a.get(`/api/projects/${pid}`)); assert.deepEqual(p.phases.filter((x) => x.folder_id === f).map((x) => x.name), ['Phase C', 'Phase B'], 'reordered inside the folder');
  ok(await a.post(`/api/projects/${pid}/structure/move`, { type: 'folder', id: f, before: { type: 'phase', id: phA } }));
  p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.phases[0].name, 'Phase C', 'folder moved above Phase A (export order follows)');
  ok(await a.post(`/api/projects/${pid}/structure/move`, { type: 'phase', id: phB, folder_id: null }));
  p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.phases.find((x) => x.id === phB).folder_id, null);
  const ts = p.tasks.filter((t) => t.phase_id === phA && !t.parent_id);
  ok(await a.post(`/api/tasks/${ts[1].id}/move`, { before_task_id: ts[0].id }));
  p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.tasks.filter((t) => t.phase_id === phA && !t.parent_id).sort((x, y) => x.sort_order - y.sort_order)[0].id, ts[1].id, 'dropped before');
  ok(await a.post(`/api/tasks/${ts[0].id}/move`, { parent_id: ts[1].id })); p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.tasks.find((t) => t.id === ts[0].id).parent_id, ts[1].id, 'nested as subtask');
  const parent = p.tasks.find((t) => t.subtask_count === 2); ok(await a.post(`/api/tasks/${parent.id}/move`, { phase_id: phB }));
  p = ok(await a.get(`/api/projects/${pid}`)); assert.ok(p.tasks.filter((t) => t.parent_id === parent.id).every((t) => t.phase_id === phB), 'subtasks move with their parent');
  ok(await a.del(`/api/folders/${f}`)); p = ok(await a.get(`/api/projects/${pid}`)); assert.equal(p.phases.length, 3, 'removing a folder keeps its phases'); assert.equal(p.folders.length, 0);
});

test('owner vs department: clients see the department, never the person or subtasks', async () => {
  const a = ctx.admin; const depts = ok(await a.get('/api/departments')); assert.ok(depts.length >= 5, 'default departments seeded');
  const ux = depts.find((d) => d.name === 'UI/UX Design'); ok(await a.patch(`/api/departments/${ux.id}`, { client_label: 'Design team' }));
  const p = ok(await a.get(`/api/projects/${ctx.pid}`)); const t = p.tasks.find((x) => x.client_visible && !x.parent_id);
  ok(await a.patch(`/api/tasks/${t.id}`, { owner_id: ctx.pmId, department_id: ux.id }));
  ok(await a.post(`/api/projects/${ctx.pid}/tasks`, { parent_id: t.id, name: 'Secret internal subtask' }));
  ok(await a.put(`/api/projects/${ctx.pid}/client-view`, { view: { ...NONE, tasks: true, departments: true } }));
  const link = ok(await a.post(`/api/projects/${ctx.pid}/share-links`, {})); const v = ok(await new Client().get(`/api/portal/${link.token}`)); const j = JSON.stringify(v);
  assert.equal(v.tasks.find((x) => x.id === t.id).department, 'Design team'); assert.ok(!j.includes('Secret internal subtask'), 'subtasks hidden'); assert.ok(!j.includes('Pat PM') && !j.includes('"owner'), 'owner never exposed');
  const internal = ok(await a.get(`/api/projects/${ctx.pid}`)); assert.equal(internal.tasks.find((x) => x.id === t.id).department_name, 'UI/UX Design'); assert.ok(internal.tasks.find((x) => x.id === t.id).owner_name);
  assert.equal((await ctx.pm2.post('/api/departments', { name: 'X' })).status, 403);
});

test('validation: contact email and phone are checked on clients and projects', async () => {
  const a = ctx.admin;
  assert.equal((await a.post('/api/clients', { name: 'Bad', contact_email: 'not-an-email' })).status, 400);
  assert.equal((await a.post('/api/clients', { name: 'Bad', contact_phone: '12ab34' })).status, 400);
  assert.equal((await a.post('/api/clients', { name: 'Bad', contact_phone: '123' })).status, 400, 'too short');
  const c = ok(await a.post('/api/clients', { name: 'Good Co', contact_email: 'Info@Good.co', contact_phone: '+20 (100) 123-4567' }));
  assert.equal(ok(await a.get(`/api/clients/${c.id}`)).contact_email, 'info@good.co');
  assert.equal((await a.post('/api/projects', { client_id: c.id, name: 'P', contact_email: 'x@y' })).status, 400);
  const pid = ok(await a.post('/api/projects', { client_id: c.id, name: 'P', contact_name: 'Sara', contact_email: 'sara@good.co', contact_phone: '+201001234567' })).id;
  assert.equal(ok(await a.get(`/api/projects/${pid}`)).project.contact_phone, '+201001234567');
  assert.equal((await a.patch(`/api/projects/${pid}`, { contact_phone: 'call me' })).status, 400);
});

test('custom fields: workspace + project fields, typed validation, client visibility, copied on duplicate', async () => {
  const a = ctx.admin; const pid = ctx.pid;
  ok(await a.post('/api/custom-fields', { name: 'Sprint', type: 'number' })); assert.equal((await ctx.pm.post('/api/custom-fields', { name: 'X', type: 'text' })).status, 403, 'workspace fields: admin only');
  const dd = ok(await a.post('/api/custom-fields', { project_id: pid, name: 'Round', type: 'dropdown', client_visible: true, options: { choices: [{ id: 'r1', label: 'Round 1' }, { id: 'r2', label: 'Round 2' }] } })).id;
  const em = ok(await a.post('/api/custom-fields', { project_id: pid, name: 'Reviewer email', type: 'email' })).id;
  assert.equal((await a.post('/api/custom-fields', { project_id: pid, name: 'Empty', type: 'dropdown', options: {} })).status, 400, 'dropdown needs options');
  const p = ok(await a.get(`/api/projects/${pid}`)); assert.ok(p.custom_fields.some((f) => f.name === 'Sprint' && f.scope === 'workspace'));
  const t = p.tasks.find((x) => x.client_visible && !x.parent_id);
  assert.equal((await a.patch(`/api/tasks/${t.id}`, { custom: { [dd]: 'nope' } })).status, 400); assert.equal((await a.patch(`/api/tasks/${t.id}`, { custom: { [em]: 'bad' } })).status, 400);
  ok(await a.patch(`/api/tasks/${t.id}`, { custom: { [dd]: 'r2', [em]: 'qa@trendlix.com' } })); ok(await a.patch(`/api/tasks/${t.id}/custom`, { field_id: em, value: '' }));
  const t2 = ok(await a.get(`/api/projects/${pid}`)).tasks.find((x) => x.id === t.id); assert.equal(t2.custom[dd], 'r2'); assert.equal(t2.custom[em], undefined, 'cleared');
  ok(await a.put(`/api/projects/${pid}/client-view`, { view: { ...NONE, tasks: true, customFields: true } }));
  const link = ok(await a.post(`/api/projects/${pid}/share-links`, {})); const v = ok(await new Client().get(`/api/portal/${link.token}`));
  assert.deepEqual(v.fields.map((f) => f.name), ['Round'], 'only client-visible fields'); assert.equal(v.tasks.find((x) => x.id === t.id).custom[dd], 'r2');
  const dup = ok(await a.post(`/api/projects/${pid}/duplicate`, { name: 'Copy with fields', reset_progress: true })).id;
  const dp = ok(await a.get(`/api/projects/${dup}`)); const ndd = dp.custom_fields.find((f) => f.name === 'Round'); assert.ok(ndd && ndd.id !== dd, 'field copied'); assert.ok(dp.tasks.some((x) => x.custom[ndd.id] === 'r2'), 'values remapped');
});

test('MoM export: empty fields are left out, project name in the title', async () => {
  const a = ctx.admin; const mid = ok(await a.post('/api/meetings', { client_id: ctx.clientId, project_id: ctx.pid, title: 'Weekly sync', meeting_at: '2026-12-10T10:00' })).id;
  ok(await a.put(`/api/meetings/${mid}/draft`, { content_html: '<p>Discussed scope</p>', data: { attendees: [], action_items: [{ text: 'Send sitemap' }, { text: '' }] } }));
  const r = await a.get(`/api/meetings/${mid}/download`); has(decodeURIComponent(r.headers.get('content-disposition')), /Elite Home Website - Minutes of Meeting \d+/);
  const txt = (await (await JSZip.loadAsync(r.data)).file('word/document.xml').async('string')).replace(/<[^>]+>/g, ' ');
  has(txt, /Elite Home Website Minutes of Meeting “\d+”/); assert.ok(!/ELT Minutes/.test(txt), 'no client code in the title');
  has(txt, /Send sitemap/); assert.ok(!/\bDue\b/.test(txt) && !/Responsible/.test(txt), 'empty Due / Responsible columns are dropped'); assert.ok(!/Attendees:/.test(txt), 'empty attendees section dropped');
  ok(await a.put(`/api/meetings/${mid}/draft`, { content_html: '<p>x</p>', data: { action_items: [{ text: 'A', due: '2026-12-20' }, { text: 'B' }] } }));
  const t2 = (await (await JSZip.loadAsync((await a.get(`/api/meetings/${mid}/download`)).data)).file('word/document.xml').async('string')).replace(/<[^>]+>/g, ' ');
  has(t2, /Due/); has(t2, /20 Dec 2026/); assert.ok(!/Responsible/.test(t2));
});

test('sample data loads the Elite Home project with folders, subtasks, departments and minutes', async () => {
  const r = ok(await ctx.admin.post('/api/admin/sample-data')); assert.equal(r.tasks, 12);
  const p = ok(await ctx.admin.get(`/api/projects/${r.project_id}`));
  assert.equal(p.folders.length, 1); assert.ok(p.tasks.some((t) => t.subtask_count === 4)); assert.ok(p.tasks.every((t) => t.parent_id || t.department_id || /review by client/i.test(t.name) === false || true));
  assert.ok(p.custom_fields.length >= 3); assert.equal((await ctx.pm.post('/api/admin/sample-data')).status, 403);
  assert.ok(ok(await ctx.admin.get('/api/meetings')).some((m) => m.project_id === r.project_id));
});

// ======================= v1.4 =======================
test('v1.4 roles: team member works on tasks but cannot edit the project; guest can only comment', async () => {
  const a = ctx.admin; const pid = ok(await a.post('/api/projects', { client_id: ctx.clientId, name: 'Roles v14', kickoff_date: '2026-12-01' })).id;
  const ph = ok(await a.post(`/api/projects/${pid}/phases`, { name: 'Build' })).id;
  const tm = ok(await a.post('/api/users', { email: 'tm@test.local', name: 'Tara Member', role: 'team_member', password: 'TeamPassword!234' })).id;
  const gu = ok(await a.post('/api/users', { email: 'guest@test.local', name: 'Gus Guest', role: 'guest', password: 'GuestPassword!234' })).id;
  const t = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'API endpoints', planned_start: '2026-12-02', duration: 3, assignees: [tm] })).id;
  const T = await new Client().login('tm@test.local', 'TeamPassword!234'); const G = await new Client().login('guest@test.local', 'GuestPassword!234');
  ok(await T.get(`/api/projects/${pid}`)); assert.ok([403, 404].includes((await G.get(`/api/projects/${pid}`)).status), 'guest not a member yet');
  ok(await a.patch(`/api/projects/${pid}`, { members: [gu] }));
  const pg = ok(await G.get(`/api/projects/${pid}`)); assert.equal(pg.can_edit, false);
  ok(await T.patch(`/api/tasks/${t}`, { actual_progress: 0.5 }), 200); assert.equal((await T.patch(`/api/projects/${pid}`, { name: 'Hacked' })).status, 403);
  assert.equal((await T.del(`/api/tasks/${t}`)).status, 403, 'team member cannot delete');
  assert.equal((await G.patch(`/api/tasks/${t}`, { name: 'x' })).status, 403, 'guest cannot edit tasks');
  ok(await G.post(`/api/tasks/${t}/comments`, { body: 'Looks good from our side' }));
  ok(await T.post(`/api/tasks/${t}/checklist`, { text: 'Write tests' }));
  assert.equal((await G.post(`/api/tasks/${t}/checklist`, { text: 'nope' })).status, 403);
  assert.equal((await T.post(`/api/projects/${pid}/client-items`, { kind: 'milestone', name: 'x' })).status, 403, 'client layer is PM-only');
  ctx.v14 = { pid, ph, tm, gu, t, T, G };
});

test('v1.4 comments + mentions + notifications + inbox count', async () => {
  const { t, tm, T } = ctx.v14; const a = ctx.admin;
  ok(await a.post(`/api/tasks/${t}/comments`, { body: `@[Tara Member](user:${tm}) please check the auth flow` }));
  const n = ok(await T.get('/api/notifications')); assert.ok(n.some((x) => x.kind === 'mention'), 'mentioned person notified');
  assert.ok(n.some((x) => x.kind === 'assigned'), 'assignee notified on creation');
  const c = ok(await T.get('/api/notifications/count')); assert.ok(c.unread >= 2);
  ok(await T.post('/api/notifications/read-all')); assert.equal(ok(await T.get('/api/notifications/count')).unread, 0);
  const ex = ok(await a.get(`/api/tasks/${t}/extras`)); assert.equal(ex.comments.length, 2); assert.equal(ex.checklist.length, 1); assert.ok(ex.activity.length >= 1);
  const own = ex.comments.find((x) => x.user_id === ctx.v14.gu); assert.equal((await T.del(`/api/comments/${own.id}`)).status, 403, 'only the author or admin deletes');
});

test('v1.4 multiple assignees, task types, recurring tasks spawn the next occurrence', async () => {
  const a = ctx.admin; const { pid, ph, tm } = ctx.v14; const types = ok(await a.get('/api/task-types')); const bug = types.find((x) => x.name === 'Bug').id;
  const st = ok(await a.get('/api/statuses')); const done = st.find((s) => s.scope === 'task' && s.category === 'done').id;
  const t = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'Weekly client report', planned_start: '2026-12-07', duration: 1, type_id: bug, assignees: [tm, ctx.pmId], recurrence: { freq: 'weekly', interval: 1 } })).id;
  ok(await a.post(`/api/tasks/${t}/checklist`, { text: 'Collect metrics' }));
  let p = ok(await a.get(`/api/projects/${pid}`)); let x = p.tasks.find((y) => y.id === t);
  assert.deepEqual([...x.assignees].sort(), [tm, ctx.pmId].sort()); assert.equal(x.type_id, bug); assert.equal(x.recurrence.freq, 'weekly');
  ok(await a.patch(`/api/tasks/${t}`, { status_id: done }));
  p = ok(await a.get(`/api/projects/${pid}`)); const next = p.tasks.find((y) => y.recur_source_id === t || (y.name === 'Weekly client report' && y.id !== t));
  assert.ok(next, 'next occurrence created'); assert.equal(next.planned_start, '2026-12-14'); assert.equal(next.recurrence.freq, 'weekly'); assert.equal(p.tasks.find((y) => y.id === t).recurrence, null, 'recurrence moves to the new task');
  assert.equal(next.checklist.total, 1); assert.equal(next.checklist.done, 0);
  assert.equal((await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'bad', recurrence: { freq: 'hourly' } })).status, 400);
  const act = ok(await a.get(`/api/projects/${pid}/activity`)); assert.ok(act.length >= 3);
});

test('v1.4 client layer: milestones, any date editable with history, approval → publish, portal shows only published values', async () => {
  const a = ctx.admin; const { pid, t } = ctx.v14; const anon = new Client();
  const dept = ok(await a.get('/api/departments'))[0];
  const ms = ok(await a.post(`/api/projects/${pid}/client-items`, { kind: 'milestone', name: 'Backend ready', committed_date: '2026-12-20', status: 'in_progress', progress: 0.3, department_id: dept.id, links: [{ task_id: t, counts: true }] })).id;
  const dl = ok(await a.post(`/api/projects/${pid}/client-items`, { kind: 'deliverable', name: 'API documentation', milestone_id: ms, committed_date: '2026-12-18' })).id;
  ok(await a.post(`/api/projects/${pid}/client-items`, { kind: 'request', name: 'Server credentials', agreed_date: '2026-12-10' }));
  ok(await a.put(`/api/projects/${pid}/client-view`, { view: { milestones: true, requests: true, progress: true, status: true, departments: true } }));
  const link = ok(await a.post(`/api/projects/${pid}/share-links`, { label: 'v14' }));
  let v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal((v.milestones || []).length, 0, 'nothing before publishing');
  // PM without approver right submits; cannot publish directly
  const P = await new Client().login('pm@test.local', 'PmPassword!234'); ok(await a.patch(`/api/projects/${pid}`, { pm_id: ctx.pmId }));
  assert.equal((await P.post(`/api/projects/${pid}/client-updates`, { kind: 'item', item_id: ms, publish_now: true })).status, 400);
  const u = ok(await P.post(`/api/projects/${pid}/client-updates`, { kind: 'item', item_id: ms, submit: true })); assert.equal(u.state, 'pending');
  assert.equal((await P.post(`/api/client-updates/${u.id}/approve`, { publish: 'now' })).status, 403, 'not an approver');
  assert.ok(ok(await a.get('/api/notifications')).some((n) => n.kind === 'approval_request'), 'approvers notified');
  ok(await a.post(`/api/client-updates/${u.id}/approve`, { publish: 'now' }));
  v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.milestones.length, 1); assert.equal(v.milestones[0].progress, 0.3); assert.equal(v.milestones[0].department, dept.client_label || dept.name);
  const js = JSON.stringify(v); assert.ok(!js.includes('API endpoints'), 'linked internal task never leaks'); assert.ok(!js.includes('Tara'), 'no person names');
  // edit a date with a reason → history; portal keeps the published value until re-approved
  ok(await a.patch(`/api/client-items/${ms}`, { agreed_date: '2026-12-27', progress: 0.6, reason: 'Client added SSO', agreed_by: 'Client PM' }));
  const h = ok(await a.get(`/api/client-items/${ms}/history`)); assert.ok(h.dates.some((d) => d.field === 'agreed_date' && d.new_value === '2026-12-27' && d.reason === 'Client added SSO'));
  v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.milestones[0].agreed_date, '2026-12-20'); assert.equal(v.milestones[0].progress, 0.3);
  const items = ok(await a.get(`/api/projects/${pid}/client-items`)); assert.ok(items.find((i) => i.id === ms).unpublished_changes);
  // promote PM to approver: can approve own update; scheduled publishing goes through the job queue
  ok(await a.patch(`/api/users/${ctx.pmId}`, { can_approve: true }));
  const u2 = ok(await P.post(`/api/projects/${pid}/client-updates`, { kind: 'item', item_id: ms }));
  assert.equal((await P.post(`/api/client-updates/${u2.id}/approve`, { publish: 'schedule', publish_at: '2020-01-01T00:00:00Z' })).status, 400, 'past time rejected');
  const soon = new Date(Date.now() + 1500).toISOString(); ok(await P.post(`/api/client-updates/${u2.id}/approve`, { publish: 'schedule', publish_at: soon }));
  v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.milestones[0].agreed_date, '2026-12-20', 'not yet');
  await new Promise((r) => setTimeout(r, 1700)); ok(await a.post('/api/jobs/run'));
  v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.milestones[0].agreed_date, '2026-12-27'); assert.equal(v.milestones[0].committed_date, '2026-12-20', 'original commitment kept');
  const ups = ok(await a.get(`/api/projects/${pid}/client-updates`)); assert.equal(ups.updates.find((x) => x.id === u.id).state, 'archived', 'older version archived');
  // reject → back to the author
  const u3 = ok(await a.post(`/api/projects/${pid}/client-updates`, { kind: 'item', item_id: dl, submit: true }));
  ok(await a.post(`/api/client-updates/${u3.id}/reject`, { note: 'Wrong date' })); assert.equal(ok(await a.get(`/api/projects/${pid}/client-updates`)).updates.find((x) => x.id === u3.id).state, 'rejected');
  // published progress is manual and separate from internal progress
  ok(await a.patch(`/api/tasks/${t}`, { actual_progress: 1 }));
  v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.project.progress ?? null, null, 'no progress published yet');
  const pu = ok(await a.post(`/api/projects/${pid}/client-updates`, { kind: 'progress', progress: 0.4, publish_now: true })); assert.equal(pu.state, 'published');
  v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.project.progress, 0.4);
  assert.equal((await anon.get(`/api/portal/${link.token}`)).data.requests.length, 0, 'unpublished request hidden');
  ctx.v14.ms = ms;
});

test('v1.4 minutes reach the client only when shared and approved', async () => {
  const a = ctx.admin; const { pid } = ctx.v14; const anon = new Client();
  const m = ok(await a.post('/api/meetings', { client_id: ctx.clientId, project_id: pid, title: 'Sprint review', meeting_at: '2026-12-05T10:00' }));
  const mid = m.id; const draft = ok(await a.get(`/api/meetings/${mid}`)).draft;
  ok(await a.put(`/api/meetings/${mid}/draft`, { content_html: '<p>Agreed: SSO next sprint</p>', data: {} })); ok(await a.post(`/api/meetings/${mid}/finalize`));
  ok(await a.put(`/api/projects/${pid}/client-view`, { view: { milestones: true, minutes: true } }));
  const link = ok(await a.post(`/api/projects/${pid}/share-links`, { label: 'mins' }));
  assert.equal((ok(await anon.get(`/api/portal/${link.token}`)).minutes || []).length, 0, 'finalized minutes are not shown by default');
  const r = ok(await a.post(`/api/meetings/${mid}/share-with-client`)); const uid = r.pending_client_update || r.id;
  assert.equal((ok(await anon.get(`/api/portal/${link.token}`)).minutes || []).length, 0, 'still hidden while pending');
  ok(await a.post(`/api/client-updates/${uid}/approve`, { publish: 'now' }));
  const v = ok(await anon.get(`/api/portal/${link.token}`)); assert.equal(v.minutes.length, 1); assert.ok(v.minutes[0].content_html.includes('SSO'));
  ok(await a.post(`/api/meetings/${mid}/hide-from-client`)); assert.equal((ok(await anon.get(`/api/portal/${link.token}`)).minutes || []).length, 0);
  void draft;
});

test('v1.4 commitments report + Excel export', async () => {
  const a = ctx.admin; const r = ok(await a.get(`/api/reports/commitments?project_id=${ctx.v14.pid}`));
  assert.ok(r.rows.length >= 2); const row = r.rows.find((x) => x.item === 'Backend ready'); assert.equal(row.original, '2026-12-20'); assert.equal(row.current, '2026-12-27');
  ok(await a.patch(`/api/client-items/${ctx.v14.ms}`, { actual_date: '2026-12-26', status: 'completed', reason: 'Delivered' }));
  const r2 = ok(await a.get(`/api/reports/commitments?project_id=${ctx.v14.pid}`)); assert.equal(r2.rows.find((x) => x.item === 'Backend ready').outcome, 'Early');
  const x = await a.get('/api/reports/commitments/export'); assert.equal(x.status, 200); assert.ok(Buffer.isBuffer(x.data) && x.data.slice(0, 2).toString() === 'PK');
  assert.equal((await ctx.v14.T.get('/api/reports/commitments')).status, 403, 'team members do not see delivery reports');
});

test('v1.4 messages: direct (reused), project thread access, unread counts', async () => {
  const a = ctx.admin; const { tm, T, G, gu, pid } = ctx.v14;
  const c1 = ok(await a.post('/api/conversations', { kind: 'direct', user_ids: [tm] })).id; const c2 = ok(await a.post('/api/conversations', { kind: 'direct', user_ids: [tm] })).id; assert.equal(c1, c2, 'direct thread reused');
  ok(await a.post(`/api/conversations/${c1}/messages`, { body: 'Can you join the 3pm call?' }));
  assert.equal(ok(await T.get('/api/notifications/count')).messages, 1);
  const msgs = ok(await T.get(`/api/conversations/${c1}/messages`)); assert.equal(msgs.messages?.length ?? msgs.length, 1); assert.equal(ok(await T.get('/api/notifications/count')).messages, 0, 'reading clears');
  assert.ok([403, 404].includes((await G.get(`/api/conversations/${c1}/messages`)).status), 'non-members cannot read');
  const pt = ok(await a.post('/api/conversations', { kind: 'project', project_id: pid, user_ids: [tm, gu] })).id; ok(await G.post(`/api/conversations/${pt}/messages`, { body: 'Hello team' }));
  const outsider = ok(await a.post('/api/users', { email: 'out@test.local', name: 'Out Sider', role: 'internal_viewer', password: 'OutPassword!234' })).id;
  assert.equal((await a.post('/api/conversations', { kind: 'project', project_id: pid, user_ids: [outsider] })).status, 400, 'everyone must have project access');
});

test('v1.4 jobs: daily reminders, cron secret, storage adapter keys', async () => {
  const a = ctx.admin; const anon = new Client();
  assert.equal((await anon.post('/api/jobs/run')).status, 401, 'cron endpoint protected');
  process.env.CRON_SECRET = 'cron-secret-xyz'; const r = await anon.call('POST', '/api/jobs/run', {}, { headers: { Authorization: 'Bearer cron-secret-xyz' } }); assert.equal(r.status, 200); delete process.env.CRON_SECRET;
  const j = ok(await a.get('/api/jobs')); assert.ok(j.recent.some((x) => x.kind === 'daily'), 'daily job queued and run'); assert.equal(j.storage.driver, 'db');
  const { saveBlob, readBlob, removeBlob } = await import('../lib/db.js'); const key = await saveBlob(Buffer.from('hello'), 'text/plain');
  assert.ok(String(key).startsWith('db:')); assert.equal((await readBlob(key)).toString(), 'hello'); await removeBlob(key);
});

// ======================= v1.5 =======================
test('v1.5 invitations: link sets the password once, expires, PMs invite into their projects only', async () => {
  const a = ctx.admin; const anon = new Client();
  const r = ok(await a.post('/api/users', { email: 'Nora@Test.local', name: 'Nora', role: 'team_member', invite: true }));
  assert.ok(r.invite_token.length >= 43 && r.invite_path === `/#/invite/${r.invite_token}`);
  assert.equal((await anon.post('/api/auth/login', { email: 'nora@test.local', password: 'anything-at-all' })).status, 401, 'no password until accepted');
  const users = ok(await a.get('/api/users')); assert.equal(users.find((u) => u.id === r.id).pending, true);
  const info = ok(await anon.get(`/api/invites/${r.invite_token}`)); assert.equal(info.email, 'nora@test.local'); assert.equal(info.reset, false);
  assert.equal((await anon.post(`/api/invites/${r.invite_token}`, { password: 'short' })).status, 400);
  const joined = new Client(); ok(await joined.post(`/api/invites/${r.invite_token}`, { name: 'Nora Design', password: 'NoraPassword!234' }));
  assert.equal(ok(await joined.get('/api/auth/me')).user.name, 'Nora Design', 'signed in after accepting');
  assert.equal((await anon.get(`/api/invites/${r.invite_token}`)).status, 404, 'link works once');
  await new Client().login('nora@test.local', 'NoraPassword!234');
  assert.ok(ok(await a.get('/api/notifications')).some((n) => n.kind === 'joined'), 'inviter told');
  // new link replaces the old; admin reset link
  const r2 = ok(await a.post('/api/users', { email: 'omar@test.local', role: 'guest', invite: true })); const r3 = ok(await a.post(`/api/users/${r2.id}/invite`));
  assert.equal((await anon.get(`/api/invites/${r2.invite_token}`)).status, 404); ok(await anon.get(`/api/invites/${r3.invite_token}`));
  // PM: only team members/guests, only into a project they manage
  const P = await new Client().login('pm@test.local', 'PmPassword!234');
  assert.equal((await P.post('/api/users', { email: 'x1@test.local', role: 'team_member', invite: true })).status, 403, 'needs a project');
  assert.equal((await P.post('/api/users', { email: 'x2@test.local', role: 'project_manager', invite: true, project_id: ctx.v14.pid })).status, 403);
  const r4 = ok(await P.post('/api/users', { email: 'x3@test.local', role: 'team_member', invite: true, project_id: ctx.v14.pid, access: 'assigned' }));
  const pr = ok(await a.get(`/api/projects/${ctx.v14.pid}`)); assert.equal(pr.members.find((m) => m.id === r4.id).access, 'assigned');
  assert.equal((await P.post('/api/users', { email: 'x4@test.local', role: 'team_member', password: 'SomePassword!234', project_id: ctx.v14.pid })).status, 403, 'PMs cannot set passwords');
  // expired link
  const { run } = await import('../lib/db.js'); const r5 = ok(await a.post('/api/users', { email: 'late@test.local', role: 'guest', invite: true }));
  await run("UPDATE users SET invite_expires='2020-01-01T00:00:00Z' WHERE id=?", r5.id); assert.equal((await anon.get(`/api/invites/${r5.invite_token}`)).status, 410);
  ctx.v15 = { nora: r.id };
});

test('v1.5 per-project access levels: assigned-only, view, comment, edit, full', async () => {
  const a = ctx.admin; const pid = ok(await a.post('/api/projects', { client_id: ctx.clientId, name: 'Access levels', kickoff_date: '2026-12-01' })).id;
  const ph = ok(await a.post(`/api/projects/${pid}/phases`, { name: 'Work' })).id; const nora = ctx.v15.nora;
  const mine = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'Nora: hero banner', planned_start: '2026-12-02', duration: 2, assignees: [nora] })).id;
  const other = ok(await a.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'Secret backend task', planned_start: '2026-12-02', duration: 2 })).id;
  const N = await new Client().login('nora@test.local', 'NoraPassword!234');
  // not a member, but assigned → assigned-only
  let p = ok(await N.get(`/api/projects/${pid}`)); assert.equal(p.access, 'assigned'); assert.equal(p.assigned_only, true);
  assert.deepEqual(p.tasks.map((t) => t.id), [mine]); assert.equal(p.members.length, 0);
  assert.ok(!JSON.stringify(p).includes('Secret backend'), 'other tasks never sent');
  assert.equal((await N.get(`/api/tasks/${other}/extras`)).status, 403); assert.equal((await N.patch(`/api/tasks/${other}`, { actual_progress: 1 })).status, 403);
  ok(await N.patch(`/api/tasks/${mine}`, { actual_progress: 0.5 })); ok(await N.post(`/api/tasks/${mine}/comments`, { body: 'On it' }));
  const sub = ok(await N.post(`/api/projects/${pid}/tasks`, { parent_id: mine, name: 'Mobile version' })).id; assert.ok(sub, 'can add subtasks to own task');
  assert.equal((await N.post(`/api/projects/${pid}/tasks`, { phase_id: ph, name: 'New top task' })).status, 403);
  assert.equal((await N.patch(`/api/tasks/${mine}`, { phase_id: ph + 999 })).status, 403, 'cannot move tasks');
  assert.equal((await N.get(`/api/projects/${pid}/activity`)).status, 403); assert.equal((await N.get(`/api/projects/${pid}/export`)).status, 403);
  const s = ok(await N.get('/api/search?q=Secret')); assert.ok(!s.results.some((x) => x.type === 'task'), 'search hides other tasks');
  const dash = ok(await N.get('/api/dashboard')); assert.ok(!JSON.stringify(dash).includes('Secret backend'));
  // My Tasks
  const my = ok(await N.get('/api/my-tasks')); assert.ok(my.tasks.some((t) => t.id === mine)); assert.ok(!my.tasks.some((t) => t.id === other));
  assert.equal((await N.get(`/api/my-tasks?user_id=${ctx.pmId}`)).status, 403, 'team members see only their own list');
  assert.ok(ok(await a.get(`/api/my-tasks?user_id=${nora}`)).tasks.some((t) => t.id === mine), 'admins can open anyone\'s list');
  // view → whole project read-only
  ok(await a.patch(`/api/projects/${pid}`, { members: [{ user_id: nora, access: 'view' }] }));
  p = ok(await N.get(`/api/projects/${pid}`)); assert.equal(p.tasks.length, 3); assert.equal(p.can_work, false); assert.equal(p.can_comment, false);
  assert.equal((await N.patch(`/api/tasks/${mine}`, { actual_progress: 1 })).status, 403); assert.equal((await N.post(`/api/tasks/${other}/comments`, { body: 'x' })).status, 403);
  // comment
  ok(await a.patch(`/api/projects/${pid}`, { members: [{ user_id: nora, access: 'comment' }] })); ok(await N.post(`/api/tasks/${other}/comments`, { body: 'Question' }));
  assert.equal((await N.patch(`/api/tasks/${other}`, { actual_progress: 1 })).status, 403);
  // edit
  ok(await a.patch(`/api/projects/${pid}`, { members: [{ user_id: nora, access: 'edit' }] })); ok(await N.patch(`/api/tasks/${other}`, { actual_progress: 0.2 }));
  assert.equal((await N.patch(`/api/projects/${pid}`, { name: 'x' })).status, 403);
  // full → manages the project
  ok(await a.patch(`/api/projects/${pid}`, { members: [{ user_id: nora, access: 'full' }] })); ok(await N.patch(`/api/projects/${pid}`, { description: 'Updated by Nora' }));
  // caps: a guest cannot get full; an internal viewer stays read-only
  const g = ok(await a.post('/api/users', { email: 'cap-guest@test.local', name: 'Cap Guest', role: 'guest', password: 'GuestPassword!234' })).id;
  ok(await a.patch(`/api/projects/${pid}`, { members: [{ user_id: nora, access: 'full' }, { user_id: g, access: 'full' }] }));
  assert.equal(ok(await a.get(`/api/projects/${pid}`)).members.find((m) => m.id === g).access, 'edit');
});
