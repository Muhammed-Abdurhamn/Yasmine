import { useState, useEffect } from 'react';
import { useApp, useLoad, Modal, Field, Empty, Icon, act, fmt, initials, HEALTH } from '../ui.jsx';
import { get, post, patch, put, del, upload } from '../api.js';

const ROLES = { super_admin: ['Super Admin', 'Full system access, user management and settings'], project_manager: ['Project Manager', 'Manages assigned projects and their meeting minutes; sees all projects'], internal_viewer: ['Internal Viewer', 'Read-only access to projects they are added to (finalized minutes only)'] };

// ---------------- Users ----------------
export function Users() {
  const { user, reloadLists } = useApp(); const d = useLoad(() => get('/api/users'), []); const [m, setM] = useState(null); const [q, setQ] = useState('');
  const rows = (d.data || []).filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()));
  return <div className="page">
    <div className="page-head"><div><h1>User Management</h1><p>Internal accounts and roles. Clients never get accounts — they use secure read-only project links.</p></div><button className="btn primary right" onClick={() => setM({})}><Icon n="plus" s={16} /> New user</button></div>
    <div className="grid g3" style={{ marginBottom: 16 }}>{Object.entries(ROLES).map(([k, [l, desc]]) => <div key={k} className="card card-b"><div className="row"><b>{l}</b><span className="chip plain right" style={{ '--c': 'var(--accent)' }}>{(d.data || []).filter((u) => u.role === k && u.active).length}</span></div><div className="small muted" style={{ marginTop: 4 }}>{desc}</div></div>)}</div>
    <div className="filters"><input type="search" placeholder="Search name or email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" /></div>
    <div className="card scroll-x"><table className="t"><thead><tr><th>User</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>
      {rows.map((u) => <tr key={u.id} className="hover" onClick={() => setM(u)}><td><div className="row"><span className="avatar" style={{ width: 30, height: 30, fontSize: 12, opacity: u.active ? 1 : 0.4 }}>{initials(u.name)}</span><div><b>{u.name}</b>{u.id === user.id && <span className="small muted"> (you)</span>}<div className="small muted">{u.email}</div></div></div></td>
        <td>{ROLES[u.role][0]}</td><td><span className="chip" style={{ '--c': u.active ? 'var(--green)' : 'var(--grey)' }}>{u.active ? 'Active' : 'Deactivated'}</span></td><td><button className="btn sm">Edit</button></td></tr>)}
    </tbody></table>{d.data && !rows.length && <Empty>No users found.</Empty>}</div>
    {m && <UserForm u={m} self={m.id === user.id} onClose={() => setM(null)} onSaved={() => { d.reload(); reloadLists(); }} />}
  </div>;
}
function UserForm({ u, self, onClose, onSaved }) {
  const isNew = !u.id; const [f, setF] = useState({ name: u.name || '', email: u.email || '', role: u.role || 'project_manager', active: u.active ?? true, password: '' }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const body = isNew ? f : { name: f.name, role: f.role, active: f.active, ...(f.password ? { password: f.password } : {}) }; const r = await act(() => (isNew ? post('/api/users', body) : patch(`/api/users/${u.id}`, body)), isNew ? 'User created' : 'User updated'); if (r) { onSaved(); onClose(); } };
  return <Modal title={isNew ? 'New user' : `Edit ${u.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name || !f.email || (isNew && f.password.length < 10) || (f.password && f.password.length < 10)}>Save</button></>}>
    <div className="col"><div className="grid g2"><Field label="Full name"><input type="text" value={f.name} onChange={s('name')} autoFocus /></Field><Field label="Email"><input type="email" value={f.email} onChange={s('email')} disabled={!isNew} /></Field></div>
      <Field label="Role"><div className="col gap-s">{Object.entries(ROLES).map(([k, [l, desc]]) => <label key={k} className="panel" style={{ display: 'flex', gap: 10, padding: 10, cursor: self ? 'not-allowed' : 'pointer', borderColor: f.role === k ? 'var(--accent)' : undefined }}><input type="radio" name="role" checked={f.role === k} disabled={self && k !== 'super_admin'} onChange={() => setF({ ...f, role: k })} /><div><b style={{ color: 'var(--text)' }}>{l}</b><div className="small muted" style={{ fontWeight: 400 }}>{desc}</div></div></label>)}</div></Field>
      <Field label={isNew ? 'Initial password' : 'Reset password'} hint={isNew ? 'At least 10 characters — share it securely; the user can change it from their menu' : 'Leave empty to keep the current password'}><input type="password" value={f.password} onChange={s('password')} autoComplete="new-password" /></Field>
      {!isNew && <label className="check"><input type="checkbox" checked={f.active} disabled={self} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Account active {self && <span className="small muted">(you cannot deactivate yourself)</span>}</label>}</div></Modal>;
}

// ---------------- Settings ----------------
const STABS = [['statuses', 'Statuses'], ['calendars', 'Working calendars'], ['health', 'Health rules'], ['templates', 'Templates']];
export function Settings() {
  const [tab, setTab] = useState('statuses');
  return <div className="page"><div className="page-head"><div><h1>Settings</h1><p>Configuration used consistently across the portal, Gantt, reports and client links.</p></div></div>
    <nav className="tabs">{STABS.map(([k, l]) => <a key={k} href="#" className={tab === k ? 'on' : ''} onClick={(e) => { e.preventDefault(); setTab(k); }}>{l}</a>)}</nav>
    {tab === 'statuses' && <Statuses />}{tab === 'calendars' && <Calendars />}{tab === 'health' && <Health />}{tab === 'templates' && <Templates />}</div>;
}

const CATS = { not_started: 'Not started', active: 'Active / in progress', on_hold: 'On hold', done: 'Done (counts as 100%)', cancelled: 'Cancelled' };
function Statuses() {
  const { statuses, reloadLists } = useApp(); const [scope, setScope] = useState('task'); const [n, setN] = useState({ name: '', color: '#8B5CF6', category: 'active' });
  const list = statuses.filter((s) => s.scope === scope);
  const run = async (fn, ok) => { if ((await act(fn, ok)) !== undefined) reloadLists(); };
  const move = (i, dir) => { const ids = list.map((s) => s.id); const j = i + dir; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; run(() => post('/api/statuses/reorder', { ids })); };
  return <div className="grid g-side"><div className="card"><div className="card-h"><h2>Statuses</h2><div className="seg right">{['project', 'phase', 'milestone', 'task'].map((k) => <button key={k} className={scope === k ? 'on' : ''} onClick={() => setScope(k)} style={{ textTransform: 'capitalize' }}>{k}</button>)}</div></div>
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
