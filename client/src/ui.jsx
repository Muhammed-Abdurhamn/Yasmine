import { createContext, useContext, useEffect, useState, useCallback, useRef, Component } from 'react';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

// Computed schedule health (separate from the configurable status). Brand status palette: green = done/on track,
// amber = at risk/pending, red = delayed/overdue, purple = in progress, grey = not started, light blue = informational.
export const HEALTH = {
  on_track: { label: 'On track', color: '#22C55E' }, at_risk: { label: 'At risk', color: '#F59E0B' }, delayed: { label: 'Delayed', color: '#EF4444' },
  on_hold: { label: 'On hold', color: '#60A5FA' }, completed: { label: 'Completed', color: '#22C55E' }, not_started: { label: 'Not started', color: '#737373' }, cancelled: { label: 'Cancelled', color: '#555555' },
};
export const PRIORITY = { high: { label: 'High', color: '#EF4444' }, medium: { label: 'Medium', color: '#F59E0B' }, low: { label: 'Low', color: '#22C55E' } };
export const PriorityTag = ({ p }) => <span className="pri" style={{ '--c': PRIORITY[p]?.color }}>{PRIORITY[p]?.label || p}</span>;
export const initials = (n = '') => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

// Theme: dark by default (brand), light optional. Stored per browser; applied before first paint by index.html.
const readTheme = () => { try { return localStorage.getItem('tx-theme') || 'dark'; } catch { return 'dark'; } };
export function useTheme() {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('tx-theme', theme); } catch { /* storage unavailable */ } }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}
export const PARTY = { trendlix: 'Trendlix', client: 'Client', third_party: 'Third party', joint: 'Joint' };
export const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
export const fmt = (d) => (d ? new Date(d.length > 10 ? d : d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: d.length > 10 ? undefined : 'UTC' }) : '—');
// Database timestamps are UTC 'YYYY-MM-DD HH:MM:SS'; meeting times are local wall-clock 'YYYY-MM-DDTHH:MM'.
export const asDate = (d) => new Date(typeof d === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(d) ? d.replace(' ', 'T') + 'Z' : d);
export const fmtDT = (d) => (d ? asDate(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const todayISO = () => new Date().toISOString().slice(0, 10);

const PATHS = {
  dash: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z', clients: 'M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0zM4 21a8 8 0 0 1 16 0', projects: 'M3 7h6l2 2h10v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  gantt: 'M4 5h16M4 5v15M8 9h7M11 13h8M7 17h6', mom: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7', notes: 'M5 4h14v11l-5 5H5zM14 20v-5h5M9 9h6M9 12h4', reports: 'M5 20V10M11 20V4M17 20v-7M3 20h18',
  users: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M17 8a3 3 0 0 1 0 6M21 20a5 5 0 0 0-4-5', settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.7a7 7 0 0 0-2 1.2l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2 1.2l.4 2.7h4l.4-2.7a7 7 0 0 0 2-1.2l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', right: 'M9 6l6 6-6 6', left: 'M15 6l-6 6 6 6', edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', copy: 'M9 9h11v11H9zM5 15V4h11', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', dl: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', diamond: 'M12 3l9 9-9 9-9-9z', upload: 'M12 16V5M7 9l5-5 5 5M5 20h14', check: 'M5 12l5 5 9-10', excel: 'M4 4h16v16H4zM8 8l8 8M16 8l-8 8',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4', moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v8', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', board: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z', logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10', key: 'M15 7a4 4 0 1 1-3.9 5H8v3H5v-3H3V9h8.1A4 4 0 0 1 15 7z',
  play: 'M7 4l13 8-13 8z', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', alert: 'M12 3l10 18H2zM12 10v4M12 17h.01', calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', folder: 'M3 7h6l2 2h10v10H3z', flag: 'M5 21V4h11l-2 4 2 4H5',
  checkSquare: 'M4 4h16v16H4zM8 12l3 3 5-6', inbox: 'M4 13l3-8h10l3 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5', msg: 'M4 5h16v11H8l-4 4z', repeat: 'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4', pulse: 'M3 12h4l3-8 4 16 3-8h4', team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M17 11a3 3 0 1 0 0-6M21 20a6 6 0 0 0-4-5.6', send: 'M4 12l16-8-6 16-2-7z', timeline: 'M4 6h9M8 12h12M4 18h7', grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01', sub: 'M6 4v9a3 3 0 0 0 3 3h9M15 13l3 3-3 3', fields: 'M4 6h16M4 12h10M4 18h7M18 15v6M15 18h6', ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', share: 'M8 12h8M12 8l4 4-4 4M4 4v16h16', paperclip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7', bold: 'M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z', italic: 'M10 4h8M6 20h8M14 4l-4 16', underline: 'M7 4v7a5 5 0 0 0 10 0V4M5 20h14',
  ul: 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01', ol: 'M10 6h11M10 12h11M10 18h11M4 4v4M3 18h3l-3 3h3M3 11l2-1v4', alignL: 'M4 6h16M4 10h10M4 14h16M4 18h10', alignC: 'M4 6h16M7 10h10M4 14h16M7 18h10', alignR: 'M4 6h16M10 10h10M4 14h16M10 18h10', table: 'M3 4h18v16H3zM3 10h18M3 15h18M9 4v16M15 4v16', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3', quote: 'M7 7h4v4H7zM7 11c0 3-1 5-3 6M15 7h4v4h-4zM15 11c0 3-1 5-3 6', more: 'M5 12h.01M12 12h.01M19 12h.01', star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z', approve: 'M9 12l2 2 4-4M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
};
export function Icon({ n, s = 17, sw = 1.8 }) {
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n] || PATHS.more} /></svg>;
}
export const Logo = ({ s = 20 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 18 L11 6 L14 11 L20 4" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /><path d="M9 20 L14 12" stroke="#fff" strokeOpacity=".55" strokeWidth="2.6" strokeLinecap="round" /></svg>;

export const StatusChip = ({ status, statuses, id }) => { const s = status || statuses?.find((x) => x.id === id); return s ? <span className="chip" style={{ '--c': s.color }}>{s.name}</span> : <span className="muted">—</span>; };
export const HealthChip = ({ h }) => { const m = HEALTH[h] || HEALTH.not_started; return <span className="chip" style={{ '--c': m.color }}>{m.label}</span>; };
export function Progress({ planned, actual, compact, health }) {
  return (
    <div className="prog" title={`Planned ${pct(planned)} · Actual ${pct(actual)}`} style={health ? { '--c': HEALTH[health]?.color } : undefined}>
      <div className="bar"><i className="plan" style={{ width: pct(planned) }} /><i className="act" style={{ width: pct(actual), height: planned != null ? '55%' : '100%', top: planned != null ? '45%' : 0 }} /></div>
      {!compact && <small><span>Actual {pct(actual)}</span>{planned != null && <span>Planned {pct(planned)}</span>}</small>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose?.(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div className="modal-h"><h2>{title}</h2><button className="btn icon ghost right" onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  );
}
export const Field = ({ label, hint, children }) => <label className="f">{label}{hint && <span className="h">{hint}</span>}{children}</label>;
export const Empty = ({ children }) => <div className="empty">{children}</div>;

let toastSet = null;
export const toast = (msg, err) => toastSet?.({ msg, err, t: Date.now() });
export function Toaster() {
  const [t, set] = useState(null); toastSet = set;
  useEffect(() => { if (!t) return; const id = setTimeout(() => set(null), err5(t)); return () => clearTimeout(id); }, [t]);
  return t ? <div className={'toast' + (t.err ? ' err' : '')} role="status">{t.msg}</div> : null;
}
const err5 = (t) => (t.err ? 6000 : 3000);

// Data loading hook: { data, error, loading, reload, set }
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const alive = useRef(0);
  const run = useCallback(() => { const id = ++alive.current; setState((s) => ({ ...s, loading: true })); return fn().then((data) => id === alive.current && setState({ data, error: null, loading: false }), (error) => id === alive.current && setState({ data: null, error, loading: false })); }, deps); // eslint-disable-line
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run, set: (d) => setState({ data: d, error: null, loading: false }) };
}
export async function act(fn, ok) { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); return undefined; } }

