// Task views: Board, Calendar, Timeline (lanes), Workload, Team and Activity — all read the same task records as the List and Gantt.
import { useState, useMemo } from 'react';
import { useApp, useLoad, Icon, Empty, Avatars, Avatar, TypeChip, HealthChip, NameLink, act, fmt, pct, go } from '../ui.jsx';
import { get, patch } from '../api.js';
import { TaskDrawerFromQuery, ActivityList } from './ProjectDetail.jsx';

const D = 864e5; const iso = (t) => new Date(t).toISOString().slice(0, 10); const ms = (s) => Date.parse(s + 'T00:00:00Z');
const addD = (s, n) => iso(ms(s) + n * D); const today = () => new Date().toISOString().slice(0, 10);
const weekStart = (s) => { const d = new Date(ms(s)); return iso(ms(s) - d.getUTCDay() * D); }; // weeks start on Sunday
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (s) => `${Number(s.slice(8))} ${MONTHS.at(Number(s.slice(5, 7)) - 1)}`;
const taskLink = (p, view, t) => `#/projects/${p.project.id}/${view}?task=${t.id}`;
const isDone = (t, statuses) => t.actual_progress >= 1 || statuses.find((s) => s.id === t.status_id)?.category === 'done';

/** Shared filter bar: phase, assignee, type, include subtasks. */
function useFilters(p) {
  const [f, setF] = useState({ phase: '', who: '', type: '', subs: false, q: '' });
  const list = p.tasks.filter((t) => (f.subs || !t.parent_id) && (!f.phase || t.phase_id === Number(f.phase)) && (!f.type || t.type_id === Number(f.type)) && (!f.q || t.name.toLowerCase().includes(f.q.toLowerCase()))
    && (!f.who || (f.who === 'none' ? !(t.assignees || []).length : (t.assignees || []).includes(Number(f.who)) || t.owner_id === Number(f.who))));
  return [f, setF, list];
}
function FilterBar({ p, f, setF, extra }) {
  const { users, taskTypes } = useApp(); const people = users.filter((u) => p.tasks.some((t) => (t.assignees || []).includes(u.id) || t.owner_id === u.id));
  return <div className="row wrap" style={{ marginBottom: 12, gap: 8 }}>
    <input type="search" placeholder="Filter tasks…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} style={{ width: 200 }} aria-label="Filter tasks" />
    <select value={f.phase} onChange={(e) => setF({ ...f, phase: e.target.value })} style={{ width: 190 }} aria-label="Phase"><option value="">All phases</option>{p.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name}{ph.subtitle ? ` – ${ph.subtitle}` : ''}</option>)}</select>
    <select value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} style={{ width: 170 }} aria-label="Assignee"><option value="">Everyone</option><option value="none">Unassigned</option>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
    <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} style={{ width: 140 }} aria-label="Task type"><option value="">All types</option>{taskTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
    <label className="check small"><input type="checkbox" checked={f.subs} onChange={(e) => setF({ ...f, subs: e.target.checked })} /> Include subtasks</label>{extra}</div>;
}

