import { useMemo, useRef, useState, useEffect, useLayoutEffect } from 'react';
import { HEALTH, PARTY, fmt, pct, Icon } from './ui.jsx';

const MS = 864e5, ROW = 38, LEFT = 330;
const D = (s) => new Date(s + 'T00:00:00Z');
const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(D(s).getTime() + n * MS));
export const diffDays = (a, b) => Math.round((D(b) - D(a)) / MS);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYW = { day: 30, week: 12, month: 4 };

/** items carry their own status colour; falls back to health colour so charts are never colourless. */
function colorOf(item, statuses) {
  return item.status?.color || statuses?.find((s) => s.id === item.status_id)?.color || HEALTH[item.health]?.color || '#737373';
}

const dated = (t) => !!(t.planned_start && t.planned_end);
/** Tasks of one phase in tree order (top-level by sort order, each followed by its subtasks), with depth for indenting. */
export function treeOrder(list) {
  const ids = new Set(list.map((t) => t.id)); const kids = new Map(); const out = [];
  list.forEach((t) => { const k = t.parent_id && ids.has(t.parent_id) ? t.parent_id : 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(t); });
  const walk = (pid, depth, seen) => (kids.get(pid) || []).forEach((t) => { if (seen.has(t.id)) return; seen.add(t.id); out.push({ ...t, depth }); walk(t.id, depth + 1, seen); });
  walk(0, 0, new Set()); return out;
}
export default function Gantt({ phases = [], tasks = [], deps = [], statuses = [], today, weekend = [5, 6], view = 'week', filters = {}, readOnly, onEdit, onMove, showPlanned = true, taskLink, phaseLink }) {
  const [collapsed, setCollapsed] = useState(new Set());
  const [tip, setTip] = useState(null);
  const [drag, setDrag] = useState(null);
  const ref = useRef(null);
  const dayW = DAYW[view];

  // visible rows after filters
  const rows = useMemo(() => {
    const f = filters; const q = (f.q || '').toLowerCase(); const out = [];
    const pass = (t) => (!f.phase || String(t.phase_id) === String(f.phase)) && (!f.status || String(t.status_id ?? t.status?.name) === String(f.status)) && (!f.health || t.health === f.health)
      && (!f.owner || (t.owner_name || '') === f.owner) && (!f.party || t.responsible_party === f.party) && (!q || t.name.toLowerCase().includes(q)) && (!f.overdue || t.overdue);
    phases.forEach((ph) => {
      const ts = treeOrder(tasks.filter((t) => t.phase_id === ph.id)).filter(pass);
      const filtering = f.status || f.health || f.owner || f.party || q || f.overdue;
      if (f.phase && String(ph.id) !== String(f.phase)) return;
      if (filtering && !ts.length) return;
      out.push({ type: 'phase', item: ph, tasks: ts });
      if (!collapsed.has(ph.id)) ts.forEach((t) => out.push({ type: 'task', item: t }));
    });
    if (!phases.length) treeOrder(tasks).filter(pass).forEach((t) => out.push({ type: 'task', item: t }));
    return out;
  }, [phases, tasks, filters, collapsed]);

  // time range covers every dated item (not just visible) so scrolling positions stay stable under filters
  const range = useMemo(() => {
    const dates = []; tasks.forEach((t) => dates.push(t.planned_start, t.planned_end, t.actual_start, t.actual_end));
    if (!dates.some(Boolean)) return null; dates.push(today);
    const valid = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')).sort(); if (!valid.length) return null;
    let a = addDays(valid[0], -10), b = addDays(valid[valid.length - 1], 21);
    a = addDays(a, -D(a).getUTCDay()); // align to Sunday
    return { start: a, end: b, days: diffDays(a, b) + 1 };
  }, [tasks, today]);

  const x = (d) => diffDays(range.start, d) * dayW;
  // Open where the work is: today, or the first unfinished task if that comes earlier (so a project's early phases are not off-screen).
  const focusDate = useMemo(() => { const open = tasks.filter((t) => dated(t) && (t.actual_progress ?? 0) < 1).map((t) => t.planned_start).sort()[0]; return open && open < today ? open : today; }, [tasks, today]);
  useLayoutEffect(() => { if (ref.current && range) ref.current.scrollLeft = Math.max(0, x(focusDate) - 120); }, [range?.start, view, focusDate]); // eslint-disable-line
  useEffect(() => { if (!drag) return; const mv = (e) => setDrag((d) => d && { ...d, dx: e.clientX - d.x0 });
    const up = () => setDrag((d) => { if (d) { const n = Math.round(d.dx / dayW); if (Math.abs(d.dx) < 3) onEdit?.(d.task); else if (n) onMove?.(d.task, addDays(d.task.planned_start, n)); } return null; });
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up); return () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); }; }, [drag?.task?.id, dayW]); // eslint-disable-line

  if (!range) return <div className="empty card">No dated tasks to display yet.</div>;
  const W = range.days * dayW; const startDow = D(range.start).getUTCDay();
  const weekendBg = view === 'month' ? 'none' : `linear-gradient(90deg, ${Array.from({ length: 7 }, (_, i) => { const c = weekend.includes((startDow + i) % 7) ? 'var(--weekend)' : 'transparent'; return `${c} ${i * dayW}px ${(i + 1) * dayW}px`; }).join(',')})`;

  // header cells
  const months = []; for (let i = 0; i < range.days; i++) { const d = D(addDays(range.start, i)); const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`; const last = months[months.length - 1]; if (last?.key === key) last.n++; else months.push({ key, label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`, n: 1 }); }
  const units = []; if (view === 'day') for (let i = 0; i < range.days; i++) { const d = D(addDays(range.start, i)); units.push({ label: `${d.getUTCDate()}`, sub: 'SMTWTFS'[d.getUTCDay()], n: 1, we: weekend.includes(d.getUTCDay()) }); }
  else for (let i = 0; i < range.days; i += 7) { const d = D(addDays(range.start, i)); units.push({ label: view === 'week' ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : '', n: Math.min(7, range.days - i) }); }

  const rowIndex = new Map(); rows.forEach((r, i) => r.type !== 'phase' && rowIndex.set(r.item.id, i));
  const barGeom = (t) => {
    const dxDays = drag?.task.id === t.id ? Math.round(drag.dx / dayW) : 0; const s = addDays(t.planned_start, dxDays); const e = addDays(t.planned_end, dxDays);
    return { left: x(s), width: Math.max(dayW, (diffDays(s, e) + 1) * dayW) };
  };
  const links = deps.map((d) => {
    const a = tasks.find((t) => t.id === d.predecessor_id), b = tasks.find((t) => t.id === d.successor_id);
    if (!a || !b || !rowIndex.has(a.id) || !rowIndex.has(b.id) || !dated(a) || !dated(b)) return null;
    const ga = barGeom(a), gb = barGeom(b); const x1 = d.type === 'SS' ? ga.left : ga.left + ga.width; const x2 = d.type === 'FF' ? gb.left + gb.width : gb.left;
    const y1 = rowIndex.get(a.id) * ROW + ROW / 2, y2 = rowIndex.get(b.id) * ROW + ROW / 2; const third = d.responsible_party === 'third_party';
    const path = x2 >= x1 + 14 ? `M${x1} ${y1} H${x1 + 7} V${y2} H${x2 - 2}` : `M${x1} ${y1} H${x1 + 8} V${(y1 + y2) / 2 + (y2 > y1 ? 8 : -8)} H${x2 - 8} V${y2} H${x2 - 2}`;
    return { id: d.id ?? `${a.id}-${b.id}`, path, x2, y2, third };
  }).filter(Boolean);

  const showTip = (e, item, kind) => setTip({ x: Math.min(e.clientX + 14, window.innerWidth - 340), y: Math.min(e.clientY + 14, window.innerHeight - 220), item, kind });
  const todayX = x(today);

  return (
    <div>
      <div className="gantt" ref={ref} role="region" aria-label="Gantt chart">
        <div style={{ width: LEFT + W, minWidth: '100%' }}>
          <div className="g-head">
            <div className="g-left" style={{ width: LEFT, padding: '0 12px', display: 'flex', alignItems: 'end', paddingBottom: 6, fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 600 }}>
              <span style={{ flex: 1 }}>Phase / task</span>
              <button className="btn sm ghost" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(phases.map((p) => p.id)))}>{collapsed.size ? 'Expand all' : 'Collapse all'}</button>
            </div>
            <div style={{ width: W }}>
              <div className="g-months">{months.map((m) => <div key={m.key} style={{ width: m.n * dayW }}>{m.n * dayW > 50 ? m.label : ''}</div>)}</div>
              <div className="g-units">{units.map((u, i) => <div key={i} className={u.we ? 'we' : undefined} style={{ width: u.n * dayW, fontSize: view === 'week' ? 10 : 10.5 }}>{view === 'day' ? <>{u.label}<span style={{ opacity: .5, marginLeft: 1 }}>{u.sub}</span></> : u.label}</div>)}</div>
            </div>
          </div>
          <div style={{ position: 'relative' }}>
            {rows.map((r, i) => {
              const it = r.item; const c = colorOf(it, statuses);
              return (
                <div key={r.type + it.id} className={'g-row ' + (r.type === 'phase' ? 'phase' : '')}>
                  <div className="g-left" style={{ width: LEFT, paddingLeft: r.type === 'phase' ? 8 : 26 + (it.depth || 0) * 16 }}>
                    {r.type === 'phase' ? (
                      <>
                        <button className="btn icon ghost" style={{ padding: 2 }} onClick={() => setCollapsed((s) => { const n = new Set(s); n.has(it.id) ? n.delete(it.id) : n.add(it.id); return n; })} aria-label={collapsed.has(it.id) ? 'Expand phase' : 'Collapse phase'} aria-expanded={!collapsed.has(it.id)}>
                          <span style={{ display: 'inline-block', transform: collapsed.has(it.id) ? 'none' : 'rotate(90deg)' }}><Icon n="right" s={15} /></span></button>
                        <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{phaseLink ? <a className="name-link" href={phaseLink(it)}>{it.name}{it.subtitle ? ` – ${it.subtitle}` : ''}</a> : <>{it.name}{it.subtitle ? ` – ${it.subtitle}` : ''}</>}</b>
                        <span className="right small muted mono">{it.actual_progress != null ? pct(it.actual_progress) : ''}</span>
                      </>
                    ) : (
                      <>
                        <span className="dot" style={{ '--c': c }} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: it.depth ? 400 : 500 }} title={it.name}>{taskLink ? <a className="name-link" href={taskLink(it)}>{it.name}</a> : it.name}</div>
                          <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{dated(it) ? `${fmt(it.planned_start).slice(0, 6)} → ${fmt(it.planned_end).slice(0, 6)}` : 'No dates yet'}{it.owner_name ? ` · ${it.owner_name}` : it.department ? ` · ${it.department}` : ''}</div>
                        </div>
                        {it.actual_progress != null && <span className="small mono muted">{pct(it.actual_progress)}</span>}
                      </>
                    )}
                  </div>
                  <div className="g-cell" style={{ width: W, backgroundImage: weekendBg }}>
                    {r.type === 'phase' && dated(it) && <div className="g-phase" style={{ left: x(it.planned_start), width: (diffDays(it.planned_start, it.planned_end) + 1) * dayW }} onMouseMove={(e) => showTip(e, it, 'phase')} onMouseLeave={() => setTip(null)} />}
                    {r.type === 'task' && dated(it) && (() => { const g = barGeom(it); const pp = it.planned_progress; return (
                      <div className={'g-bar' + (readOnly || !onMove ? ' ro' : '') + (it.overdue ? ' late' : '')} style={{ '--c': c, left: g.left, width: g.width }} onMouseDown={(e) => !readOnly && onMove && e.button === 0 && setDrag({ task: it, x0: e.clientX, dx: 0 })}
                        onClick={() => (readOnly || !onMove) && onEdit?.(it)} onMouseMove={(e) => showTip(e, it, 'task')} onMouseLeave={() => setTip(null)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onEdit?.(it)} role="img" aria-label={`${it.name}, ${pct(it.actual_progress)} complete`}>
                        {it.actual_progress != null && <div className="a" style={{ width: pct(it.actual_progress) }} />}
                        {showPlanned && pp != null && pp > 0 && pp < 1 && <div className="pp" style={{ left: pct(pp) }} />}
                        {g.width > 90 && <span>{it.name}</span>}
                      </div>); })()}
                  </div>
                </div>
              );
            })}
            <svg className="g-svg" style={{ left: LEFT }} width={W} height={rows.length * ROW}>
              {links.map((l) => (<g key={l.id} className={'g-link' + (l.third ? ' third' : '')} fill="none" strokeWidth="1.3" strokeDasharray={l.third ? '4 3' : undefined}><path d={l.path} /><path d={`M${l.x2 - 7} ${l.y2 - 3.5} L${l.x2 - 1} ${l.y2} L${l.x2 - 7} ${l.y2 + 3.5}z`} style={{ fill: l.third ? 'var(--amber)' : 'var(--muted)' }} stroke="none" /></g>))}
            </svg>
            {todayX >= 0 && todayX <= W && <div className="g-today" style={{ left: LEFT + todayX }} aria-label="Today" />}
          </div>
        </div>
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        <span><i className="dot" style={{ '--c': 'var(--purple)' }} /> Solid fill = actual progress</span><span><i style={{ display: 'inline-block', width: 2, height: 11, background: 'var(--text)', verticalAlign: 'middle' }} /> Tick = planned progress by status date</span>
<span style={{ color: 'var(--amber)' }}>- - Third-party dependency</span><span style={{ color: 'var(--red)' }}>▮ Today</span>{!readOnly && onMove && <span>Drag a bar to reschedule · click a bar or name to open the task</span>}
      </div>
      {tip && <div className="g-tip" style={{ left: tip.x, top: tip.y }}>
        <b>{tip.item.name}{tip.item.subtitle ? ` – ${tip.item.subtitle}` : ''}</b>
        {tip.item.planned_start && <div><span>Planned</span><span>{fmt(tip.item.planned_start)} → {fmt(tip.item.planned_end)}</span></div>}
        {tip.item.actual_start && <div><span>Actual</span><span>{fmt(tip.item.actual_start)} → {fmt(tip.item.actual_end)}</span></div>}
        {tip.item.duration && <div><span>Duration</span><span>{tip.item.duration} working days</span></div>}
        {tip.item.actual_progress != null && <div><span>Actual progress</span><span>{pct(tip.item.actual_progress)}</span></div>}
        {tip.item.planned_progress != null && <div><span>Planned by today</span><span>{pct(tip.item.planned_progress)}</span></div>}
        {(tip.item.status?.name || statuses.find((s) => s.id === tip.item.status_id)?.name) && <div><span>Status</span><span>{tip.item.status?.name || statuses.find((s) => s.id === tip.item.status_id).name}</span></div>}
        {tip.item.health && <div><span>Health</span><span>{HEALTH[tip.item.health]?.label}</span></div>}
        {tip.item.owner_name && <div><span>Owner</span><span>{tip.item.owner_name}</span></div>}
        {(tip.item.department_name || tip.item.department) && <div><span>Department</span><span>{tip.item.department_name || tip.item.department}</span></div>}
        {tip.item.responsible_party && <div><span>Responsible</span><span>{PARTY[tip.item.responsible_party]}</span></div>}
      </div>}
    </div>
  );
}
