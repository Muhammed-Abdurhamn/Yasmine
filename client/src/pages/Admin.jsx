import { useState, useEffect } from 'react';
import { useApp, useLoad, Modal, Field, Empty, Icon, act, fmt, fmtDT, toast, initials, HEALTH } from '../ui.jsx';
import { get, post, patch, put, del, upload } from '../api.js';
import { CustomFieldsManager } from './ProjectDetail.jsx';
import { InviteModal, InviteLink } from './People.jsx';

const ROLES = { super_admin: ['Super Admin', 'Full access, users and settings; approves client updates'], project_manager: ['Project Manager', 'Manages assigned projects; sees all projects. Can be given the right to approve client updates'],
  team_member: ['Team Member', 'Works on tasks in projects they are added to or assigned in: edit tasks, checklists, comments, messages'], internal_viewer: ['Internal Viewer', 'Read-only access to projects they are added to (finalized minutes only)'],
  guest: ['Guest', 'External collaborator (freelancer, partner): sees projects they are added to and can comment; never edits'] };

// ---------------- Users ----------------
export function Users() {
  const { user, reloadLists } = useApp(); const d = useLoad(() => get('/api/users'), []); const [m, setM] = useState(null); const [q, setQ] = useState(''); const [inv, setInv] = useState(false); const [link, setLink] = useState(null);
  const rows = (d.data || []).filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()));
  return <div className="page">
    <div className="page-head"><div><h1>User Management</h1><p>Internal accounts and roles. Invite people by link so they choose their own password. Clients never get accounts — they use secure read-only project links.</p></div>
      <div className="row right"><button className="btn" onClick={() => setM({})}><Icon n="plus" s={16} /> Add with password</button><button className="btn primary" onClick={() => setInv(true)}><Icon n="send" s={16} /> Invite user</button></div></div>
    <div className="grid g5" style={{ marginBottom: 16 }}>{Object.entries(ROLES).map(([k, [l, desc]]) => <div key={k} className="card card-b"><div className="row"><b>{l}</b><span className="chip plain right" style={{ '--c': 'var(--accent)' }}>{(d.data || []).filter((u) => u.role === k && u.active).length}</span></div><div className="small muted" style={{ marginTop: 4 }}>{desc}</div></div>)}</div>
    <div className="filters"><input type="search" placeholder="Search name or email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" /></div>
    <div className="card scroll-x"><table className="t"><thead><tr><th>User</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>
      {rows.map((u) => <tr key={u.id} className="hover" onClick={() => setM(u)}><td><div className="row"><span className="avatar" style={{ width: 30, height: 30, fontSize: 12, opacity: u.active ? 1 : 0.4 }}>{initials(u.name)}</span><div><b>{u.name}</b>{u.id === user.id && <span className="small muted"> (you)</span>}<div className="small muted">{u.email}</div></div></div></td>
        <td>{ROLES[u.role]?.[0]}{u.role === 'project_manager' && u.can_approve && <span className="chip plain" style={{ '--c': 'var(--green)', marginLeft: 6 }}>Approver</span>}</td><td>{!u.active ? <span className="chip" style={{ '--c': 'var(--grey)' }}>Deactivated</span> : u.pending ? <span className="chip" style={{ '--c': 'var(--amber)' }} title={u.invite_expires ? `Link valid until ${fmtDT(u.invite_expires)}` : 'Link expired or revoked'}>Invited{u.invite_expires && u.invite_expires < new Date().toISOString() ? ' · link expired' : ''}</span> : <span className="chip" style={{ '--c': 'var(--green)' }}>Active</span>}</td>
        <td className="nowrap">{u.pending && u.active && <button className="btn sm" onClick={async (e) => { e.stopPropagation(); const r = await act(() => post(`/api/users/${u.id}/invite`)); if (r) { setLink({ r, u }); d.reload(); } }}>New link</button>} <button className="btn sm">Edit</button></td></tr>)}
    </tbody></table>{d.data && !rows.length && <Empty>No users found.</Empty>}</div>
    {m && <UserForm u={m} self={m.id === user.id} onClose={() => setM(null)} onSaved={() => { d.reload(); reloadLists(); }} onLink={(r) => { setM(null); setLink({ r, u: m }); d.reload(); }} />}
    {inv && <InviteModal onClose={() => setInv(false)} onDone={() => d.reload()} />}
    {link && <InviteLink r={link.r} email={link.u.email} name={link.u.name} onClose={() => setLink(null)} />}
  </div>;
}
function UserForm({ u, self, onClose, onSaved, onLink }) {
  const { departments } = useApp();
  const isNew = !u.id; const [f, setF] = useState({ name: u.name || '', email: u.email || '', role: u.role || 'project_manager', active: u.active ?? true, password: '', department_id: u.department_id || '', can_approve: !!u.can_approve && u.role !== 'super_admin' }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const body = isNew ? { ...f, department_id: f.department_id || null } : { name: f.name, role: f.role, active: f.active, department_id: f.department_id || null, can_approve: f.can_approve, ...(f.password ? { password: f.password } : {}) }; const r = await act(() => (isNew ? post('/api/users', body) : patch(`/api/users/${u.id}`, body)), isNew ? 'User created' : 'User updated'); if (r) { onSaved(); onClose(); } };
  return <Modal title={isNew ? 'New user' : `Edit ${u.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name || !f.email || (isNew && f.password.length < 10) || (f.password && f.password.length < 10)}>Save</button></>}>
    <div className="col"><div className="grid g2"><Field label="Full name"><input type="text" value={f.name} onChange={s('name')} autoFocus /></Field><Field label="Email"><input type="email" value={f.email} onChange={s('email')} disabled={!isNew} /></Field></div>
      <Field label="Department" hint="New tasks owned by this person default to this department (what clients see)"><select value={f.department_id} onChange={s('department_id')}><option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      <Field label="Role"><div className="col gap-s">{Object.entries(ROLES).map(([k, [l, desc]]) => <label key={k} className="panel" style={{ display: 'flex', gap: 10, padding: 10, cursor: self ? 'not-allowed' : 'pointer', borderColor: f.role === k ? 'var(--accent)' : undefined }}><input type="radio" name="role" checked={f.role === k} disabled={self && k !== 'super_admin'} onChange={() => setF({ ...f, role: k })} /><div><b style={{ color: 'var(--text)' }}>{l}</b><div className="small muted" style={{ fontWeight: 400 }}>{desc}</div></div></label>)}</div></Field>
      {f.role === 'project_manager' && <label className="check"><input type="checkbox" checked={f.can_approve} onChange={(e) => setF({ ...f, can_approve: e.target.checked })} /> Can approve and publish client updates (including their own)</label>}
      <Field label={isNew ? 'Initial password' : 'Reset password'} hint={isNew ? 'At least 10 characters — share it securely; the user can change it from their menu' : 'Leave empty to keep the current password'}><input type="password" value={f.password} onChange={s('password')} autoComplete="new-password" /></Field>
      {!isNew && !self && f.active && <div className="row small"><span className="muted">{u.pending ? 'Has not joined yet.' : 'Forgot their password?'}</span><button type="button" className="btn sm" onClick={async () => { const r = await act(() => post(`/api/users/${u.id}/invite`)); if (r) onLink(r); }}>{u.pending ? 'New invitation link' : 'Create a password-reset link'}</button></div>}
      {!isNew && <label className="check"><input type="checkbox" checked={f.active} disabled={self} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Account active {self && <span className="small muted">(you cannot deactivate yourself)</span>}</label>}</div></Modal>;
}

// ---------------- Settings ----------------
const STABS = [['statuses', 'Statuses'], ['types', 'Task types'], ['departments', 'Departments'], ['fields', 'Custom fields'], ['calendars', 'Working calendars'], ['health', 'Health rules'], ['templates', 'Templates'], ['system', 'Jobs & storage'], ['sample', 'Sample data']];
export function Settings() {
  const [tab, setTab] = useState('statuses');
  return <div className="page"><div className="page-head"><div><h1>Settings</h1><p>Configuration used consistently across the portal, Gantt, reports and client links.</p></div></div>
    <nav className="tabs">{STABS.map(([k, l]) => <a key={k} href="#" className={tab === k ? 'on' : ''} onClick={(e) => { e.preventDefault(); setTab(k); }}>{l}</a>)}</nav>
    {tab === 'statuses' && <Statuses />}{tab === 'departments' && <Departments />}{tab === 'fields' && <div className="card card-b"><h2 style={{ marginTop: 0 }}>Workspace custom fields</h2><CustomFieldsManager workspace /></div>}{tab === 'sample' && <SampleData />}{tab === 'types' && <TaskTypes />}{tab === 'system' && <SystemTab />}{tab === 'calendars' && <Calendars />}{tab === 'health' && <Health />}{tab === 'templates' && <Templates />}</div>;
}

const CATS = { not_started: 'Not started', active: 'Active / in progress', on_hold: 'On hold', done: 'Done (counts as 100%)', cancelled: 'Cancelled' };
function Statuses() {
  const { statuses, reloadLists } = useApp(); const [scope, setScope] = useState('task'); const [n, setN] = useState({ name: '', color: '#8B5CF6', category: 'active' });
  const list = statuses.filter((s) => s.scope === scope);
  const run = async (fn, ok) => { if ((await act(fn, ok)) !== undefined) reloadLists(); };
  const move = (i, dir) => { const ids = list.map((s) => s.id); const j = i + dir; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; run(() => post('/api/statuses/reorder', { ids })); };
  return <div className="grid g-side"><div className="card"><div className="card-h"><h2>Statuses</h2><div className="seg right">{['project', 'phase', 'task'].map((k) => <button key={k} className={scope === k ? 'on' : ''} onClick={() => setScope(k)} style={{ textTransform: 'capitalize' }}>{k}</button>)}</div></div>
    <div className="scroll-x"><table className="t"><thead><tr><th>Order</th><th>Colour</th><th>Name</th><th>Category</th><th>Default</th><th /></tr></thead><tbody>
      {list.map((s, i) => <tr key={s.id}><td className="nowrap"><button className="btn icon sm ghost" onClick={() => move(i, -1)} aria-label="Move up"><Icon n="up" s={14} /></button><button className="btn icon sm ghost" onClick={() => move(i, 1)} aria-label="Move down"><Icon n="down" s={14} /></button></td>
        <td><input type="color" value={s.color} onChange={(e) => run(() => patch(`/api/statuses/${s.id}`, { color: e.target.value }))} aria-label={`Colour for ${s.name}`} style={{ width: 40, height: 30, border: 0, background: 'none', padding: 0, cursor: 'pointer' }} /></td>
        <td><input type="text" defaultValue={s.name} key={s.name} onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && run(() => patch(`/api/statuses/${s.id}`, { name: e.target.value }), 'Renamed')} aria-label="Status name" style={{ maxWidth: 220 }} /></td>
        <td><select value={s.category} onChange={(e) => run(() => patch(`/api/statuses/${s.id}`, { category: e.target.value }))} style={{ width: 200 }} aria-label="Category">{Object.entries(CATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
        <td><input type="radio" name={`def-${scope}`} checked={s.is_default} onChange={() => run(() => patch(`/api/statuses/${s.id}`, { is_default: true }), 'Default updated')} aria-label="Default status" /></td>
        <td><button className="btn icon sm ghost danger" onClick={() => confirm(`Delete status “${s.name}”?`) && run(() => del(`/api/statuses/${s.id}`), 'Status deleted')} aria-label="Delete"><Icon n="trash" s={15} /></button></td></tr>)}
    </tbody></table></div>
    <div className="card-b row wrap" style={{ borderTop: '1px solid var(--line-2)' }}><input type="color" value={n.color} onChange={(e) => setN({ ...n, color: e.target.value })} aria-label="New status colour" style={{ width: 40, height: 34, border: 0, background: 'none', padding: 0 }} />
      <input type="text" placeholder={`New ${scope} status name`} value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} style={{ width: 240 }} aria-label="New status name" />
      <select value={n.category} onChange={(e) => setN({ ...n, category: e.target.value })} style={{ width: 210 }} aria-label="New status category">{Object.entries(CATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <button className="btn primary" disabled={!n.name.trim()} onClick={async () => { if ((await act(() => post('/api/statuses', { ...n, scope }), 'Status added')) !== undefined) { setN({ ...n, name: '' }); reloadLists(); } }}><Icon n="plus" s={15} /> Add status</button></div></div>
    <div className="card card-b col small"><h3>How statuses work</h3><p className="soft" style={{ margin: 0 }}>Statuses are set by your team and shown with their colour everywhere — tables, Gantt bars, dashboard and (when allowed) client links.</p>
      <p className="soft" style={{ margin: 0 }}>Each status belongs to a <b>category</b>. The category drives calculations: a “Done” status counts the item as 100% complete; “Cancelled” removes it from overdue alerts.</p>
      <p className="soft" style={{ margin: 0 }}><b>Health</b> (on track, at risk, delayed) is separate and always calculated from the schedule — see Health rules.</p>
      <p className="soft" style={{ margin: 0 }}>A status that is in use cannot be deleted; reassign those items first.</p></div></div>;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function Calendars() {
  const { calendars, reloadLists } = useApp(); const [m, setM] = useState(null);
  return <div className="card"><div className="card-h"><h2>Working calendars</h2><span className="small muted">Weekends and public holidays are skipped when durations and planned progress are calculated.</span><button className="btn sm primary right" onClick={() => setM({ name: '', weekend: [5, 6], holidays: [] })}><Icon n="plus" s={14} /> New calendar</button></div>
    <table className="t"><thead><tr><th>Calendar</th><th>Days off</th><th>Holidays</th><th /></tr></thead><tbody>{calendars.map((c) => <tr key={c.id} className="hover" onClick={() => setM(c)}><td><b>{c.name}</b>{c.is_default && <span className="chip plain" style={{ '--c': 'var(--accent)', marginLeft: 8 }}>Default</span>}</td><td>{c.weekend.map((d) => DAYS[d]).join(', ') || 'None'}</td><td className="small">{c.holidays.length ? `${c.holidays.length} date(s) · next ${fmt(c.holidays.filter((h) => h >= new Date().toISOString().slice(0, 10)).sort()[0])}` : '—'}</td><td><button className="btn sm">Edit</button></td></tr>)}</tbody></table>
    {m && <CalendarForm c={m} onClose={() => setM(null)} onSaved={reloadLists} />}</div>;
}
function CalendarForm({ c, onClose, onSaved }) {
  const [f, setF] = useState({ name: c.name, weekend: [...c.weekend], holidays: [...c.holidays].sort() }); const [h, setH] = useState('');
  const save = async () => { const r = await act(() => (c.id ? patch(`/api/calendars/${c.id}`, f) : post('/api/calendars', f)), 'Calendar saved'); if (r) { onSaved(); onClose(); } };
  return <Modal title={c.id ? 'Edit calendar' : 'New calendar'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name}>Save</button></>}>
    <div className="col gap-l"><Field label="Name"><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
      <Field label="Days off each week"><div className="row wrap">{DAYS.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={f.weekend.includes(i)} onChange={(e) => setF({ ...f, weekend: e.target.checked ? [...f.weekend, i] : f.weekend.filter((x) => x !== i) })} />{d}</label>)}</div></Field>
      <Field label="Public holidays"><div className="row"><input type="date" value={h} onChange={(e) => setH(e.target.value)} style={{ width: 180 }} /><button className="btn" disabled={!h || f.holidays.includes(h)} onClick={() => { setF({ ...f, holidays: [...f.holidays, h].sort() }); setH(''); }}>Add</button></div>
        <div className="chips" style={{ marginTop: 8 }}>{f.holidays.map((x) => <span key={x} className="tag">{fmt(x)}<button onClick={() => setF({ ...f, holidays: f.holidays.filter((y) => y !== x) })} aria-label={`Remove ${x}`}><Icon n="x" s={12} /></button></span>)}{!f.holidays.length && <span className="small muted">No holidays.</span>}</div></Field>
      {c.id && <div className="alert small">Changing a calendar affects the working-day maths of every project that uses it. Existing planned dates are kept; use “Recalculate schedule” on a project to re-apply dependencies.</div>}</div></Modal>;
}

function Health() {
  const d = useLoad(() => get('/api/settings'), []); const [t, setT] = useState(null);
  useEffect(() => { if (d.data) setT({ atRisk: Math.round(d.data.thresholds.atRisk * 100), delayed: Math.round(d.data.thresholds.delayed * 100) }); }, [d.data]);
  if (!t) return null;
  const save = () => act(() => put('/api/settings', { thresholds: { atRisk: t.atRisk / 100, delayed: t.delayed / 100 } }), 'Health rules saved');
  return <div className="grid g2"><div className="card"><div className="card-h"><h2>Health thresholds</h2></div><div className="card-b col gap-l">
    <p className="soft" style={{ margin: 0 }}>Health compares <b>actual progress</b> (recorded by the team) with <b>planned progress</b> (working days elapsed ÷ planned working days, as of the project’s status date).</p>
    <Field label={`“At risk” when actual is behind plan by at least ${t.atRisk} points`}><input type="range" min="1" max="60" value={t.atRisk} onChange={(e) => setT({ ...t, atRisk: Math.min(Number(e.target.value), t.delayed - 1) })} /></Field>
    <Field label={`“Delayed” when behind by at least ${t.delayed} points — or past the planned end date`}><input type="range" min="2" max="100" value={t.delayed} onChange={(e) => setT({ ...t, delayed: Math.max(Number(e.target.value), t.atRisk + 1) })} /></Field>
    <div><button className="btn primary" onClick={save}>Save rules</button></div></div></div>
    <div className="card card-b col small"><h3>Health states</h3>{Object.entries(HEALTH).map(([k, v]) => <div key={k} className="row"><span className="chip" style={{ '--c': v.color, width: 110 }}>{v.label}</span><span className="soft">{{ on_track: 'Progress is in line with the plan.', at_risk: `Behind plan by ${t.atRisk}–${t.delayed - 1} points.`, delayed: `Behind by ${t.delayed}+ points, or not finished by the planned end.`, on_hold: 'The item has an “On hold” category status.', completed: 'Actual progress is 100% or a “Done” status.', not_started: 'Planned start is still in the future.', cancelled: 'The item has a “Cancelled” category status.' }[k]}</span></div>)}</div></div>;
}

const PH = ['client_short', 'meeting_no', 'date_long', 'title', 'subtitle', 'client', 'client_code', 'project', 'date', 'time', 'location', 'attendees', 'revision', 'status', 'status_note', 'prepared_by', 'generated']; const BLK = ['minutes', 'attendees_list', 'agenda', 'decisions', 'action_items', 'notes'];
function Templates() {
  const x = useLoad(() => get('/api/excel-templates'), []); const m = useLoad(() => get('/api/mom-templates'), []);
  const upX = async (file) => { if (file && (await act(() => upload(`/api/excel-templates?name=${encodeURIComponent(file.name.replace(/\.xlsx$/i, ''))}`, file), 'Default Excel template replaced'))) x.reload(); };
  const upM = async (file) => { if (file && (await act(() => upload(`/api/mom-templates?name=${encodeURIComponent(file.name.replace(/\.docx$/i, ''))}`, file), 'MoM template uploaded and activated'))) m.reload(); };
  const active = (m.data || []).find((t) => t.is_active);
  return <div className="grid g2">
    <div className="card"><div className="card-h"><span className="ic"><Icon n="excel" s={16} /></span><h2>Excel timeline template</h2><label className="btn sm right"><input type="file" accept=".xlsx" hidden onChange={(e) => upX(e.target.files[0])} /><Icon n="upload" s={14} /> Replace default…</label></div><div className="card-b col small">
      <p className="soft" style={{ margin: 0 }}>New and duplicated projects export through this workbook: its sheets, column widths, fonts, colours, merged cells, conditional formatting, formulas and Gantt grid are kept — only project data is filled in. Imported projects keep their own workbook.</p>
      {(x.data || []).map((t) => <div key={t.id} className="row panel" style={{ padding: 10 }}><Icon n="excel" s={15} /><b>{t.name}</b>{t.is_default && <span className="chip plain" style={{ '--c': 'var(--green)' }}>In use</span>}<span className="right muted">{fmt(t.created_at)}</span></div>)}
      <div className="alert small">A replacement must have the same layout as the reference workbook (sheet “GANTT Chart”, task rows from row 7). A differently structured workbook needs a new template mapping.</div></div></div>
    <div className="card"><div className="card-h"><span className="ic"><Icon n="mom" s={16} /></span><h2>Meeting-minutes Word template</h2><label className="btn sm right"><input type="file" accept=".docx" hidden onChange={(e) => upM(e.target.files[0])} /><Icon n="upload" s={14} /> Upload .docx…</label></div><div className="card-b col small">
      <p className="soft" style={{ margin: 0 }}>Word and PDF downloads of minutes are generated from the active template. Your header, footer, logo and styles are kept; placeholders are replaced.</p>
      <div className="rev-list">{[{ id: 0, name: 'Trendlix house template (built-in)', builtin: true, is_active: !active }, ...(m.data || [])].map((t) => <div key={t.id} className="row panel" style={{ padding: 10, marginBottom: 6 }}><Icon n="mom" s={15} /><b>{t.name}</b>{t.is_active && <span className="chip plain" style={{ '--c': 'var(--green)' }}>Active</span>}
        <span className="row right gap-s">{!t.is_active && <button className="btn sm" onClick={async () => { await act(() => post(`/api/mom-templates/${t.id}/activate`), 'Template activated'); m.reload(); }}>Use</button>}<a className="btn sm" href={`/api/mom-templates/${t.builtin ? 'builtin' : t.id}/download`}><Icon n="dl" s={13} /></a>
          {!t.builtin && <button className="btn icon sm ghost danger" aria-label="Delete template" onClick={async () => { if (confirm(`Delete “${t.name}”?`)) { await act(() => del(`/api/mom-templates/${t.id}`)); m.reload(); } }}><Icon n="trash" s={14} /></button>}</span></div>)}</div>
      <div><b>Text placeholders</b><div className="chips" style={{ marginTop: 6 }}>{PH.map((p) => <code key={p} className="tag">{`{{${p}}}`}</code>)}</div></div>
      <div><b>Block placeholders</b> <span className="muted">(put each on its own line)</span><div className="chips" style={{ marginTop: 6 }}>{BLK.map((p) => <code key={p} className="tag">{`{{${p}}}`}</code>)}</div></div>
      <div><b>Optional lines</b> — add <code className="tag">{`{{?key}}`}</code> anywhere in a paragraph to show it only when that field or block has content (e.g. <code>{`{{?decisions}}Decisions:`}</code>).</div>
      <span className="muted">The built-in template reproduces the Trendlix minutes format: logo and date, “‹Client code› Minutes of Meeting “N””, Attendees, Key points discussed. Download it, adjust it in Word and upload it to make changes.</span></div></div>
  </div>;
}

// ---------------- Departments ----------------
function Departments() {
  const { departments, reloadLists } = useApp(); const [n, setN] = useState({ name: '', client_label: '' });
  const run = async (fn, ok) => { if ((await act(fn, ok)) !== undefined) reloadLists(); };
  return <div className="grid g-side"><div className="card"><div className="card-h"><h2>Departments</h2></div><table className="t"><thead><tr><th>Department</th><th>Client sees</th><th>People</th><th>Active</th><th /></tr></thead><tbody>
    {departments.map((d) => <tr key={d.id}><td><input type="text" defaultValue={d.name} key={d.name} onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && run(() => patch(`/api/departments/${d.id}`, { name: e.target.value }), 'Renamed')} aria-label="Department name" /></td>
      <td><input type="text" defaultValue={d.client_label || ''} key={`c${d.client_label}`} placeholder={d.name} onBlur={(e) => e.target.value !== (d.client_label || '') && run(() => patch(`/api/departments/${d.id}`, { client_label: e.target.value }), 'Saved')} aria-label="Name shown to clients" /></td>
      <td className="mono">{d.user_count}</td><td><input type="checkbox" checked={d.active} onChange={(e) => run(() => patch(`/api/departments/${d.id}`, { active: e.target.checked }))} aria-label="Active" /></td>
      <td><button className="btn icon sm ghost danger" onClick={() => confirm(`Delete “${d.name}”?`) && run(() => del(`/api/departments/${d.id}`), 'Department deleted')} aria-label="Delete"><Icon n="trash" s={15} /></button></td></tr>)}</tbody></table>
    <div className="card-b row wrap" style={{ borderTop: '1px solid var(--line-2)' }}><input type="text" placeholder="New department" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} style={{ width: 220 }} /><input type="text" placeholder="Name shown to clients (optional)" value={n.client_label} onChange={(e) => setN({ ...n, client_label: e.target.value })} style={{ width: 260 }} />
      <button className="btn primary" disabled={!n.name.trim()} onClick={async () => { if ((await act(() => post('/api/departments', n), 'Department added')) !== undefined) { setN({ name: '', client_label: '' }); reloadLists(); } }}><Icon n="plus" s={15} /> Add</button></div></div>
    <div className="card card-b col small"><h3>Owner vs department</h3><p className="soft" style={{ margin: 0 }}>Each task has an <b>owner</b> (the team member doing it) and a <b>department</b>. Your team sees both. Clients only ever see the department — or the “client sees” name you set here, e.g. “Design team”.</p>
      <p className="soft" style={{ margin: 0 }}>Give each user a department under User Management: their new tasks default to it.</p></div></div>;
}

// ---------------- Sample data ----------------
function SampleData() {
  const [busy, setBusy] = useState(false); const [res, setRes] = useState(null);
  return <div className="card card-b col" style={{ maxWidth: 720 }}><h2 style={{ marginTop: 0 }}>Load the Elite Home sample project</h2>
    <p className="soft" style={{ margin: 0 }}>Creates the client <b>Elite Home</b> and imports the project from the reference timeline workbook (Elite Home Website – Custom Coding: 3 phases, 12 tasks with real planned and actual dates). It also adds a folder, subtasks, departments, three custom fields, a client update, a kick-off meeting with minutes, and a pinned note and to-dos for you — so every screen can be tested. Nothing existing is changed; you can archive the sample project afterwards.</p>
    <div><button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); const r = await act(() => post('/api/admin/sample-data'), 'Sample project created'); setBusy(false); if (r) setRes(r); }}>{busy ? 'Loading…' : 'Load sample data'}</button></div>
    {res && <div className="alert">Done — <a href={`#/projects/${res.project_id}/structure`}>open the sample project</a> ({res.tasks} tasks imported).</div>}</div>;
}

// ---------------- Task types ----------------
function TaskTypes() {
  const { taskTypes, reloadLists } = useApp(); const [n, setN] = useState({ name: '', color: '#8B5CF6' });
  const run = async (fn, ok) => { if ((await act(fn, ok)) !== undefined) reloadLists(); };
  return <div className="grid g-side"><div className="card"><div className="card-h"><h2>Task types</h2></div><table className="t"><thead><tr><th>Type</th><th>Colour</th><th>Default</th><th /></tr></thead><tbody>
    {taskTypes.map((t) => <tr key={t.id}><td><input type="text" defaultValue={t.name} key={t.name} onBlur={(e) => e.target.value.trim() && e.target.value !== t.name && run(() => patch(`/api/task-types/${t.id}`, { name: e.target.value }), 'Renamed')} aria-label="Type name" /></td>
      <td><input type="color" value={t.color} onChange={(e) => run(() => patch(`/api/task-types/${t.id}`, { color: e.target.value }))} aria-label="Colour" style={{ width: 44, height: 30, padding: 0, border: 0, background: 'none' }} /></td>
      <td><input type="radio" name="dflt" checked={!!t.is_default} onChange={() => run(() => patch(`/api/task-types/${t.id}`, { is_default: true }), 'Default type set')} aria-label="Default" /></td>
      <td>{!t.is_default && <button className="btn icon sm ghost danger" onClick={() => confirm(`Delete “${t.name}”? Tasks of this type keep working without a type.`) && run(() => del(`/api/task-types/${t.id}`), 'Deleted')} aria-label="Delete"><Icon n="trash" s={15} /></button>}</td></tr>)}</tbody></table>
    <div className="card-b row" style={{ borderTop: '1px solid var(--line-2)' }}><input type="text" placeholder="New type, e.g. Research" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} style={{ width: 240 }} /><input type="color" value={n.color} onChange={(e) => setN({ ...n, color: e.target.value })} style={{ width: 44, height: 34, padding: 0, border: 0, background: 'none' }} aria-label="Colour" />
      <button className="btn primary" disabled={!n.name.trim()} onClick={async () => { if ((await act(() => post('/api/task-types', n), 'Type added')) !== undefined) { setN({ name: '', color: '#8B5CF6' }); reloadLists(); } }}><Icon n="plus" s={15} /> Add</button></div></div>
    <div className="card card-b small soft">Task types label work (bug, design, content…) on every view and can be used as a filter on the Board, Calendar and Timeline. New tasks get the default type.</div></div>;
}

