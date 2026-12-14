import { useState } from 'react';
import { useApp, useLoad, Empty, Icon, HealthChip, StatusChip, Progress, HEALTH, fmt, pct, go, NameLink } from '../ui.jsx';
import { get, qs } from '../api.js';

const BLANK = { client_id: '', pm_id: '', status_id: '', health: '', from: '', to: '' };
export default function Reports() {
  const [tab, setTab] = useState('portfolio');
  return <>{tab === 'portfolio' ? <Portfolio tab={tab} setTab={setTab} /> : <Commitments tab={tab} setTab={setTab} />}</>;
}
const ReportTabs = ({ tab, setTab }) => !useApp().isPM ? null : <nav className="tabs" aria-label="Reports">{[['portfolio', 'Project portfolio'], ['commitments', 'Delivery commitments']].map(([k, l]) => <a key={k} href="#" className={tab === k ? 'on' : ''} onClick={(e) => { e.preventDefault(); setTab(k); }}>{l}</a>)}</nav>;
const OUTCOME_C = { Early: 'var(--green)', 'On time': 'var(--green)', Late: 'var(--red)', Overdue: 'var(--red)', Open: 'var(--grey)', Delivered: 'var(--blue)' };
function Commitments({ tab, setTab }) {
  const { users } = useApp(); const [f, setF] = useState({ client_id: '', project_id: '', pm_id: '', outcome: '', from: '', to: '' }); const clients = useLoad(() => get('/api/clients'), []); const projects = useLoad(() => get('/api/projects'), []);
  const d = useLoad(() => get('/api/reports/commitments' + qs(f)), [JSON.stringify(f)]); const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const rows = d.data?.rows || []; const sm = d.data?.summary;
  const days = (n) => (n == null ? '' : n === 0 ? 'on time' : n < 0 ? `${-n}d early` : `${n}d late`);
  return <div className="page">
    <div className="page-head"><div><h1>Reports</h1><p>Original commitments vs current agreed dates vs actual delivery, for milestones and deliverables.</p></div><a className="btn right" href={'/api/reports/commitments/export' + qs(f)}><Icon n="excel" s={15} /> Excel</a></div>
    <ReportTabs tab={tab} setTab={setTab} />
    <div className="filters card card-b">
      <select value={f.client_id} onChange={s('client_id')} aria-label="Client"><option value="">All clients</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select value={f.project_id} onChange={s('project_id')} aria-label="Project"><option value="">All projects</option>{(projects.data || []).filter((p) => !f.client_id || p.client_id === Number(f.client_id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select value={f.pm_id} onChange={s('pm_id')} aria-label="Project manager"><option value="">Any project manager</option>{users.filter((u) => ['super_admin', 'project_manager'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      <select value={f.outcome} onChange={s('outcome')} aria-label="Outcome"><option value="">Any outcome</option>{Object.keys(OUTCOME_C).map((o) => <option key={o}>{o}</option>)}</select>
      <label className="row small muted">From <input type="date" value={f.from} onChange={s('from')} style={{ width: 150 }} /></label><label className="row small muted">To <input type="date" value={f.to} onChange={s('to')} style={{ width: 150 }} /></label></div>
    {sm && <div className="grid g5" style={{ margin: '16px 0' }}>{[['Items', sm.total], ['Early', sm.early], ['On time', sm.on_time], ['Late', sm.late], ['Overdue (open)', sm.overdue]].map(([l, n]) => <div key={l} className="card card-b"><h3>{l}</h3><div className="stat-n">{n}</div></div>)}</div>}
    {sm?.on_time_rate != null && <div className="small muted" style={{ marginBottom: 10 }}>On-time-or-early rate: <b>{pct(sm.on_time_rate)}</b> · average {days(Math.round(sm.avg_days_vs_current))} against the agreed date.</div>}
    <div className="card scroll-x"><table className="t"><thead><tr><th>Project</th><th>Milestone / deliverable</th><th>Original</th><th>Current agreed</th><th>Actual</th><th>Changes</th><th>vs original</th><th>vs agreed</th><th>Outcome</th></tr></thead><tbody>
      {rows.map((r, i) => <tr key={i}><td className="small" style={{ minWidth: 180 }}><NameLink to={`#/projects/${r.project_id}/milestones`}>{r.project}</NameLink><div className="muted">{r.client}</div></td><td>{r.kind === 'milestone' ? '◆ ' : ''}<b>{r.item}</b>{!r.published && <div className="small muted">not published</div>}</td>
        <td className="small nowrap">{fmt(r.original)}</td><td className="small nowrap">{fmt(r.current)}</td><td className="small nowrap">{fmt(r.actual)}</td><td className="mono small">{r.revisions || ''}</td>
        <td className="small nowrap">{days(r.vs_original)}</td><td className="small nowrap">{days(r.vs_current)}</td><td><span className="chip" style={{ '--c': OUTCOME_C[r.outcome] }}>{r.outcome}</span></td></tr>)}</tbody></table>
      {d.data && !rows.length && <Empty>No milestones or deliverables match. Add them on a project’s “Milestones &amp; deliverables” tab.</Empty>}</div>
  </div>;
}
function Portfolio({ tab, setTab }) {
  const { statuses, users, config } = useApp(); const [f, setF] = useState(BLANK); const clients = useLoad(() => get('/api/clients'), []);
  const d = useLoad(() => get('/api/reports/projects' + qs(f)), [JSON.stringify(f)]); const rows = d.data || []; const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const avg = (k) => (rows.length ? rows.reduce((a, r) => a + r[k], 0) / rows.length : 0);
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Reports</h1><p>Portfolio report with filters — download the whole view, or a single project’s timeline in its original Excel design.</p></div>
        <div className="row right"><a className="btn" href={'/api/reports/projects/export' + qs(f)}><Icon n="excel" s={15} /> Export Excel</a>{config?.pdf && <a className="btn primary" href={'/api/reports/projects/export' + qs({ ...f, format: 'pdf' })}><Icon n="dl" s={15} /> Export PDF</a>}</div></div>
      <ReportTabs tab={tab} setTab={setTab} />
      <div className="filters">
        <select value={f.client_id} onChange={s('client_id')} aria-label="Client"><option value="">All clients</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={f.pm_id} onChange={s('pm_id')} aria-label="Project manager"><option value="">Any project manager</option>{users.filter((u) => ['super_admin', 'project_manager'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        <select value={f.status_id} onChange={s('status_id')} aria-label="Status"><option value="">Any status</option>{statuses.filter((x) => x.scope === 'project').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select value={f.health} onChange={s('health')} aria-label="Health"><option value="">Any health</option>{Object.entries(HEALTH).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <label className="row small muted">From <input type="date" value={f.from} onChange={s('from')} style={{ width: 150 }} /></label><label className="row small muted">To <input type="date" value={f.to} onChange={s('to')} style={{ width: 150 }} /></label>
        {Object.values(f).some(Boolean) && <button className="btn ghost sm" onClick={() => setF(BLANK)}>Clear</button>}
      </div>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi l="Projects in report" v={rows.length} c="var(--accent-2)" ico="projects" /><Kpi l="Average actual progress" v={pct(avg('actual_progress'))} sub={`planned ${pct(avg('planned_progress'))}`} c="var(--purple)" ico="reports" />
        <Kpi l="Delayed or at risk" v={rows.filter((r) => r.health === 'delayed' || r.health === 'at_risk').length} c="var(--red)" ico="alert" /><Kpi l="Overdue tasks" v={sum('overdue_tasks')} sub={`${sum('tasks')} tasks`} c="var(--amber)" ico="clock" />
      </div>
      <div className="card scroll-x"><table className="t"><thead><tr><th>Project</th><th>Manager</th><th>Status</th><th>Health</th><th>Progress (actual vs planned)</th><th>Gap</th><th>Planned window</th><th>Tasks</th><th>Overdue</th><th>Download</th></tr></thead><tbody>
        {rows.map((r) => { const gap = r.actual_progress - r.planned_progress; return <tr key={r.id}>
          <td><a href={`#/projects/${r.id}`} onClick={(e) => { e.preventDefault(); go(`/projects/${r.id}`); }}><b>{r.project}</b></a><div className="small muted">{r.client}</div></td><td className="small">{r.pm || '—'}</td><td><StatusChip id={r.status_id} statuses={statuses} /></td><td><HealthChip h={r.health} /></td>
          <td style={{ minWidth: 170 }}><Progress planned={r.planned_progress} actual={r.actual_progress} health={r.health} /></td><td className="mono" style={{ color: gap < -0.1 ? 'var(--red)' : gap < 0 ? 'var(--amber)' : 'var(--green)' }}>{gap >= 0 ? '+' : ''}{Math.round(gap * 100)} pts</td>
          <td className="small nowrap">{fmt(r.planned_start)} → {fmt(r.planned_end)}</td><td className="small mono">{r.phases} ph · {r.tasks} t · {r.subtasks} sub</td><td className="mono" style={{ color: r.overdue_tasks ? 'var(--red)' : undefined }}>{r.overdue_tasks}</td>
          <td className="nowrap"><a className="btn sm" href={`/api/projects/${r.id}/export`} title="Timeline in the original workbook design"><Icon n="excel" s={14} /> Excel</a> {config?.pdf && <a className="btn sm" href={`/api/projects/${r.id}/export?format=pdf`}><Icon n="dl" s={14} /> PDF</a>}</td></tr>; })}
      </tbody></table>{d.data && !rows.length && <Empty>No projects match these filters.</Empty>}</div>
    </div>
  );
}
const Kpi = ({ l, v, sub, c, ico }) => <div className="card stat" style={{ '--c': c }}><div className="ico"><Icon n={ico} s={20} /></div><div><div className="l">{l}</div><div className="n">{v}</div>{sub && <div className="sub">{sub}</div>}</div></div>;
