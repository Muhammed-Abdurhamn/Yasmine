import { useState } from 'react';
import { useLoad, Empty, Icon, Logo, HealthChip, Progress, fmt, fmtDT, pct, PARTY } from '../ui.jsx';
import { get } from '../api.js';
import Gantt from '../Gantt.jsx';

// Public, read-only client view. Renders only the sections the server included (the server builds an allow-list).
const METHODS = { email: 'Email', meeting: 'Meeting', phone: 'Phone call', signed_document: 'Signed document', message: 'Message', other: 'Other' };
export default function Portal({ token, theme, toggleTheme }) {
  const d = useLoad(() => get(`/api/portal/${encodeURIComponent(token || '')}`), [token]); const [view, setView] = useState('week');
  const Top = ({ children }) => <div className="portal-top"><div className="in"><div className="row"><div className="brand" style={{ padding: 0 }}><div className="brand-mark"><Logo /></div><div><b>Trendlix</b><small>Project Portal</small></div></div>
    <span className="badge-ro right"><Icon n="eye" s={12} /> Read-only view</span><button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}><Icon n={theme === 'dark' ? 'sun' : 'moon'} /></button></div>{children}</div></div>;
  if (d.loading) return <Top><div style={{ height: 80 }} /></Top>;
  if (d.error) return <><Top><h1>Link not available</h1></Top><div className="portal"><div className="card lift"><div className="card-b" style={{ textAlign: 'center', padding: 46 }}>
    <div style={{ color: 'var(--amber)' }}><Icon n="link" s={36} /></div><h2 style={{ marginTop: 12 }}>This project link is not valid</h2><p className="soft" style={{ maxWidth: 460, margin: '8px auto 0' }}>It may have expired, been revoked or replaced with a new link. Please contact your Trendlix project manager for an up-to-date link.</p></div></div></div></>;
  const v = d.data; const p = v.project; const tasks = (v.tasks || []).map((t) => ({ ...t, actual_progress: t.progress, phase_id: t.phase_id ?? null }));
  const phases = v.phases || []; const ms = tasks.filter((t) => t.kind === 'milestone'); const showGantt = !!(v.calendar && tasks.some((t) => t.planned_start));
  const upcoming = ms.filter((m) => m.planned_end && m.planned_end >= v.today).sort((a, b) => a.planned_end.localeCompare(b.planned_end));
  return <>
    <Top><div className="small muted" style={{ marginTop: 18 }}>{p.client}</div><h1 style={{ marginTop: 4 }}>{p.name}</h1>
      <div className="row wrap" style={{ marginTop: 10 }}>{p.status && <span className="chip" style={{ '--c': p.status.color }}>{p.status.name}</span>}{p.health && <HealthChip h={p.health} />}<span className="small muted">Updated as of {fmt(v.today)}</span></div></Top>
    <main className="portal"><div className="lift col gap-l">
      <div className="grid g4">
        {p.progress != null && <div className="card card-b"><h3>Overall progress</h3><div className="stat-n">{pct(p.progress)}</div><Progress actual={p.progress} health={p.health} compact /></div>}
        {p.planned_start && <div className="card card-b"><h3>Planned window</h3><div style={{ fontWeight: 600, marginTop: 8 }}>{fmt(p.planned_start)}</div><div className="soft">→ {fmt(p.planned_end)}</div></div>}
        {p.expected_completion && <div className="card card-b"><h3>Expected completion</h3><div className="stat-n" style={{ fontSize: 22 }}>{fmt(p.expected_completion)}</div></div>}
        {upcoming.length > 0 && <div className="card card-b"><h3>Next milestone</h3><div style={{ fontWeight: 600, marginTop: 8 }}>{upcoming[0].name}</div><div className="soft">{fmt(upcoming[0].planned_end)}</div></div>}
      </div>
      {p.description && <div className="card card-b"><h3 style={{ marginBottom: 8 }}>About this project</h3><div className="soft" style={{ whiteSpace: 'pre-wrap' }}>{p.description}</div></div>}
      {showGantt && <div className="card"><div className="card-h"><span className="ic"><Icon n="gantt" s={16} /></span><h2>Timeline</h2><div className="seg right">{[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div></div>
        <div className="card-b"><Gantt phases={phases} tasks={tasks} deps={v.dependencies || []} today={v.today} weekend={v.calendar.weekend} view={view} readOnly showPlanned={v.visibility.percentages} /></div></div>}
      {phases.length > 0 && <div className="card"><div className="card-h"><h2>Phases</h2></div><div className="scroll-x"><table className="t"><thead><tr><th>Phase</th>{v.visibility.status && <th>Status</th>}{v.visibility.progress && <th>Progress</th>}{v.visibility.plannedDates && <th>Planned</th>}</tr></thead><tbody>
        {phases.map((ph) => <tr key={ph.id}><td><b>{ph.name}</b>{ph.subtitle && <span className="muted"> – {ph.subtitle}</span>}</td>{v.visibility.status && <td>{ph.health ? <HealthChip h={ph.health} /> : ph.status ? <span className="chip" style={{ '--c': ph.status.color }}>{ph.status.name}</span> : '—'}</td>}
          {v.visibility.progress && <td style={{ minWidth: 170 }}><Progress actual={ph.progress} health={ph.health} /></td>}{v.visibility.plannedDates && <td className="small nowrap">{fmt(ph.planned_start)} → {fmt(ph.planned_end)}</td>}</tr>)}</tbody></table></div></div>}
      {tasks.length > 0 && !showGantt && <div className="card"><div className="card-h"><h2>{v.visibility.tasks ? 'Activities & milestones' : 'Milestones'}</h2></div><div className="scroll-x"><table className="t"><tbody>
        {tasks.map((t) => <tr key={t.id}><td>{t.kind === 'milestone' && <Icon n="diamond" s={13} />} <b>{t.name}</b></td><td>{t.status && <span className="chip" style={{ '--c': t.status.color }}>{t.status.name}</span>}</td><td>{t.progress != null && pct(t.progress)}</td></tr>)}</tbody></table></div></div>}
      <div className="grid g2">
        {ms.length > 0 && v.visibility.milestones && <div className="card"><div className="card-h"><span className="ic"><Icon n="flag" s={16} /></span><h2>Milestones</h2></div><div className="card-b timeline-list" style={{ paddingTop: 4 }}>{ms.map((m) => <div key={m.id}><span className="dot" style={{ '--c': m.status?.color || (m.progress >= 1 ? 'var(--green)' : 'var(--purple)') }} /><span className="ellipsis" style={{ flex: 1 }}><b className="small">{m.name}</b></span>{m.planned_end && <span className="small mono soft">{fmt(m.planned_end)}</span>}{m.status && <span className="chip" style={{ '--c': m.status.color }}>{m.status.name}</span>}</div>)}</div></div>}
        {v.dependencies?.length > 0 && <div className="card"><div className="card-h"><h2>Dependencies</h2></div><table className="t compact"><tbody>{v.dependencies.map((x, i) => { const a = tasks.find((t) => t.id === x.predecessor_id), b = tasks.find((t) => t.id === x.successor_id);
          return <tr key={i}><td className="small"><b>{a?.name}</b> → {b?.name}{x.third_party_name && <div className="muted">{x.third_party_name}{x.dependency_type ? ` · ${x.dependency_type}` : ''}</div>}</td><td className="small">{PARTY[x.responsible_party]}</td><td className="small soft">{x.status}</td></tr>; })}</tbody></table></div>}
        {v.updates && <div className="card"><div className="card-h"><span className="ic"><Icon n="mom" s={16} /></span><h2>Project updates</h2></div><div className="card-b col">{v.updates.map((u, i) => <div key={i} className="panel card-b"><div className="small muted">{fmtDT(u.created_at)}</div><div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{u.body}</div></div>)}{!v.updates.length && <Empty>No updates shared yet.</Empty>}</div></div>}
        {v.approvals && <div className="card"><div className="card-h"><span className="ic"><Icon n="approve" s={16} /></span><h2>Approvals on record</h2></div><table className="t compact"><tbody>{v.approvals.map((a, i) => <tr key={i}><td><b>{a.title}</b><div className="small muted">{a.approved_by}</div></td><td className="small nowrap">{fmt(a.approved_on)}</td><td className="small soft">{METHODS[a.method]}</td></tr>)}</tbody></table>{!v.approvals.length && <Empty>No approvals shared yet.</Empty>}</div>}
        {v.files && <div className="card"><div className="card-h"><span className="ic"><Icon n="paperclip" s={16} /></span><h2>Deliverables</h2></div><div className="card-b col gap-s">{v.files.map((f) => <a key={f.id} className="row" href={`/api/portal/${encodeURIComponent(token)}/files/${f.id}`}><Icon n="dl" s={15} />{f.name}<span className="small muted right">{fmt(f.created_at)}</span></a>)}{!v.files.length && <span className="muted small">No deliverables shared yet.</span>}</div></div>}
      </div>
      <p className="small muted" style={{ textAlign: 'center' }}>This is a secure, read-only project link shared by Trendlix. Please contact your project manager with any questions.</p>
    </div></main></>;
}
