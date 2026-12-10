import { useState } from 'react';
import { useApp, useLoad, HealthChip, StatusChip, Progress, Empty, Icon, Logo, fmt, go, pct, HEALTH, PARTY } from '../ui.jsx';
import { get, qs } from '../api.js';

const BLANK = { client_id: '', project_id: '', pm_id: '', status_id: '', from: '', to: '' };

export default function Dashboard() {
  const { statuses, users, user } = useApp(); const [f, setF] = useState(BLANK); const [showF, setShowF] = useState(false);
  const d = useLoad(() => get('/api/dashboard' + qs(f)), [JSON.stringify(f)]);
  const clients = useLoad(() => get('/api/clients'), []); const projects = useLoad(() => get('/api/projects'), []);
  const t = d.data?.totals; const rows = d.data?.projects || []; const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const share = (n) => (t?.projects ? Math.round((n / t.projects) * 100) : 0);
  const filtered = Object.values(f).some(Boolean);
  const avg = rows.length ? rows.reduce((s, r) => s + (r.actual_progress || 0), 0) / rows.length : 0;
  const done = rows.filter((r) => r.health === 'completed').length, notStarted = rows.filter((r) => r.health === 'not_started').length, active = rows.length - done - notStarted;
  const buckets = [['on_track', 'On Track'], ['at_risk', 'At Risk'], ['delayed', 'Delayed'], ['on_hold', 'On Hold'], ['completed', 'Completed'], ['not_started', 'Not Started']].map(([k, l]) => ({ k, l, n: rows.filter((r) => r.health === k).length, c: HEALTH[k].color }));
  const max = Math.max(1, ...buckets.map((b) => b.n));
  const recent = [...rows].sort((a, b) => b.project_id - a.project_id).slice(0, 6);
  const tile = (l, n, ico, c, extra, to) => <div className={'card stat' + (to ? ' link' : '')} style={{ '--c': c }} onClick={() => to && go(to)} role={to ? 'link' : undefined}>
    <div className="ico"><Icon n={ico} s={20} /></div><div style={{ flex: 1, minWidth: 0 }}><div className="l">{l}</div><div className="row" style={{ alignItems: 'baseline' }}><div className="n">{n ?? '–'}</div>{extra && <span className="sub right">{extra}</span>}</div>
      {extra && <div className="meter"><i style={{ width: extra }} /></div>}</div></div>;
  return (
    <div className="page">
      <div className="page-head"><div><h1>Welcome back, {user.name.split(' ')[0]}</h1><p>Here’s an overview of your projects and upcoming activities{d.data ? ` · as of ${fmt(d.data.today)}` : ''}.</p></div>
        <div className="row right"><span className="muted" style={{ fontStyle: 'italic', fontWeight: 600, letterSpacing: '.01em' }}>Plan. Track. Deliver.</span>
          <button className={'btn' + (filtered ? ' primary' : '')} onClick={() => setShowF(!showF)} aria-expanded={showF}><Icon n="list" s={15} /> Filters{filtered ? ' · on' : ''}</button></div></div>
      {showF && <div className="filters card card-b" role="search" aria-label="Dashboard filters">
        <select value={f.client_id} onChange={set('client_id')} aria-label="Client"><option value="">All clients</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={f.project_id} onChange={set('project_id')} aria-label="Project"><option value="">All projects</option>{(projects.data || []).filter((p) => !f.client_id || p.client_id === Number(f.client_id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={f.pm_id} onChange={set('pm_id')} aria-label="Project manager"><option value="">Any project manager</option>{users.filter((u) => u.role !== 'internal_viewer').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        <select value={f.status_id} onChange={set('status_id')} aria-label="Status"><option value="">Any status</option>{statuses.filter((s) => s.scope === 'project').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <label className="row small muted">From <input type="date" value={f.from} onChange={set('from')} style={{ width: 150 }} /></label><label className="row small muted">To <input type="date" value={f.to} onChange={set('to')} style={{ width: 150 }} /></label>
        {filtered && <button className="btn ghost sm" onClick={() => setF(BLANK)}>Clear</button>}
      </div>}
      {d.error && <div className="alert err">{d.error.message}</div>}

      <div className="grid g5" style={{ marginBottom: 16 }}>
        {tile('Total Clients', t?.clients, 'clients', 'var(--accent-2)', null, '#/clients')}
        {tile('Total Projects', t?.projects, 'projects', 'var(--accent-2)', null, '#/projects')}
        {tile('In Progress', t?.in_progress, 'play', 'var(--purple)', t ? `${share(t.in_progress)}%` : null)}
        {tile('Delayed Projects', t?.delayed, 'clock', 'var(--red)', t ? `${share(t.delayed)}%` : null)}
        {tile('At Risk', t?.at_risk, 'alert', 'var(--amber)', t ? `${share(t.at_risk)}%` : null)}
      </div>

      <div className="grid dash-a" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-h"><h2>Project Progress</h2></div><div className="card-b row" style={{ gap: 22 }}>
          <Ring value={avg} /><div className="col" style={{ flex: 1, gap: 12 }}>
            {[['Completed', done, 'var(--green)'], ['In Progress', active, 'var(--purple)'], ['Not Started', notStarted, 'var(--grey)']].map(([l, n, c]) => <div key={l} className="row small"><span className="dot" style={{ '--c': c }} /><span className="soft">{l}</span><b className="right mono">{rows.length ? Math.round((n / rows.length) * 100) : 0}%</b></div>)}
            <div className="small muted">Overall = average actual progress across {rows.length} project{rows.length === 1 ? '' : 's'}.</div></div></div></div>
        <div className="card"><div className="card-h"><h2>Projects by Health</h2><span className="small muted right">calculated from the schedule</span></div><div className="card-b" style={{ paddingTop: 4 }}>
          <div className="bars">{buckets.map((b) => <div key={b.k} className="b"><span>{b.n}</span><i style={{ '--c': b.c, height: `${(b.n / max) * 100}%` }} /></div>)}</div>
          <div className="bars-x">{buckets.map((b) => <div key={b.k}>{b.l}</div>)}</div></div></div>
        <div className="card"><div className="card-h"><span className="ic"><Icon n="calendar" s={16} /></span><h2>Upcoming Milestones</h2><a className="small right" href="#/gantt">View all →</a></div><div className="card-b timeline-list" style={{ paddingTop: 4, paddingBottom: 4 }}>
          {(d.data?.milestones || []).slice(0, 5).map((m) => <div key={m.task_id} style={{ cursor: 'pointer' }} onClick={() => go(`/projects/${m.project_id}/timeline`)}><span className="dot" style={{ '--c': HEALTH[m.health]?.color }} /><span className="small mono nowrap soft" style={{ width: 86 }}>{fmt(m.planned_end)}</span>
            <span className="ellipsis" style={{ flex: 1 }}><b className="small">{m.task}</b><div className="small muted ellipsis">{m.project} – {m.client}</div></span><HealthChip h={m.health} /></div>)}
          {d.data && !d.data.milestones.length && <Empty>No milestones due in the next 30 days.</Empty>}</div></div>
      </div>

      <div className="grid dash-b" style={{ marginBottom: 16 }}>
        <div className="card"><div className="card-h"><span className="ic"><Icon n="folder" s={16} /></span><h2>Recent Projects</h2><a className="small right" href="#/projects">View all →</a></div>
          <div className="scroll-x"><table className="t compact"><thead><tr><th>Project</th><th>Client</th><th>Progress</th><th>Health</th><th>End date</th></tr></thead><tbody>
            {recent.map((p) => <tr key={p.project_id} className="hover" onClick={() => go(`/projects/${p.project_id}`)}><td><b>{p.project}</b></td><td className="soft">{p.client}</td><td style={{ minWidth: 130 }}><Progress actual={p.actual_progress} health={p.health} /></td><td><HealthChip h={p.health} /></td><td className="nowrap small">{fmt(p.planned_end)}</td></tr>)}
          </tbody></table>{d.data && !rows.length && <Empty>No projects match these filters.</Empty>}</div></div>
        <div className="card"><div className="card-h"><span className="ic"><Icon n="bolt" s={16} /></span><h2>Quick Access</h2></div><div className="card-b quick">
          <a href="#/notes"><Icon n="notes" s={22} />My Notes &amp; To-Dos</a><a href="#/meetings"><Icon n="mom" s={22} />Meeting Minutes</a><a href="#/reports"><Icon n="reports" s={22} />Reports</a><a href="#/gantt"><Icon n="gantt" s={22} />Gantt Chart</a></div></div>
        <div className="card hero"><div className="mark"><Logo s={190} /></div><h2>Stay on track<br />with Trendlix</h2><p>Your projects, timelines and updates — all in one place.</p><div><a className="btn primary" href="#/projects">Explore your projects <Icon n="right" s={15} /></a></div></div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <TaskList title="Tasks requiring attention" rows={d.data?.attention} empty="Nothing is late or at risk." attention />
        <TaskList title="Upcoming deadlines (30 days)" rows={d.data?.deadlines} empty="No task deadlines in the next 30 days." />
      </div>
      <div className="card"><div className="card-h"><h2>All projects</h2><span className="small muted">Delayed and at-risk first</span></div>
        <div className="scroll-x"><table className="t"><thead><tr><th>Project</th><th>Client</th><th>Status</th><th>Health</th><th>Progress (actual vs planned)</th><th>Due</th></tr></thead><tbody>
          {rows.map((p) => <tr key={p.project_id} className="hover" onClick={() => go(`/projects/${p.project_id}`)}><td><b>{p.project}</b>{(p.delayed_phases > 0 || p.at_risk_phases > 0) && <div className="small muted">{[p.delayed_phases && `${p.delayed_phases} delayed phase${p.delayed_phases > 1 ? 's' : ''}`, p.at_risk_phases && `${p.at_risk_phases} at-risk phase${p.at_risk_phases > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</div>}</td>
            <td>{p.client}</td><td><StatusChip id={p.status_id} statuses={statuses} /></td><td><HealthChip h={p.health} /></td><td style={{ minWidth: 170 }}><Progress planned={p.planned_progress} actual={p.actual_progress} health={p.health} /></td><td className="nowrap">{fmt(p.planned_end)}</td></tr>)}
        </tbody></table>{d.data && !rows.length && <Empty>No projects match these filters.</Empty>}</div></div>
    </div>
  );
}
function Ring({ value }) {
  const r = 62, c = 2 * Math.PI * r; const v = Math.max(0, Math.min(1, value || 0));
  return <div className="ring" role="img" aria-label={`Overall progress ${pct(v)}`}><svg width="150" height="150" viewBox="0 0 150 150"><defs><linearGradient id="ringg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--purple)" /><stop offset="1" stopColor="var(--green)" /></linearGradient></defs>
    <circle cx="75" cy="75" r={r} fill="none" stroke="var(--track)" strokeWidth="14" /><circle cx="75" cy="75" r={r} fill="none" stroke="url(#ringg)" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${c * v} ${c}`} /></svg><b>{pct(v)}</b></div>;
}
function TaskList({ title, rows, empty, attention }) {
  return <div className="card"><div className="card-h"><h2>{title}</h2><span className="chip plain right" style={{ '--c': 'var(--grey)' }}>{rows?.length ?? 0}</span></div>
    <div className="scroll-x" style={{ maxHeight: 420, overflow: 'auto' }}><table className="t compact"><tbody>{(rows || []).map((r) => <tr key={r.task_id} className="hover" onClick={() => go(`/projects/${r.project_id}/structure`)}><td><b>{r.task}</b><div className="small muted">{r.client} · {r.project}{r.owner ? ` · ${r.owner}` : ''} · {PARTY[r.responsible_party]}</div></td><td className="nowrap small">{r.overdue ? <span style={{ color: 'var(--red)', fontWeight: 600 }}>Overdue · </span> : null}{fmt(r.planned_end)}</td>{attention && <td><HealthChip h={r.health} /></td>}</tr>)}</tbody></table>
      {rows && !rows.length && <Empty>{empty}</Empty>}</div></div>;
}
