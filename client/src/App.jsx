import { useState, useEffect, useRef } from 'react';
import { AppCtx, useRoute, useLoad, Icon, Logo, Toaster, Modal, Field, go, act, useTheme, initials, fmt } from './ui.jsx';
import { get, post } from './api.js';
import Dashboard from './pages/Dashboard.jsx';
import { Clients, ClientDetail } from './pages/Clients.jsx';
import { Projects } from './pages/Projects.jsx';
import ProjectDetail from './pages/ProjectDetail.jsx';
import GanttPage from './pages/GanttPage.jsx';
import { Meetings, MeetingView } from './pages/Meetings.jsx';
import Notes from './pages/Notes.jsx';
import Reports from './pages/Reports.jsx';
import { Users, Settings } from './pages/Admin.jsx';
import Portal from './pages/Portal.jsx';

const NAV = [['dashboard', 'Dashboard', 'dash'], ['clients', 'Clients', 'clients'], ['projects', 'Projects', 'projects'], ['gantt', 'Timeline & Gantt', 'gantt'], ['meetings', 'Meeting Minutes', 'mom'],
  ['notes', 'Notes & To-Dos', 'notes'], ['reports', 'Reports', 'reports'], ['users', 'User Management', 'users', 'super_admin'], ['settings', 'Settings', 'settings', 'super_admin']];
const ROLE = { super_admin: 'Super Admin', project_manager: 'Project Manager', internal_viewer: 'Internal Viewer' };

