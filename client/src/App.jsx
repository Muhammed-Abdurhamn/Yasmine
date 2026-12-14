import { useState, useEffect, useRef } from 'react';
import { AppCtx, useRoute, useLoad, Icon, Logo, Toaster, Modal, Field, go, act, useTheme, initials, fmt, fmtDT, ErrorBoundary, href, usePoll, ROLE_LABEL } from './ui.jsx';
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
import { Inbox, NOTIF_ICON } from './pages/Inbox.jsx';
import Messages from './pages/Messages.jsx';
import MyTasks from './pages/MyTasks.jsx';

const NAV = [['dashboard', 'Dashboard', 'dash'], ['my-tasks', 'My Tasks', 'checkSquare'], ['inbox', 'Inbox', 'inbox'], ['messages', 'Messages', 'msg'], ['clients', 'Clients', 'clients'], ['projects', 'Projects', 'projects'], ['gantt', 'Timeline & Gantt', 'gantt'], ['meetings', 'Meeting Minutes', 'mom'],
  ['notes', 'Notes & To-Dos', 'notes'], ['reports', 'Reports', 'reports'], ['users', 'User Management', 'users', 'super_admin'], ['settings', 'Settings', 'settings', 'super_admin']];
const ROLE = ROLE_LABEL;

// Invitation / password link: the person sets their own name and password, then is signed in.
function AcceptInvite({ token, theme, toggleTheme }) {
  const d = useLoad(() => get(`/api/invites/${encodeURIComponent(token)}`), [token]); const [f, setF] = useState({ name: '', password: '', confirm: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (d.data) setF((x) => ({ ...x, name: d.data.name })); }, [d.data]);
  const submit = async (e) => { e.preventDefault(); setErr(''); if (f.password.length < 10) return setErr('Use at least 10 characters.'); if (f.password !== f.confirm) return setErr('The two passwords do not match.');
    setBusy(true); try { await post(`/api/invites/${encodeURIComponent(token)}`, { name: f.name, password: f.password }); window.location.replace('/#/my-tasks'); window.location.reload(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const v = d.data;
  return <div className="login"><form className="card" onSubmit={submit}>
    <div className="row"><div className="brand" style={{ padding: 0 }}><div className="brand-mark"><Logo /></div><div><b>Trendlix</b><small>Project Portal</small></div></div>
      <button type="button" className="icon-btn right" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}><Icon n={theme === 'dark' ? 'sun' : 'moon'} /></button></div>
    {d.error ? <><h1>Link not valid</h1><div className="alert err">{d.error.message}</div><a className="btn" href="#/" style={{ marginTop: 14, justifyContent: 'center' }}>Go to sign in</a></>
      : !v ? <p className="muted">Checking your link…</p>
      : <><h1>{v.reset ? 'Set a new password' : 'Welcome to Trendlix'}</h1><p className="muted" style={{ margin: '0 0 20px' }}>{v.reset ? `Choose a new password for ${v.email}.` : `${v.invited_by ? v.invited_by + ' invited you' : 'You were invited'} as ${ROLE_LABEL[v.role] || v.role}. Choose your password to join.`}</p>
        <div className="col"><label className="f">Email<input type="email" value={v.email} disabled autoComplete="username" /></label>
          <label className="f">Your name<input type="text" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></label>
          <label className="f">Password <span className="small muted">(at least 10 characters)</span><input type="password" required autoFocus value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" /></label>
          <label className="f">Confirm password<input type="password" required value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} autoComplete="new-password" /></label>
          {err && <div className="alert err" role="alert">{err}</div>}<button className="btn primary" disabled={busy} style={{ justifyContent: 'center', padding: '10px 14px', marginTop: 4 }}>{busy ? 'Saving…' : v.reset ? 'Save password' : 'Join and sign in'}</button>
          <div className="small muted">Link valid until {fmtDT(v.expires)}.</div></div></>}
  </form></div>;
}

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
  const KIND = { client: 'Client', project: 'Project', task: 'Task', meeting: 'Meeting', note: 'Note', todo: 'To-do' };
  return <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="modal palette" role="dialog" aria-label="Search">
    <div className="row" style={{ paddingLeft: 16 }}><Icon n="search" /><input type="text" autoFocus placeholder="Search projects, clients, tasks, meetings, your notes…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} aria-label="Search" /><kbd style={{ marginRight: 14 }}>Esc</kbd></div>
    {(res.length > 0 || q.trim().length >= 2) && <div className="res" role="listbox">{res.map((r, i) => <a key={r.type + r.id} href={r.href} className={i === sel ? 'sel' : ''} onClick={(e) => { e.preventDefault(); open(r); }} onMouseEnter={() => setSel(i)} role="option" aria-selected={i === sel}>
      <span className="kind">{KIND[r.type]}</span><span className="ellipsis" style={{ flex: 1 }}><b>{r.title}</b><div className="small muted ellipsis">{r.sub}</div></span></a>)}
      {!res.length && <div className="empty small">No matches.</div>}</div>}
  </div></div>;
}