// ---------------- Jobs & storage ----------------
function SystemTab() {
  const d = useLoad(() => get('/api/jobs'), []); const x = d.data;
  return <div className="grid g2">
    <div className="card"><div className="card-h"><h2>Background jobs</h2><button className="btn sm right" onClick={async () => { const r = await act(() => post('/api/jobs/run')); if (r) { toast(`Ran ${r.ran} job(s)${r.failed ? `, ${r.failed} failed` : ''}`); d.reload(); } }}>Run due jobs now</button></div>
      <div className="card-b col small"><div className="soft">Scheduled publishing of client updates, due-date and overdue reminders, client-date reminders and recurring tasks run here. On Vercel they run from the app's once-a-minute notification check and from Vercel Cron; on your own server the Node process runs them every minute.</div>
        {x && <div className="row wrap">{Object.entries(x.stats).map(([k, n]) => <span key={k} className="chip plain" style={{ '--c': k === 'failed' ? 'var(--red)' : 'var(--accent)' }}>{k}: {n}</span>)}<span className="chip plain" style={{ '--c': x.cron_secret_set ? 'var(--green)' : 'var(--amber)' }}>CRON_SECRET {x.cron_secret_set ? 'set' : 'not set'}</span></div>}
        <table className="t compact"><thead><tr><th>Job</th><th>State</th><th>Runs at</th><th>Tries</th></tr></thead><tbody>{(x?.recent || []).map((j) => <tr key={j.id}><td>{j.kind}</td><td>{j.state}{j.last_error && <div className="small" style={{ color: 'var(--red)' }}>{j.last_error}</div>}</td><td className="small nowrap">{fmtDT(j.run_at)}</td><td className="mono">{j.attempts}</td></tr>)}</tbody></table></div></div>
    <div className="card"><div className="card-h"><h2>File storage</h2></div><div className="card-b col small">{x && <div>Current driver: <b>{x.storage.driver}</b>{x.storage.direct_upload ? ' · direct browser uploads enabled' : ''}</div>}
      <div className="soft">Files are stored in the database today, so nothing else is needed on Vercel (uploads up to 4 MB). When your server or bucket is ready, set these environment variables and redeploy — existing files keep working:</div>
      <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{`STORAGE_DRIVER=disk   STORAGE_DIR=/var/trendlix/files
# or any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces)
STORAGE_DRIVER=s3  S3_BUCKET=…  S3_REGION=…  S3_ACCESS_KEY_ID=…  S3_SECRET_ACCESS_KEY=…  S3_ENDPOINT=(optional)`}</pre></div></div>
  </div>;
}
