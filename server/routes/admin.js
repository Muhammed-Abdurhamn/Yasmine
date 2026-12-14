// Admin tools: load the Elite Home sample project (from the bundled reference workbook) so every screen can be tested with real data.
import fs from 'node:fs';
import path from 'node:path';
import { route } from '../lib/http.js';
import { all, get, run, tx, saveBlob, ASSET_DIR } from '../lib/db.js';
import { requireRole } from '../lib/service.js';
import { htmlToText } from '../lib/mom.js';
import { commitImport } from './projects.js';
import { createUpdate, approveUpdate } from '../lib/publish.js';

const DEPT_RULES = [[/design selection|review by client|receiving|kick ?off|deliver/i, 'Account Management'], [/ui-?ux|prototype|design/i, 'UI/UX Design'], [/frontend/i, 'Frontend Development'],
  [/cms|backend|dashboard/i, 'Backend Development'], [/testing/i, 'Quality Assurance'], [/data, content|entry/i, 'Account Management']];

route('POST', '/api/admin/sample-data', async (ctx) => {
  requireRole(ctx, 'super_admin');
  const buf = fs.readFileSync(path.join(ASSET_DIR, 'default-template.xlsx'));
  return tx(async () => {
    let client = await get("SELECT id FROM clients WHERE name='Elite Home'");
    if (!client) client = { id: (await run("INSERT INTO clients(name,code,industry,contact_name,contact_email,contact_phone) VALUES('Elite Home','EH','Real estate','Ahmed Samir','ahmed.samir@elitehome.com','+20 100 123 4567')")).id };
    const key = await saveBlob(buf);
    const f = await get('SELECT * FROM files WHERE id=?', (await run("INSERT INTO files(owner_type,owner_id,name,path,size,created_by) VALUES('import',NULL,'Elite_Home_Project_timeline.xlsx',?,?,?)", key, buf.length, ctx.user.id)).id);
    const n = (await get("SELECT COUNT(*) n FROM projects WHERE client_id=? AND name LIKE 'Elite Home Website%'", client.id)).n;
    const res = await commitImport(ctx, { client_id: client.id, pm_id: ctx.user.id, name: `Elite Home Website – Custom Coding${n ? ` (sample ${n + 1})` : ''}`, keep_status_date: false }, f);
    const pid = res.id;
    await run('UPDATE projects SET contact_name=?, contact_email=?, contact_phone=?, description=? WHERE id=?', 'Ahmed Samir', 'ahmed.samir@elitehome.com', '+20 100 123 4567',
      'Custom-coded real-estate website for Elite Home: static website, CMS for properties, pricing and availability, then delivery with three review rounds.', pid);
    // departments + owners
    const depts = new Map((await all('SELECT id,name FROM departments')).map((d) => [d.name, d.id]));
    const tasks = await all('SELECT * FROM tasks WHERE project_id=? ORDER BY sort_order,id', pid);
    for (const t of tasks) { const d = DEPT_RULES.find(([re]) => re.test(t.name)); await run('UPDATE tasks SET department_id=?, owner_id=? WHERE id=?', d ? depts.get(d[1]) ?? null : null, ctx.user.id, t.id); }
    // a folder grouping the two website phases
    const phases = await all('SELECT * FROM phases WHERE project_id=? ORDER BY sort_order,id', pid);
    if (phases.length >= 2) { const fid = (await run("INSERT INTO folders(project_id,name,color,sort_order) VALUES(?,'Website build','#8B5CF6',1)", pid)).id;
      await run('UPDATE phases SET folder_id=?, sort_order=? WHERE id=?', fid, 1, phases[0].id); await run('UPDATE phases SET folder_id=?, sort_order=? WHERE id=?', fid, 2, phases[1].id);
      for (const [i, ph] of phases.slice(2).entries()) await run('UPDATE phases SET sort_order=? WHERE id=?', i + 2, ph.id); }
    // subtasks under the full UI/UX design task
    const ux = tasks.find((t) => /full ui-?ux/i.test(t.name));
    if (ux) { const done = (await get("SELECT id FROM statuses WHERE scope='task' AND category='done' ORDER BY sort_order LIMIT 1"))?.id; const dflt = (await get("SELECT id FROM statuses WHERE scope='task' AND is_default=1"))?.id;
      for (const [i, nm] of ['Home page', 'Projects listing', 'Property details page', 'Contact & enquiry forms'].entries())
        await run(`INSERT INTO tasks(project_id,phase_id,kind,name,sort_order,planned_start,planned_end,duration,actual_progress,actual_start,actual_end,status_id,owner_id,department_id,parent_id,responsible_party,client_visible)
          VALUES(?,?,'task',?,?,?,?,2,?,?,?,?,?,?,?,'trendlix',1)`, pid, ux.phase_id, nm, i + 1, ux.planned_start, ux.planned_end, ux.actual_end ? 1 : 0, ux.actual_end ? ux.actual_start : null, ux.actual_end || null, ux.actual_end ? done : dflt, ctx.user.id, depts.get('UI/UX Design') ?? null, ux.id); }
    // custom fields for this project
    const round = (await run(`INSERT INTO custom_fields(project_id,name,type,options,client_visible,sort_order) VALUES(?,'Review round','dropdown',?,0,1)`, pid, JSON.stringify({ choices: [{ id: 'r1', label: 'Round 1', color: '#60A5FA' }, { id: 'r2', label: 'Round 2', color: '#F59E0B' }, { id: 'r3', label: 'Round 3', color: '#EF4444' }] }))).id;
    const appr = (await run(`INSERT INTO custom_fields(project_id,name,type,options,client_visible,sort_order) VALUES(?,'Client approval','checkbox','{}',1,2)`, pid)).id;
    await run(`INSERT INTO custom_fields(project_id,name,type,options,client_visible,sort_order) VALUES(?,'Estimate (hours)','number','{"decimals":0}',0,3)`, pid);
    for (const t of tasks.filter((x) => x.actual_end)) await run('UPDATE tasks SET custom=? WHERE id=?', JSON.stringify({ [round]: 'r1', [appr]: true }), t.id);
    // an update, a meeting with minutes, private notes and to-dos for the person loading the sample
    await run('INSERT INTO project_updates(project_id,body,client_visible,created_by) VALUES(?,?,1,?)', pid, 'UI/UX design approved. Frontend development is under way; testing starts after the frontend milestone.', ctx.user.id);
    const at = '2026-09-27T11:00'; const mid = (await run('INSERT INTO meetings(client_id,project_id,title,meeting_at,location,created_by) VALUES(?,?,?,?,?,?)', client.id, pid, 'Kick-off meeting', at, 'Elite Home office', ctx.user.id)).id;
    const html = '<p>Walked through the project timeline, process and requirements.</p><ul><li>Website content and media will be shared by the client.</li><li>Three review rounds before delivery.</li></ul>';
    const data = { attendees: [{ name: 'Ahmed Samir (Elite Home)' }, { name: 'Hazem Magdy (Trendlix)' }], agenda: 'Timeline\nRequirements\nNext steps', decisions: 'UI-UX starts after the down payment.', notes: '',
      action_items: [{ text: 'Share logo, brand guide and property data', responsible: 'Elite Home', due: '2026-10-01', done: true }, { text: 'Send the detailed sitemap for approval', responsible: 'Trendlix', due: null, done: false }] };
    const rid = (await run("INSERT INTO meeting_revisions(meeting_id,rev_no,state,kind,title,meeting_at,data,content_html,content_text,created_by,finalized_at,finalized_by) VALUES(?,1,'final','initial',?,?,?,?,?,?,?,?)",
      mid, 'Kick-off meeting', at, JSON.stringify(data), html, htmlToText(html), ctx.user.id, new Date().toISOString(), ctx.user.id)).id;
    await run('UPDATE meetings SET official_rev_id=? WHERE id=?', rid, mid);
    const now = new Date().toISOString(); const d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    await run("INSERT INTO notes(user_id,project_id,title,content_html,content_text,category,priority,color,pinned,created_at,updated_at) VALUES(?,?,?,?,?,'Client',?,'violet',1,?,?)", ctx.user.id, pid, 'Elite Home – open points',
      '<ul><li>Confirm hosting provider</li><li>Ask for the final property price list</li></ul>', 'Confirm hosting provider\nAsk for the final property price list', 'high', now, now);
    for (const [t, due, pr] of [['Send Elite Home the weekly update', d(1), 'high'], ['Review frontend build with QA', d(3), 'medium'], ['Prepare CMS demo agenda', d(-1), 'medium']])
      await run('INSERT INTO todos(user_id,project_id,title,due_date,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', ctx.user.id, pid, t, due, pr, now, now);
    // v1.4: task types, assignees, a checklist and a comment
    const types = new Map((await all('SELECT id,name FROM task_types')).map((t) => [t.name, t.id]));
    for (const t of await all('SELECT id,name FROM tasks WHERE project_id=?', pid)) {
      const ty = /design|ui-?ux|prototype/i.test(t.name) ? 'Design' : /testing/i.test(t.name) ? 'Review' : /kick ?off|meeting/i.test(t.name) ? 'Meeting' : /content|data/i.test(t.name) ? 'Content' : /frontend|backend|cms|dashboard/i.test(t.name) ? 'Feature' : 'Task';
      await run('UPDATE tasks SET type_id=? WHERE id=?', types.get(ty) ?? null, t.id);
      await run('INSERT INTO task_assignees(task_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING', t.id, ctx.user.id); }
    const fe = tasks.find((t) => /frontend/i.test(t.name)) || tasks[0];
    if (fe) { for (const [i, [txt, dn]] of [['Responsive header and navigation', 1], ['Property cards grid', 1], ['Enquiry form validation', 0], ['Cross-browser check', 0]].entries())
        await run('INSERT INTO checklist_items(task_id,text,done,sort_order) VALUES(?,?,?,?)', fe.id, txt, dn, i + 1);
      await run('INSERT INTO comments(project_id,task_id,user_id,body,mentions,created_at) VALUES(?,?,?,?,?,?)', pid, fe.id, ctx.user.id, 'Header and cards are merged. Enquiry form validation is next.', '[]', now); }
    // v1.4: what the client sees — milestones with deliverables, a client action, and one published update
    const ph = await all('SELECT * FROM phases WHERE project_id=? ORDER BY sort_order,id', pid);
    const dep = (n) => depts.get(n) ?? null; const mk = async (o) => (await run(`INSERT INTO client_items(project_id,kind,name,description,milestone_id,phase_id,department_id,status,progress,committed_date,agreed_date,actual_date,sort_order,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, pid, o.kind, o.name, o.description || null, o.milestone_id || null, o.phase_id || null, o.department_id || null, o.status, o.progress ?? 0, o.committed || null, o.agreed || o.committed || null, o.actual || null, o.sort || 0, ctx.user.id)).id;
    const link = async (item, re) => { for (const t of tasks.filter((x) => re.test(x.name))) await run('INSERT INTO client_item_tasks(item_id,task_id,counts) VALUES(?,?,1) ON CONFLICT DO NOTHING', item, t.id); };
    let firstMs = null;
    for (const [i, p0] of ph.slice(0, 3).entries()) {
      const pt = tasks.filter((t) => t.phase_id === p0.id); const end = pt.map((t) => t.planned_end).filter(Boolean).sort().pop() || null; const doneAll = pt.length && pt.every((t) => t.actual_end);
      const ms = await mk({ kind: 'milestone', name: `${p0.name}${p0.subtitle ? ' – ' + p0.subtitle : ''} delivered`, phase_id: p0.id, status: doneAll ? 'completed' : i === 0 ? 'in_progress' : 'not_started', progress: doneAll ? 1 : i === 0 ? 0.5 : 0, committed: end, actual: doneAll ? end : null, sort: i * 10 });
      for (const t of pt) await run('INSERT INTO client_item_tasks(item_id,task_id,counts) VALUES(?,?,1) ON CONFLICT DO NOTHING', ms, t.id);
      if (!firstMs) firstMs = ms;
    }
    if (firstMs) {
      const d1 = await mk({ kind: 'deliverable', name: 'UI/UX design – all pages', milestone_id: firstMs, department_id: dep('UI/UX Design'), status: 'awaiting_client', progress: 0.9, committed: d(-3), agreed: d(4), sort: 1 }); await link(d1, /ui-?ux|design/i);
      await run("INSERT INTO date_history(project_id,entity,entity_id,field,old_value,new_value,reason,agreed_by,user_id,created_at) VALUES(?,'client_item',?,'agreed_date',?,?,?,?,?,?)", pid, d1, d(-3), d(4), 'Client requested an extra review round on the home page', 'Ahmed Samir, by email', ctx.user.id, now);
      const d2 = await mk({ kind: 'deliverable', name: 'Static website on staging', milestone_id: firstMs, department_id: dep('Frontend Development'), status: 'in_progress', progress: 0.4, committed: d(12), sort: 2 }); await link(d2, /frontend/i);
    }
    await mk({ kind: 'request', name: 'Final property price list and availability', description: 'Needed to load the CMS with real data.', status: 'open', committed: d(-2), agreed: d(3), sort: 1 });
    const proj = await get('SELECT * FROM projects WHERE id=?', pid);
    if (firstMs) { const uid = await createUpdate(ctx.user, proj, { kind: 'item', item_id: firstMs }); await approveUpdate(ctx.user, proj, await get('SELECT * FROM client_updates WHERE id=?', uid), { publish: 'now' }); }
    await run('UPDATE projects SET client_progress=0.35 WHERE id=?', pid);
    const pu = await createUpdate(ctx.user, proj, { kind: 'progress', progress: 0.35 }); await approveUpdate(ctx.user, proj, await get('SELECT * FROM client_updates WHERE id=?', pu), { publish: 'now' });
    return { project_id: pid, client_id: client.id, tasks: tasks.length };
  });
});