// In-app notifications (web only): the bell shows unread notifications; the count is refreshed every minute.
function Bell({ counts, refresh }) {
  const [open, setOpen] = useState(false); const [items, setItems] = useState(null); const ref = useRef(null);
  useEffect(() => { if (!open) return; get('/api/notifications?limit=12').then(setItems).catch(() => setItems([])); const h = (e) => !ref.current?.contains(e.target) && setOpen(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, [open]);
  const n = counts.unread || 0;
  const openOne = async (x) => { setOpen(false); if (!x.read_at) { await post(`/api/notifications/${x.id}/read`).catch(() => {}); refresh(); } if (x.href) location.hash = x.href.replace(/^#/, ''); };
  return <div style={{ position: 'relative' }} ref={ref}><button className="icon-btn" onClick={() => setOpen(!open)} aria-label={`Notifications${n ? `, ${n} unread` : ''}`} aria-expanded={open}><Icon n="bell" s={19} />{n > 0 && <span className="badge">{n > 99 ? '99+' : n}</span>}</button>
    {open && <div className="menu" style={{ width: 380, padding: 0 }}><div className="row" style={{ padding: '10px 12px', borderBottom: '1px solid var(--line-2)' }}><b>Notifications</b>
      {n > 0 && <button className="btn ghost sm right" onClick={async () => { await post('/api/notifications/read-all'); refresh(); setItems((items || []).map((x) => ({ ...x, read_at: x.read_at || 'now' }))); }}>Mark all read</button>}</div>
      <div style={{ maxHeight: 420, overflowY: 'auto' }}>{(items || []).map((x) => <a key={x.id} href={x.href || '#/inbox'} className={'notif' + (x.read_at ? '' : ' unread')} onClick={(e) => { e.preventDefault(); openOne(x); }}>
        <span style={{ color: 'var(--accent-2)' }}><Icon n={NOTIF_ICON[x.kind] || 'bell'} s={16} /></span><span style={{ flex: 1, minWidth: 0 }}><div className="small" style={{ fontWeight: x.read_at ? 400 : 600 }}>{x.title}</div>{x.body && <div className="small muted ellipsis">{x.body}</div>}<div className="small muted">{fmtDT(x.created_at)}</div></span>{!x.read_at && <span className="dotu" />}</a>)}
        {items && !items.length && <div className="empty small">You’re all caught up.</div>}</div>
      <a href="#/inbox" className="small" style={{ display: 'block', padding: '9px 12px', borderTop: '1px solid var(--line-2)', textAlign: 'center' }} onClick={() => setOpen(false)}>Open inbox →</a></div>}</div>;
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
  const lists = useLoad(() => (me.data ? Promise.all([get('/api/statuses'), get('/api/users/basic'), get('/api/calendars'), get('/api/config').catch(() => ({ pdf: true })), get('/api/departments').catch(() => []), get('/api/task-types').catch(() => [])]) : Promise.resolve(null)), [me.data?.id]);
  const [pal, setPal] = useState(false); const [counts, setCounts] = useState({ unread: 0, messages: 0 });
  const refreshCounts = () => get('/api/notifications/count').then(setCounts).catch(() => {});
  useEffect(() => { if (me.data) refreshCounts(); }, [me.data?.id, r.path]); // eslint-disable-line
  usePoll(() => me.data && refreshCounts(), 60e3, [me.data?.id]);
  useEffect(() => { const h = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPal(true); } }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  if (me.loading) return <div className="login" />;
  if (!me.data) return <Login onDone={me.reload} theme={theme} toggleTheme={toggleTheme} />;
  const [statuses, users, calendars, config, departments, taskTypes] = lists.data || [[], [], [], { pdf: true, upload_limit_mb: 25 }, [], []];
  const role = me.data.role; const ctx = { user: me.data, statuses, users, calendars, config, departments, taskTypes, reloadLists: lists.reload, can: (...roles) => roles.includes(role), isAdmin: role === 'super_admin', isPM: role === 'super_admin' || role === 'project_manager',
    isApprover: role === 'super_admin' || (role === 'project_manager' && !!me.data.can_approve), theme, counts, refreshCounts };
  const [sec, a, b] = r.parts; let page;
  if (sec === 'clients') page = a ? <ClientDetail id={a} /> : <Clients />;
  else if (sec === 'projects') page = a ? <ProjectDetail id={a} tab={b || 'overview'} query={r.query} /> : <Projects />;
  else if (sec === 'gantt') page = <GanttPage initial={r.query.project} />;
  else if (sec === 'meetings') page = a ? <MeetingView id={a} /> : <Meetings query={r.query} />;
  else if (sec === 'notes') page = <Notes query={r.query} />;
  else if (sec === 'reports') page = <Reports />;
  else if (sec === 'inbox') page = <Inbox />;
  else if (sec === 'my-tasks') page = <MyTasks query={r.query} />;
  else if (sec === 'messages') page = <Messages id={a} query={r.query} />;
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
            {NAV.filter((n) => !n[3] || n[3] === me.data.role).map(([k, l, i]) => { const badge = k === 'inbox' ? counts.unread : k === 'messages' ? counts.messages : 0;
              return <a key={k} href={`#/${k}`} className={(sec || 'dashboard') === k ? 'on' : ''} aria-current={(sec || 'dashboard') === k ? 'page' : undefined}><Icon n={i} s={18} />{l}{badge > 0 && <span className="badge-n">{badge > 99 ? '99+' : badge}</span>}</a>; })}
          </nav>
          <div className="side-foot">v1.5.0</div>
        </aside>
        <main className="main">
          <header className="topbar">
            <button className="searchbox" onClick={() => setPal(true)} aria-label="Search (Ctrl+K)"><Icon n="search" s={16} /><span style={{ flex: 1, textAlign: 'left' }}>Search across projects, clients…</span><kbd>Ctrl K</kbd></button>
            <div className="row right" style={{ gap: 6 }}>
              <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title={`${theme === 'dark' ? 'Light' : 'Dark'} mode`}><Icon n={theme === 'dark' ? 'sun' : 'moon'} s={19} /></button>
              <Bell counts={counts} refresh={refreshCounts} /><UserMenu me={me.data} onLogout={logout} theme={theme} toggleTheme={toggleTheme} />
            </div>
          </header>
          <ErrorBoundary key={r.path}>{page}</ErrorBoundary>
        </main>
      </div>
      {pal && <Palette onClose={() => setPal(false)} />}
      <Toaster />
    </AppCtx.Provider>
  );
}

export default function App() {
  const r = useRoute(); const [theme, toggleTheme] = useTheme();
  if (r.parts[0] === 'invite') return <><ErrorBoundary><AcceptInvite token={r.parts[1]} theme={theme} toggleTheme={toggleTheme} /></ErrorBoundary><Toaster /></>;
  if (r.parts[0] === 'portal') return <><ErrorBoundary><Portal token={r.parts[1]} theme={theme} toggleTheme={toggleTheme} /></ErrorBoundary><Toaster /></>;
  return <Shell theme={theme} toggleTheme={toggleTheme} />;
}
