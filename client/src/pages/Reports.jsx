import { useState } from 'react';
import { useApp, useLoad, Empty, Icon, HealthChip, StatusChip, Progress, HEALTH, fmt, pct, go } from '../ui.jsx';
import { get, qs } from '../api.js';

const BLANK = { client_id: '', pm_id: '', status_id: '', health: '', from: '', to: '' };
export default function Reports() {
  const { statuses, users, config } = useApp(); const [f, setF] = useState(BLANK); const clients = useLoad(() => get('/api/clients'), []);
  const d = useLoad(() => get('/api/reports/projects' + qs(f)), [JSON.stringify(f)]); const rows = d.data || []; const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const avg = (k) => (rows.length ? rows.reduce((a, r) => a + r[k], 0) / rows.length : 0);
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Reports</h1><p>Portfolio report with filters — download the whole view, or a single project’s timeline in its original Excel design.</p></div>
        <div className="row right"><a className="btn" href={'/api/reports/projects/export' + qs(f)}><Icon n="excel" s={15} /> Export Excel</a>{config?.pdf && <a className="btn primary" href={'/api/reports/projects/export' + qs({ ...f, format: 'pdf' })}><Icon n="dl" s={15} /> Export PDF</a>}</div></div>
      <div className="filters">
        <select value={f.client_id} onChange={s('client_id')} aria-label="Client"><option value="">All clients</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={f.pm_id} onChange={s('pm_id')} aria-label="Project manager"><option value="">Any project manager</option>{users.filter((u) => u.role !== 'internal_viewer').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        <select value={f.status_id} onChange={s('status_id')} aria-label="Status"><option value="">Any status</option>{statuses.filter((x) => x.scope === 'project').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select value={f.health} onChange={s('health')} aria-label="Health"><option value="">Any health</option>{Object.entries(HEALTH).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <label className="row small muted">From <input type="date" value={f.from} onChange={s('from')} style={{ width: 150 }} /></label><label className="row small muted">To <input type="date" value={f.to} onChange={s('to')} style={{ width: 150 }} /></label>
        {Object.values(f).some(Boolean) && <button className="btn ghost sm" onClick={() => setF(BLANK)}>Clear</button>}
      </div>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi l="Projects in report" v={rows.length} c="var(--accent-2)" ico="projects" /><Kpi l="Average actual progress" v={pct(avg('actual_progress'))} sub={`planned ${pct(avg('planned_progress'))}`} c="var(--purple)" ico="reports" />
        <Kpi l="Delayed or at risk" v={rows.filter((r) => r.health === 'delayed' || r.health === 'at_risk').length} c="var(--red)" ico="alert" /><Kpi l="Overdue tasks" v={sum('overdue_tasks')} sub={`${sum('tasks')} tasks · ${sum('milestones')} milestones`} c="var(--amber)" ico="clock" />
      </div>
      <div className="card scroll-x"><table className="t"><thead><tr><th>Project</th><th>Manager</th><th>Status</th><th>Health</th><th>Progress (actual vs planned)</th><th>Gap</th><th>Planned window</th><th>Tasks</th><th>Overdue</th><th>Download</th></tr></thead><tbody>
        {rows.map((r) => { const gap = r.actual_progress - r.planned_progress; return <tr key={r.id}>
          <td><a href={`#/projects/${r.id}`} onClick={(e) => { e.preventDefault(); go(`/projects/${r.id}`); }}><b>{r.project}</b></a><div className="small muted">{r.client}</div></td><td className="small">{r.pm || '—'}</td><td><StatusChip id={r.status_id} statuses={statuses} /></td><td><HealthChip h={r.health} /></td>
          <td style={{ minWidth: 170 }}><Progress planned={r.planned_progress} actual={r.actual_progress} health={r.health} /></td><td className="mono" style={{ color: gap < -0.1 ? 'var(--red)' : gap < 0 ? 'var(--amber)' : 'var(--green)' }}>{gap >= 0 ? '+' : ''}{Math.round(gap * 100)} pts</td>
          <td className="small nowrap">{fmt(r.planned_start)} → {fmt(r.planned_end)}</td><td className="small mono">{r.phases} ph · {r.tasks} t · {r.milestones} ms</td><td className="mono" style={{ color: r.overdue_tasks ? 'var(--red)' : undefined }}>{r.overdue_tasks}</td>
          <td className="nowrap"><a className="btn sm" href={`/api/projects/${r.id}/export`} title="Timeline in the original workbook design"><Icon n="excel" s={14} /> Excel</a> {config?.pdf && <a className="btn sm" href={`/api/projects/${r.id}/export?format=pdf`}><Icon n="dl" s={14} /> PDF</a>}</td></tr>; })}
      </tbody></table>{d.data && !rows.length && <Empty>No projects match these filters.</Empty>}</div>
    </div>
  );
}
const Kpi = ({ l, v, sub, c, ico }) => <div className="card stat" style={{ '--c': c }}><div className="ico"><Icon n={ico} s={20} /></div><div><div className="l">{l}</div><div className="n">{v}</div>{sub && <div className="sub">{sub}</div>}</div></div>;