// ---------------- Board ----------------
export function BoardView({ p, work, reload, query }) {
  const { statuses, users, taskTypes } = useApp(); const [f, setF, list] = useFilters(p); const [by, setBy] = useState('status'); const [drag, setDrag] = useState(null); const [over, setOver] = useState(null);
  const cols = by === 'status' ? statuses.filter((s) => s.scope === 'task').map((s) => ({ key: s.id, name: s.name, color: s.color, items: list.filter((t) => t.status_id === s.id) }))
    : p.phases.map((ph) => ({ key: ph.id, name: `${ph.name}${ph.subtitle ? ` – ${ph.subtitle}` : ''}`, color: 'var(--accent)', items: list.filter((t) => t.phase_id === ph.id) }));
  const drop = async (col) => { const t = drag; setDrag(null); setOver(null); if (!t || !work) return;
    if (by === 'status' && t.status_id !== col.key) { if ((await act(() => patch(`/api/tasks/${t.id}`, { status_id: col.key }), `Moved to ${col.name}`)) !== undefined) reload(); }
    if (by === 'phase' && t.phase_id !== col.key) { if (t.parent_id) return act(() => Promise.reject(new Error('Move the parent task to change the phase of a subtask'))); if ((await act(() => patch(`/api/tasks/${t.id}`, { phase_id: col.key }), 'Task moved')) !== undefined) reload(); } };
  return <div>
    <FilterBar p={p} f={f} setF={setF} extra={<div className="seg-s right">{[['status', 'By status'], ['phase', 'By phase']].map(([k, l]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{l}</button>)}</div>} />
    <div className="kanban">{cols.map((c) => <div key={c.key} className={'kcol' + (over === c.key ? ' over' : '')} onDragOver={(e) => { if (drag && work) { e.preventDefault(); setOver(c.key); } }} onDragLeave={() => setOver((o) => (o === c.key ? null : o))} onDrop={(e) => { e.preventDefault(); drop(c); }}>
      <div className="kcol-h" style={{ '--c': c.color }}><span className="ellipsis">{c.name}</span><span className="subcount right">{c.items.length}</span></div>
      <div className="kcol-b">{c.items.map((t) => { const ph = p.phases.find((x) => x.id === t.phase_id); const late = t.overdue;
        return <div key={t.id} className={'kcard' + (drag?.id === t.id ? ' dragging' : '')} draggable={work} onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(t.id)); setDrag(t); }} onDragEnd={() => { setDrag(null); setOver(null); }} onClick={() => go(taskLink(p, 'board', t).slice(1))}>
          <div className="row" style={{ gap: 6 }}><TypeChip id={t.type_id} types={taskTypes} />{t.recurrence && <Icon n="repeat" s={12} />}<span className="small muted ellipsis right">{by === 'status' ? ph?.name : statuses.find((s) => s.id === t.status_id)?.name}</span></div>
          <NameLink to={taskLink(p, 'board', t)}><b className="clamp3" title={t.name} style={{ fontSize: 13.5 }}>{t.parent_id ? <span className="muted">↳ </span> : null}{t.name}</b></NameLink>
          {t.actual_progress > 0 && t.actual_progress < 1 && <div className="meter"><i style={{ width: pct(t.actual_progress) }} /></div>}
          <div className="meta"><Avatars ids={t.assignees || []} users={users} size={20} />{t.planned_end && <span style={{ color: late ? 'var(--red)' : undefined }}><Icon n="calendar" s={12} /> {fmt(t.planned_end).slice(0, 6)}</span>}
            {t.checklist && <span>☑ {t.checklist.done}/{t.checklist.total}</span>}{t.comment_count > 0 && <span>💬 {t.comment_count}</span>}{t.subtask_count > 0 && <span><Icon n="sub" s={12} /> {t.subtasks_done || 0}/{t.subtask_count}</span>}<span className="right"><HealthChip h={t.health} /></span></div></div>; })}
        {!c.items.length && <div className="small muted" style={{ padding: 8, textAlign: 'center' }}>{work ? 'Drop tasks here' : 'No tasks'}</div>}</div></div>)}</div>
    <TaskDrawerFromQuery p={p} query={query} view="board" reload={reload} />
  </div>;
}