// Hash router: "#/path/with/segments?x=1"
export function useRoute() {
  const read = () => { const h = location.hash.replace(/^#/, '') || '/dashboard'; const [path, q = ''] = h.split('?'); return { parts: path.split('/').filter(Boolean), query: Object.fromEntries(new URLSearchParams(q)), path }; };
  const [r, set] = useState(read());
  useEffect(() => { const f = () => set(read()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return r;
}
export const go = (p) => { location.hash = p; };
export const copyText = async (t) => { try { await navigator.clipboard.writeText(t); toast('Copied to clipboard'); } catch { toast('Copy failed – select and copy manually', true); } };

// ---- validation (same rules as the server) ----
export const isEmail = (v) => !v || /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(String(v).trim());
export const isPhone = (v) => { if (!v) return true; const s = String(v).trim(); if (!/^\+?[\d\s\-().]+$/.test(s)) return false; const n = s.replace(/\D/g, '').length; return n >= 7 && n <= 15; };
export const emailError = (v) => (isEmail(v) ? '' : 'Enter a valid email address, e.g. name@company.com');
export const phoneError = (v) => (isPhone(v) ? '' : 'Use digits only (7–15), with an optional leading + — e.g. +20 100 123 4567');
/** A form field with an inline error message under the input. */
export const VField = ({ label, hint, error, children }) => <label className={'f' + (error ? ' invalid' : '')}>{label}{hint && !error && <span className="h">{hint}</span>}{children}{error && <span className="ferr" role="alert">{error}</span>}</label>;

// ---- links: every name in the app opens its own page ----
export const href = {
  project: (pid, tab = '') => `#/projects/${pid}${tab ? `/${tab}` : ''}`,
  task: (pid, tid) => `#/projects/${pid}/structure?task=${tid}`,
  phase: (pid, phid) => `#/projects/${pid}/structure?phase=${phid}`,
  folder: (pid, fid) => `#/projects/${pid}/structure?folder=${fid}`,
  client: (cid) => `#/clients/${cid}`, meeting: (mid) => `#/meetings/${mid}`,
};
/** Clickable name that does not trigger the row's own click handler. */
export const NameLink = ({ to, children, className = '', title }) => <a href={to} className={'name-link ' + className} title={title} onClick={(e) => e.stopPropagation()}>{children}</a>;

// ---- error boundary: one broken screen shows a message instead of blanking the whole app ----
export class ErrorBoundary extends Component {
  constructor(p) { super(p); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('Screen error', error, info?.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><div className="card card-b" style={{ maxWidth: 640 }}><h2 style={{ marginTop: 0 }}>This screen could not be shown</h2>
      <p className="soft">Something in this page's data could not be displayed. The rest of the portal still works — use the menu to continue, or try again.</p>
      <div className="small muted mono" style={{ margin: '8px 0 14px' }}>{String(this.state.error?.message || this.state.error)}</div>
      <div className="row"><button className="btn primary" onClick={() => this.setState({ error: null })}>Try again</button><a className="btn" href="#/dashboard">Go to dashboard</a></div></div></div>;
  }
}

// ---- people, mentions, task types ----
export const Avatar = ({ name = '', size = 24, title }) => <span className="av" title={title || name} style={{ width: size, height: size, fontSize: size * 0.42 }}>{initials(name) || '?'}</span>;
export const Avatars = ({ ids = [], users = [], max = 3, size = 22 }) => { const list = ids.map((id) => users.find((u) => u.id === id)).filter(Boolean);
  return <span className="avs">{list.slice(0, max).map((u) => <Avatar key={u.id} name={u.name} size={size} />)}{list.length > max && <span className="av more" style={{ width: size, height: size, fontSize: size * 0.4 }} title={list.slice(max).map((u) => u.name).join(', ')}>+{list.length - max}</span>}</span>; };
export const TypeChip = ({ id, types = [] }) => { const t = types.find((x) => x.id === id); return t ? <span className="typechip" style={{ '--c': t.color }}>{t.name}</span> : null; };
/** Text with @[Name](user:12) mention tokens shown as highlighted names. */
export function MentionText({ text = '' }) {
  const parts = []; let last = 0; const re = /@\[([^\]]{1,80})\]\(user:(\d+)\)/g; let m;
  while ((m = re.exec(text))) { if (m.index > last) parts.push(text.slice(last, m.index)); parts.push(<span key={m.index} className="mention">@{m[1]}</span>); last = m.index + m[0].length; }
  if (last < text.length) parts.push(text.slice(last)); return <span style={{ whiteSpace: 'pre-wrap' }}>{parts}</span>;
}
/** Textarea with @mention suggestions: type @ and a name, pick with Enter/Tab or click. Enter alone sends when onSend is given (Shift+Enter = new line). */
export function MentionInput({ value, onChange, users = [], placeholder, onSend, rows = 2, autoFocus, disabled }) {
  const ref = useRef(null); const [q, setQ] = useState(null); const [sel, setSel] = useState(0);
  const matches = q == null ? [] : users.filter((u) => u.name.toLowerCase().includes(q.toLowerCase())).slice(0, 6);
  const scan = (v, pos) => { const before = v.slice(0, pos); const m = /(^|\s)@([\w\u0600-\u06FF .'-]{0,30})$/.exec(before); setQ(m ? m[2] : null); setSel(0); };
  const pick = (u) => { const el = ref.current; const pos = el.selectionStart; const before = value.slice(0, pos).replace(/@([\w\u0600-\u06FF .'-]{0,30})$/, `@[${u.name}](user:${u.id}) `); const next = before + value.slice(pos); onChange(next); setQ(null);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = before.length; }); };
  return <div className="mention-box"><textarea ref={ref} rows={rows} value={value} placeholder={placeholder} autoFocus={autoFocus} disabled={disabled}
    onChange={(e) => { onChange(e.target.value); scan(e.target.value, e.target.selectionStart); }}
    onKeyDown={(e) => { if (matches.length) { if (e.key === 'ArrowDown') { e.preventDefault(); setSel((sel + 1) % matches.length); return; } if (e.key === 'ArrowUp') { e.preventDefault(); setSel((sel - 1 + matches.length) % matches.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[sel]); return; } if (e.key === 'Escape') { setQ(null); return; } }
      if (onSend && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); } }} />
    {matches.length > 0 && <div className="mention-pop" role="listbox">{matches.map((u, i) => <button type="button" key={u.id} className={i === sel ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(u); }}><Avatar name={u.name} size={20} />{u.name}</button>)}</div>}
    <div className="small muted" style={{ marginTop: 4 }}>Type @ to mention someone{onSend ? ' · Enter to send, Shift+Enter for a new line' : ''}</div></div>;
}
/** Run fn every ms while the tab is visible (and once when it becomes visible again). */
export function usePoll(fn, ms, deps = []) {
  useEffect(() => { let alive = true; const run = () => { if (alive && document.visibilityState === 'visible') fn(); };
    const t = setInterval(run, ms); const v = () => document.visibilityState === 'visible' && run(); document.addEventListener('visibilitychange', v);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', v); }; }, deps); // eslint-disable-line
}
export const ITEM_STATUS = { not_started: ['Not started', 'var(--grey)'], in_progress: ['In progress', 'var(--purple)'], awaiting_client: ['Waiting for client', 'var(--blue)'], on_hold: ['On hold', 'var(--amber)'], completed: ['Completed', 'var(--green)'],
  open: ['Open', 'var(--amber)'], received: ['Received', 'var(--blue)'], closed: ['Closed', 'var(--green)'] };
export const ItemStatus = ({ s }) => { const m = ITEM_STATUS[s] || [s, 'var(--grey)']; return <span className="chip" style={{ '--c': m[1] }}>{m[0]}</span>; };
export const UPDATE_STATE = { draft: ['Draft', 'var(--grey)'], pending: ['Waiting for approval', 'var(--amber)'], approved: ['Approved', 'var(--blue)'], published: ['Published', 'var(--green)'], rejected: ['Changes requested', 'var(--red)'], archived: ['Archived (replaced)', 'var(--grey)'] };
export const UpdateState = ({ s }) => { const m = UPDATE_STATE[s] || [s, 'var(--grey)']; return <span className="chip" style={{ '--c': m[1] }}>{m[0]}</span>; };
export const ROLE_LABEL = { super_admin: 'Super Admin', project_manager: 'Project Manager', team_member: 'Team Member', internal_viewer: 'Internal Viewer', guest: 'Guest' };
export const isRestrictedRole = (r) => ['team_member', 'internal_viewer', 'guest'].includes(r);
