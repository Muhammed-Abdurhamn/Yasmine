import { useState, useMemo } from 'react';
import { useApp, useLoad, Empty, Icon, act, toast, HEALTH, PARTY, href } from '../ui.jsx';
import { get, patch } from '../api.js';
import Gantt from '../Gantt.jsx';
import { TaskForm } from './ProjectDetail.jsx';

// Timeline & Gantt section: pick a project, then the interactive chart.
export default function GanttPage({ initial }) {
  const list = useLoad(() => get('/api/projects'), []); const [pid, setPid] = useState(initial || '');
  const chosen = pid || list.data?.[0]?.id || '';
  const d = useLoad(() => (chosen ? get(`/api/projects/${chosen}`) : Promise.resolve(null)), [chosen]);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Timeline &amp; Gantt</h1><p>Interactive project timelines — planned vs actual, dependencies and today’s date. Click any task or phase name to open it.</p></div>
        <div className="row right"><select value={chosen} onChange={(e) => { setPid(e.target.value); history.replaceState(null, '', `#/gantt?project=${e.target.value}`); }} aria-label="Project" style={{ minWidth: 300 }}>
          {(list.data || []).map((p) => <option key={p.id} value={p.id}>{p.client_name} — {p.name}</option>)}</select>
          {chosen && <a className="btn" href={`#/projects/${chosen}`}>Open project <Icon n="right" s={15} /></a>}</div></div>
      {list.data && !list.data.length && <div className="card"><Empty>No projects yet. Create one under Projects.</Empty></div>}
      {d.error && <div className="alert err">{d.error.message}</div>}
      {d.data && <GanttView p={d.data} edit={d.data.can_edit} reload={d.reload} />}
    </div>
  );
}

export function GanttView({ p, edit, reload }) {
  const { statuses } = useApp(); const [view, setView] = useState('week'); const [f, setF] = useState({ phase: '', status: '', health: '', owner: '', party: '', q: '', overdue: false }); const [task, setTask] = useState(null);
  const owners = useMemo(() => [...new Set(p.tasks.map((t) => t.owner_name).filter(Boolean))].sort(), [p.tasks]);
  const taskStatuses = statuses.filter((s) => s.scope === 'task');
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const active = Object.entries(f).some(([, v]) => v);
  const onMove = async (t, start) => { const r = await act(() => patch(`/api/tasks/${t.id}`, { planned_start: start })); if (r) { toast(r.shifted?.length ? `Rescheduled — ${r.shifted.length} dependent task(s) moved too` : 'Rescheduled'); reload(); } };
  return <div>
    <div className="filters">
      <div className="seg" role="group" aria-label="Time scale">{[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div>
      <input type="search" placeholder="Search tasks…" value={f.q} onChange={s('q')} aria-label="Search tasks" style={{ minWidth: 180 }} />
      <select value={f.phase} onChange={s('phase')} aria-label="Phase"><option value="">All phases</option>{p.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name}{ph.subtitle ? ` – ${ph.subtitle}` : ''}</option>)}</select>
      <select value={f.status} onChange={s('status')} aria-label="Status"><option value="">Any status</option>{taskStatuses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <select value={f.health} onChange={s('health')} aria-label="Health"><option value="">Any health</option>{Object.entries(HEALTH).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
      <select value={f.owner} onChange={s('owner')} aria-label="Owner"><option value="">Any owner</option>{owners.map((o) => <option key={o}>{o}</option>)}</select>
      <select value={f.party} onChange={s('party')} aria-label="Responsible party"><option value="">Any party</option>{Object.entries(PARTY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <label className="check small"><input type="checkbox" checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} /> Overdue only</label>
      {active && <button className="btn ghost sm" onClick={() => setF({ phase: '', status: '', health: '', owner: '', party: '', q: '', overdue: false })}>Clear</button>}
    </div>
    <Gantt phases={p.phases} tasks={p.tasks} deps={p.dependencies} statuses={statuses} today={p.project.status_date_effective} weekend={p.calendar.weekend} view={view} filters={f}
      onMove={edit ? onMove : undefined} onEdit={(t) => setTask(t)} readOnly={!edit} taskLink={(t) => href.task(p.project.id, t.id)} phaseLink={(ph) => href.phase(p.project.id, ph.id)} />
    {task && <TaskForm p={p} task={task} readOnly={!edit} onClose={() => setTask(null)} onSaved={reload} />}
  </div>;
}