// ---------------- Calendar ----------------
export function CalendarView({ p, work, reload, query }) {
  const { statuses, taskTypes } = useApp(); const [f, setF, list] = useFilters(p); const [month, setMonth] = useState(() => today().slice(0, 7)); const [mode, setMode] = useState('due'); const [drag, setDrag] = useState(null);
  const items = useLoad(() => get(`/api/projects/${p.project.id}/client-items`).catch(() => []), [p.project.id]);
  const first = `${month}-01`; const gridStart = weekStart(first); const days = Array.from({ length: 42 }, (_, i) => addD(gridStart, i)); const weekend = p.calendar.weekend || [5, 6];
  const color = (t) => taskTypes.find((x) => x.id === t.type_id)?.color || 'var(--accent)';
  const on = (d) => list.filter((t) => (mode === 'due' ? t.planned_end === d : t.planned_start && t.planned_end && t.planned_start <= d && t.planned_end >= d));
  const ms_ = (d) => (items.data || []).filter((i) => i.kind === 'milestone' && (i.agreed_date || i.committed_date) === d);
  const shift = (m, n) => { const d = new Date(ms(m + '-01')); d.setUTCMonth(d.getUTCMonth() + n); return iso(d).slice(0, 7); };
  const dropOn = async (d) => { const t = drag; setDrag(null); if (!t || !work || !t.planned_end) return; const delta = Math.round((ms(d) - ms(t.planned_end)) / D); if (!delta) return;
    if ((await act(() => patch(`/api/tasks/${t.id}`, { planned_start: addD(t.planned_start || t.planned_end, delta) }), `Moved to ${short(addD(t.planned_start || t.planned_end, delta))}`)) !== undefined) reload(); };
  const label = `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].at(Number(month.slice(5)) - 1)} ${month.slice(0, 4)}`;
  return <div>
    <FilterBar p={p} f={f} setF={setF} extra={<div className="seg-s right">{[['due', 'Due dates'], ['span', 'Start to end']].map(([k, l]) => <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}</div>} />
    <div className="row" style={{ marginBottom: 10 }}><button className="btn icon" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month"><Icon n="left" /></button><h2 style={{ margin: 0, minWidth: 180, textAlign: 'center' }}>{label}</h2><button className="btn icon" onClick={() => setMonth(shift(month, 1))} aria-label="Next month"><Icon n="right" /></button><button className="btn sm" onClick={() => setMonth(today().slice(0, 7))}>Today</button>
      <span className="small muted right">{work ? 'Drag a task to another day to reschedule it · ' : ''}◆ = client milestone</span></div>
    <div className="cal">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="dow">{d}</div>)}
      {days.map((d) => { const ts = on(d); const mss = ms_(d); const dow = new Date(ms(d)).getUTCDay();
        return <div key={d} className={'day' + (d.slice(0, 7) !== month ? ' out' : '') + (weekend.includes(dow) ? ' off' : '') + (d === today() ? ' today' : '')} onDragOver={(e) => drag && work && e.preventDefault()} onDrop={(e) => { e.preventDefault(); dropOn(d); }}>
          <span className="dn">{Number(d.slice(8))}</span>
          {mss.map((m) => <a key={`m${m.id}`} className="ev ms" style={{ '--c': 'var(--amber)' }} href={`#/projects/${p.project.id}/milestones?item=${m.id}`} title={`Client milestone: ${m.name}`}>◆ {m.name}</a>)}
          {ts.slice(0, 4).map((t) => <a key={t.id} className="ev" style={{ '--c': isDone(t, statuses) ? 'var(--green)' : color(t), opacity: isDone(t, statuses) ? 0.65 : 1 }} href={taskLink(p, 'calendar', t)} draggable={work && !!t.planned_end} onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(t.id)); setDrag(t); }} title={t.name}>{t.name}</a>)}
          {ts.length > 4 && <span className="small muted">+{ts.length - 4} more</span>}</div>; })}</div>
    <TaskDrawerFromQuery p={p} query={query} view="calendar" reload={reload} />
  </div>;
}