function Login({ onDone, theme, toggleTheme }) {
  const [f, setF] = useState({ email: '', password: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await post('/api/auth/login', f); onDone(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return (
    <div className="login"><form className="card" onSubmit={submit}>
      <div className="row"><div className="brand" style={{ padding: 0 }}><div className="brand-mark"><Logo /></div><div><b>Trendlix</b><small>Project Portal</small></div></div>
        <button type="button" className="icon-btn right" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}><Icon n={theme === 'dark' ? 'sun' : 'moon'} /></button></div>
      <h1>Sign in</h1><p className="muted" style={{ margin: '0 0 20px' }}>Plan. Track. Deliver. — internal access for the Trendlix team.</p>
      <div className="col"><label className="f">Email<input type="email" autoFocus required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="username" /></label>
        <label className="f">Password<input type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" /></label>
        {err && <div className="alert err" role="alert">{err}</div>}<button className="btn primary" disabled={busy} style={{ justifyContent: 'center', padding: '10px 14px', marginTop: 4 }}>{busy ? 'Signing in…' : 'Sign in'}</button></div>
    </form></div>
  );
}

// Ctrl/⌘+K search across everything the user may see (own private notes only).
function Palette({ onClose }) {
  const [q, setQ] = useState(''); const [res, setRes] = useState([]); const [sel, setSel] = useState(0);
  useEffect(() => { if (q.trim().length < 2) { setRes([]); return; } const t = setTimeout(() => get(`/api/search?q=${encodeURIComponent(q.trim())}`).then((r) => { setRes(r.results); setSel(0); }).catch(() => {}), 160); return () => clearTimeout(t); }, [q]);
  const open = (r) => { onClose(); location.hash = r.href.replace(/^#/, ''); };
  const key = (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(res.length - 1, s + 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); } if (e.key === 'Enter' && res[sel]) open(res[sel]); if (e.key === 'Escape') onClose(); };
  const KIND = { client: 'Client', project: 'Project', task: 'Task', milestone: 'Milestone', meeting: 'Meeting', note: 'Note', todo: 'To-do' };
  return <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal palette" role="dialog" aria-label="Search">
    <div className="row" style={{ paddingLeft: 16 }}><Icon n="search" /><input type="text" autoFocus placeholder="Search projects, clients, tasks, meetings, your notes…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} aria-label="Search" /><kbd style={{ marginRight: 14 }}>Esc</kbd></div>
    {(res.length > 0 || q.trim().length >= 2) && <div className="res" role="listbox">{res.map((r, i) => <a key={r.type + r.id} href={r.href} className={i === sel ? 'sel' : ''} onClick={(e) => { e.preventDefault(); open(r); }} onMouseEnter={() => setSel(i)} role="option" aria-selected={i === sel}>
      <span className="kind">{KIND[r.type]}</span><span className="ellipsis" style={{ flex: 1 }}><b>{r.title}</b><div className="small muted ellipsis">{r.sub}</div></span></a>)}
      {!res.length && <div className="empty small">No matches.</div>}</div>}
  </div></div>;
}

function Alerts() {
  const [open, setOpen] = useState(false); const d = useLoad(() => get('/api/dashboard?days=7').catch(() => null), []); const ref = useRef(null);
  useEffect(() => { if (!open) return; const h = (e) => !ref.current?.contains(e.target) && setOpen(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [open]);
  const items = [...(d.data?.attention || []).filter((a) => a.overdue), ...(d.data?.milestones || []), ...(d.data?.deadlines || [])].slice(0, 8);
  const n = (d.data?.attention || []).filter((a) => a.overdue).length;
  return <div style={{ position: 'relative' }} ref={ref}><button className="icon-btn" onClick={() => setOpen(!open)} aria-label={`Alerts${n ? `, ${n} overdue` : ''}`} aria-expanded={open}><Icon n="bell" s={19} />{n > 0 && <span className="badge">{n > 99 ? '99+' : n}</span>}</button>
    {open && <div className="menu" style={{ width: 340 }}><div className="small muted" style={{ padding: '6px 10px' }}>Overdue items and deadlines in the next 7 days</div>
      {items.map((r) => <a key={r.task_id + (r.overdue ? 'o' : '')} href={`#/projects/${r.project_id}/structure`} onClick={() => setOpen(false)}><span className="dot" style={{ '--c': r.overdue ? 'var(--red)' : r.kind === 'milestone' ? 'var(--purple)' : 'var(--amber)' }} /><span className="ellipsis" style={{ flex: 1 }}><b>{r.task}</b><div className="small muted ellipsis">{r.project} · {r.overdue ? 'overdue since' : 'due'} {fmt(r.planned_end)}</div></span></a>)}
      {!items.length && <div className="empty small">You’re all caught up.</div>}</div>}</div>;
}

function UserMenu({ me, onLogout, theme, toggleTheme }) {
  const [open, setOpen] = useState(false); const [pw, setPw] = useState(false); const ref = useRef(null);
  useEffect(() => { if (!open) return; const h = (e) => !ref.current?.contains(e.target) && setOpen(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [open]);
  return <div style={{ position: 'relative' }} ref={ref}>
    <button className="user-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu"><span className="avatar">{initials(me.name)}</span><div><b>{me.name}</b><span>{ROLE[me.role]}</span></div><Icon n="down" s={15} /></button>
    {open && <div className="menu" role="menu"><div style={{ padding: '6px 10px 8px' }}><b>{me.name}</b><div className="small muted">{me.email}</div></div><hr />
      <button role="menuitem" onClick={toggleTheme}><Icon n={theme === 'dark' ? 'sun' : 'moon'} s={16} /> {theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
      <button role="menuitem" onClick={() => { setPw(true); setOpen(false); }}><Icon n="key" s={16} /> Change password</button>
      <button role="menuitem" onClick={onLogout}><Icon n="logout" s={16} /> Sign out</button></div>}
    {pw && <ChangePassword onClose={() => setPw(false)} />}</div>;
}
function ChangePassword({ onClose }) {
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const save = async () => { if (f.next !== f.confirm) return act(() => Promise.reject(new Error('The new passwords do not match'))); if (await act(() => post('/api/auth/password', { current: f.current, next: f.next }), 'Password changed')) onClose(); };
  return <Modal title="Change password" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.current || f.next.length < 10}>Change password</button></>}>
    <div className="col"><Field label="Current password"><input type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" /></Field>
      <Field label="New password" hint="At least 10 characters"><input type="password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" /></Field>
      <Field label="Confirm new password"><input type="password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} autoComplete="new-password" /></Field></div></Modal>;
}

function Shell({ theme, toggleTheme }) {
  const r = useRoute(); const me = useLoad(() => get('/api/auth/me').then((d) => d.user).catch(() => null), []);
  const lists = useLoad(() => (me.data ? Promise.all([get('/api/statuses'), get('/api/users/basic'), get('/api/calendars'), get('/api/config').catch(() => ({ pdf: true }))]) : Promise.resolve(null)), [me.data?.id]);
  const [pal, setPal] = useState(false);
  useEffect(() => { const h = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPal(true); } }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  if (me.loading) return <div className="login" />;
  if (!me.data) return <Login onDone={me.reload} theme={theme} toggleTheme={toggleTheme} />;
  const [statuses, users, calendars, config] = lists.data || [[], [], [], { pdf: true, upload_limit_mb: 25 }];
  const ctx = { user: me.data, statuses, users, calendars, config, reloadLists: lists.reload, can: (...roles) => roles.includes(me.data.role), isAdmin: me.data.role === 'super_admin', isPM: me.data.role !== 'internal_viewer', theme };
  const [sec, a, b] = r.parts; let page;
  if (sec === 'clients') page = a ? <ClientDetail id={a} /> : <Clients />;
  else if (sec === 'projects') page = a ? <ProjectDetail id={a} tab={b || 'overview'} /> : <Projects />;
  else if (sec === 'gantt') page = <GanttPage initial={r.query.project} />;
  else if (sec === 'meetings') page = a ? <MeetingView id={a} /> : <Meetings query={r.query} />;
  else if (sec === 'notes') page = <Notes query={r.query} />;
  else if (sec === 'reports') page = <Reports />;
  else if (sec === 'users' && ctx.isAdmin) page = <Users />;
  else if (sec === 'settings' && ctx.isAdmin) page = <Settings />;
  else page = <Dashboard />;
  const logout = async () => { await post('/api/auth/logout'); go('/dashboard'); me.reload(); };
  return (
    <AppCtx.Provider value={ctx}>
      <div className="app">
        <aside className="side">
          <a className="brand" href="#/dashboard" style={{ textDecoration: 'none' }}><div className="brand-mark"><Logo /></div><div><b>Trendlix</b><small>Project Portal</small></div></a>
          <nav className="nav" aria-label="Main">
            {NAV.filter((n) => !n[3] || n[3] === me.data.role).map(([k, l, i]) => <a key={k} href={`#/${k}`} className={(sec || 'dashboard') === k ? 'on' : ''} aria-current={(sec || 'dashboard') === k ? 'page' : undefined}><Icon n={i} s={18} />{l}</a>)}
          </nav>
          <div className="side-foot">v1.1.1</div>
        </aside>
        <main className="main">
          <header className="topbar">
            <button className="searchbox" onClick={() => setPal(true)} aria-label="Search (Ctrl+K)"><Icon n="search" s={16} /><span style={{ flex: 1, textAlign: 'left' }}>Search across projects, clients…</span><kbd>Ctrl K</kbd></button>
            <div className="row right" style={{ gap: 6 }}>
              <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title={`${theme === 'dark' ? 'Light' : 'Dark'} mode`}><Icon n={theme === 'dark' ? 'sun' : 'moon'} s={19} /></button>
              <Alerts /><UserMenu me={me.data} onLogout={logout} theme={theme} toggleTheme={toggleTheme} />
            </div>
          </header>
          {page}
        </main>
      </div>
      {pal && <Palette onClose={() => setPal(false)} />}
      <Toaster />
    </AppCtx.Provider>
  );
}

export default function App() {
  const r = useRoute(); const [theme, toggleTheme] = useTheme();
  if (r.parts[0] === 'portal') return <><Portal token={r.parts[1]} theme={theme} toggleTheme={toggleTheme} /><Toaster /></>;
  return <Shell theme={theme} toggleTheme={toggleTheme} />;
}