// ---------------- Timeline (lanes by person, department or phase) ----------------
export function LanesView({ p, work, reload, query }) {
  const { users, departments, statuses, taskTypes } = useApp(); const [f, setF, list0] = useFilters(p); const [by, setBy] = useState('assignee'); const [zoom, setZoom] = useState(14);
  const list = list0.filter((t) => t.planned_start && t.planned_end);
  const lanes = useMemo(() => {
    if (by === 'phase') return p.phases.map((ph) => ({ key: ph.id, name: ph.name, items: list.filter((t) => t.phase_id === ph.id) }));
    if (by === 'department') return [...departments.map((d) => ({ key: d.id, name: d.name, items: list.filter((t) => t.department_id === d.id) })), { key: 0, name: 'No department', items: list.filter((t) => !t.department_id) }].filter((l) => l.items.length);
    return [...users.map((u) => ({ key: u.id, name: u.name, person: true, items: list.filter((t) => (t.assignees || []).includes(u.id)) })), { key: 0, name: 'Unassigned', items: list.filter((t) => !(t.assignees || []).length) }].filter((l) => l.items.length);
  }, [by, list.length, p]); // eslint-disable-line
  if (!list.length) return <div><FilterBar p={p} f={f} setF={setF} /><Empty>No dated tasks to show.</Empty></div>;
  const start = weekStart(list.map((t) => t.planned_start).sort()[0]); const end = addD(list.map((t) => t.planned_end).sort().pop(), 7);
  const nDays = Math.round((ms(end) - ms(start)) / D) + 1; const x = (d) => ((ms(d) - ms(start)) / D) * zoom; const weeks = Array.from({ length: Math.ceil(nDays / 7) }, (_, i) => addD(start, i * 7));
  // stack overlapping bars in rows inside a lane
  const pack = (items) => { const rows = []; return items.slice().sort((a, b) => a.planned_start.localeCompare(b.planned_start)).map((t) => { let r = rows.findIndex((endD) => endD < t.planned_start); if (r < 0) { rows.push(t.planned_end); r = rows.length - 1; } else rows[r] = t.planned_end; return { t, r }; }); };
  const W = nDays * zoom; const t0 = today();
  return <div>
    <FilterBar p={p} f={f} setF={setF} extra={<><div className="seg-s right">{[['assignee', 'By person'], ['department', 'By department'], ['phase', 'By phase']].map(([k, l]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{l}</button>)}</div>
      <div className="seg-s">{[[6, 'Months'], [14, 'Weeks'], [30, 'Days']].map(([z, l]) => <button key={z} className={zoom === z ? 'on' : ''} onClick={() => setZoom(z)}>{l}</button>)}</div></>} />
    <div className="card" style={{ overflowX: 'auto' }}><div style={{ minWidth: W + 200 }}>
      <div className="lane" style={{ minHeight: 30 }}><div className="who small muted">{by === 'assignee' ? 'Person' : by === 'department' ? 'Department' : 'Phase'}</div><div className="track">{weeks.map((w) => <span key={w} className="small muted" style={{ position: 'absolute', left: x(w) + 4, top: 7 }}>{zoom >= 14 || Number(w.slice(8)) <= 7 ? short(w) : ''}</span>)}</div></div>
      {lanes.map((l) => { const packed = pack(l.items); const h = Math.max(1, ...packed.map((q) => q.r + 1)) * 28 + 10;
        return <div key={l.key} className="lane" style={{ minHeight: h }}><div className="who">{l.person && <Avatar name={l.name} size={22} />}<span className="ellipsis">{l.name}</span><span className="subcount right">{l.items.length}</span></div>
          <div className="track" style={{ height: h, background: `repeating-linear-gradient(90deg, transparent 0 ${7 * zoom - 1}px, var(--line-2) ${7 * zoom - 1}px ${7 * zoom}px)`, backgroundPosition: `${x(start)}px 0` }}>
            {t0 >= start && t0 <= end && <span style={{ position: 'absolute', left: x(t0), top: 0, bottom: 0, width: 2, background: 'var(--red)', opacity: 0.6 }} title="Today" />}
            {packed.map(({ t, r }) => <a key={t.id} className="bar" href={taskLink(p, 'lanes', t)} title={`${t.name} · ${fmt(t.planned_start)} → ${fmt(t.planned_end)}`} style={{ '--c': isDone(t, statuses) ? 'var(--green)' : taskTypes.find((y) => y.id === t.type_id)?.color || 'var(--accent)', left: x(t.planned_start), width: Math.max(zoom, x(addD(t.planned_end, 1)) - x(t.planned_start) - 2), top: 6 + r * 28 }}>{t.name}</a>)}
          </div></div>; })}
    </div></div>
    <TaskDrawerFromQuery p={p} query={query} view="lanes" reload={reload} />
  </div>;
}

// ---------------- Workload: working days of assigned work per person per week ----------------
export function WorkloadView({ p, work, reload, query }) {
  const { users, statuses } = useApp(); const [from, setFrom] = useState(() => weekStart(today())); const [cap, setCap] = useState(5); const [pick, setPick] = useState(null); const [openOnly, setOpenOnly] = useState(true);
  const weekend = p.calendar.weekend || [5, 6]; const weeks = Array.from({ length: 8 }, (_, i) => addD(from, i * 7));
  const tasks = p.tasks.filter((t) => t.planned_start && t.planned_end && !p.tasks.some((c) => c.parent_id === t.id) && (!openOnly || !isDone(t, statuses)));
  const workdaysIn = (t, w) => { let n = 0; for (let i = 0; i < 7; i++) { const d = addD(w, i); if (d >= t.planned_start && d <= t.planned_end && !weekend.includes(new Date(ms(d)).getUTCDay())) n++; } return n; };
  const people = [...users.filter((u) => tasks.some((t) => (t.assignees || []).includes(u.id))).map((u) => ({ id: u.id, name: u.name })), { id: 0, name: 'Unassigned' }];
  const cell = (pid, w) => { const ts = tasks.filter((t) => (pid ? (t.assignees || []).includes(pid) : !(t.assignees || []).length)).map((t) => ({ t, d: workdaysIn(t, w) / Math.max(1, pid ? 1 : 1) })).filter((x) => x.d > 0); return { ts, load: ts.reduce((s, x) => s + x.d, 0) }; };
  const tone = (load) => (load === 0 ? 'transparent' : load <= cap * 0.8 ? 'color-mix(in srgb, var(--green) 28%, transparent)' : load <= cap ? 'color-mix(in srgb, var(--amber) 35%, transparent)' : 'color-mix(in srgb, var(--red) 40%, transparent)');
  return <div>
    <div className="row wrap" style={{ marginBottom: 12 }}><button className="btn icon" onClick={() => setFrom(addD(from, -28))} aria-label="Earlier"><Icon n="left" /></button><button className="btn sm" onClick={() => setFrom(weekStart(today()))}>This week</button><button className="btn icon" onClick={() => setFrom(addD(from, 28))} aria-label="Later"><Icon n="right" /></button>
      <label className="row small muted">Capacity <input type="number" min="1" max="7" value={cap} onChange={(e) => setCap(Math.max(1, Number(e.target.value) || 5))} style={{ width: 64 }} /> working days / week</label>
      <label className="check small"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Open work only</label>
      <span className="small muted right">Each task counts its working days in that week for every assignee. Green ≤ 80% · amber ≤ 100% · red = over capacity.</span></div>
    <div className="wl" style={{ gridTemplateColumns: `200px repeat(${weeks.length}, minmax(80px, 1fr))` }}>
      <div className="c h">Person</div>{weeks.map((w) => <div key={w} className="c h cell">{short(w)}</div>)}
      {people.map((u) => [<div key={`n${u.id}`} className="c row" style={{ gap: 8 }}>{u.id ? <Avatar name={u.name} size={22} /> : null}<b className="ellipsis">{u.name}</b></div>,
        ...weeks.map((w) => { const c = cell(u.id, w); return <div key={`${u.id}-${w}`} className="c cell" style={{ cursor: c.ts.length ? 'pointer' : 'default' }} onClick={() => c.ts.length && setPick({ u, w, ...c })}>
          <div className="load" style={{ background: tone(c.load) }}>{c.load ? `${c.load}d` : ''}</div>{c.ts.length > 0 && <div className="small muted">{c.ts.length} task{c.ts.length > 1 ? 's' : ''}</div>}</div>; })])}
    </div>
    {pick && <div className="card card-b" style={{ marginTop: 14 }}><div className="row"><b>{pick.u.name} · week of {short(pick.w)} · {pick.load} working day{pick.load === 1 ? '' : 's'}</b><button className="btn icon sm ghost right" onClick={() => setPick(null)} aria-label="Close"><Icon n="x" s={14} /></button></div>
      <div className="mini-list">{pick.ts.map(({ t, d }) => <div key={t.id}><NameLink to={taskLink(p, 'workload', t)}>{t.name}</NameLink><span className="small muted right">{fmt(t.planned_start)} → {fmt(t.planned_end)}</span><span className="mono small">{d}d</span></div>)}</div></div>}
    <TaskDrawerFromQuery p={p} query={query} view="workload" reload={reload} />
  </div>;
}

// ---------------- Team: what each person is working on ----------------
export function TeamView({ p, work, reload, query }) {
  const { users, statuses, departments } = useApp(); const t0 = today(); const wEnd = addD(weekStart(t0), 6);
  const people = [...users.filter((u) => p.tasks.some((t) => (t.assignees || []).includes(u.id))), { id: 0, name: 'Unassigned', role: '' }];
  const mine = (u) => p.tasks.filter((t) => (u.id ? (t.assignees || []).includes(u.id) : !(t.assignees || []).length) && !p.tasks.some((c) => c.parent_id === t.id));
  const groups = (ts) => { const open = ts.filter((t) => !isDone(t, statuses)); return [['Overdue', open.filter((t) => t.overdue), 'var(--red)'], ['This week', open.filter((t) => !t.overdue && t.planned_start && t.planned_start <= wEnd), 'var(--amber)'], ['Later', open.filter((t) => !t.overdue && (!t.planned_start || t.planned_start > wEnd)), 'var(--grey)']]; };
  return <div className="grid g3">{people.map((u) => { const ts = mine(u); if (!ts.length) return null; const done = ts.filter((t) => isDone(t, statuses)).length; const dept = departments.find((d) => d.id === users.find((x) => x.id === u.id)?.department_id);
    return <div key={u.id} className="card"><div className="card-h">{u.id ? <Avatar name={u.name} size={30} /> : null}<div style={{ minWidth: 0 }}><h2 className="ellipsis" style={{ margin: 0 }}>{u.name}</h2><div className="small muted">{dept?.name || ''}</div></div><span className="small muted right">{done}/{ts.length} done</span></div>
      <div className="card-b" style={{ paddingTop: 0 }}>{groups(ts).map(([l, list, c]) => list.length > 0 && <div key={l} style={{ marginTop: 8 }}><div className="small" style={{ fontWeight: 700, color: c }}>{l} · {list.length}</div>
        <div className="mini-list">{list.slice(0, 8).map((t) => <div key={t.id}><span className="dot" style={{ '--c': statuses.find((s) => s.id === t.status_id)?.color }} /><NameLink to={taskLink(p, 'team', t)} className="ellipsis">{t.name}</NameLink><span className="small muted right nowrap">{t.planned_end ? fmt(t.planned_end).slice(0, 6) : ''}</span></div>)}
          {list.length > 8 && <div className="small muted">+{list.length - 8} more</div>}</div></div>)}</div></div>; })}
    {people.every((u) => !mine(u).length) && <Empty>No tasks yet.</Empty>}
    <TaskDrawerFromQuery p={p} query={query} view="team" reload={reload} /></div>;
}

// ---------------- Activity: everything that changed in the project ----------------
export function ActivityView({ p }) {
  const [entity, setEntity] = useState(''); const [items, setItems] = useState([]); const [more, setMore] = useState(true);
  const d = useLoad(() => get(`/api/projects/${p.project.id}/activity?limit=60${entity ? `&entity=${entity}` : ''}`).then((r) => { setItems(r); setMore(r.length === 60); return r; }), [p.project.id, entity]);
  const loadMore = async () => { const r = await get(`/api/projects/${p.project.id}/activity?limit=60&before=${items.at(-1)?.id}${entity ? `&entity=${entity}` : ''}`); setItems([...items, ...r]); setMore(r.length === 60); };
  return <div className="card"><div className="card-h"><h2>Activity</h2><div className="seg-s right">{[['', 'Everything'], ['task', 'Tasks'], ['client_item', 'Milestones'], ['client_update', 'Client updates']].map(([k, l]) => <button key={k} className={entity === k ? 'on' : ''} onClick={() => setEntity(k)}>{l}</button>)}</div></div>
    <div className="card-b" style={{ paddingTop: 0 }}>{d.loading && !items.length ? <div className="muted small">Loading…</div> : <ActivityList items={items} p={p} />}{more && items.length > 0 && <button className="btn sm" style={{ marginTop: 10 }} onClick={loadMore}>Load more</button>}</div></div>;
}
