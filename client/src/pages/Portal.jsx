import { useState } from 'react';
import { useLoad, Empty, Icon, Logo, HealthChip, Progress, fmt, fmtDT, pct, PARTY } from '../ui.jsx';
import { get } from '../api.js';
import Gantt from '../Gantt.jsx';

// Public, read-only client view. Renders only the sections the server included (the server builds an allow-list).
const METHODS = { email: 'Email', meeting: 'Meeting', phone: 'Phone call', signed_document: 'Signed document', message: 'Message', other: 'Other' };
export default function Portal({ token, theme, toggleTheme }) {
  const d = useLoad(() => get(`/api/portal/${encodeURIComponent(token || '')}`), [token]);
  const Top = ({ children }) => <div className="portal-top"><div className="in"><div className="row"><div className="brand" style={{ padding: 0 }}><div className="brand-mark"><Logo /></div><div><b>Trendlix</b><small>Project Portal</small></div></div>
    <span className="badge-ro right"><Icon n="eye" s={12} /> Read-only view</span><button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}><Icon n={theme === 'dark' ? 'sun' : 'moon'} /></button></div>{children}</div></div>;
  if (d.loading) return <Top><div style={{ height: 80 }} /></Top>;
  if (d.error) return <><Top><h1>Link not available</h1></Top><div className="portal"><div className="card lift"><div className="card-b" style={{ textAlign: 'center', padding: 46 }}>
    <div style={{ color: 'var(--amber)' }}><Icon n="link" s={36} /></div><h2 style={{ marginTop: 12 }}>This project link is not valid</h2><p className="soft" style={{ maxWidth: 460, margin: '8px auto 0' }}>It may have expired, been switched off or replaced with a new link. Please contact your Trendlix project manager for an up-to-date link.</p></div></div></div></>;
  return <PortalView v={d.data} token={token} top={Top} />;
}

const fieldText = (f, v) => {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '—'; const ch = (id) => f.options?.choices?.find((c) => c.id === id)?.label;
  switch (f.type) { case 'dropdown': return ch(v) || '—'; case 'labels': return v.map(ch).filter(Boolean).join(', '); case 'checkbox': return v ? '✓' : '—'; case 'date': return fmt(v); case 'currency': return `${Number(v).toLocaleString('en-US')} ${f.options?.currency || ''}`; case 'percent': return `${v}%`; case 'rating': return '★'.repeat(v); default: return String(v); }
};
/** The client view itself — used by the public link and by the PM's “Preview as client”. Renders only what the server included. */
export function PortalView({ v, token, top: Top, preview }) {
  const [view, setView] = useState('week');
  const p = v.project; const tasks = (v.tasks || []).map((t) => ({ ...t, actual_progress: t.progress, phase_id: t.phase_id ?? null, department_name: t.department })); const fields = v.fields || [];
  const phases = v.phases || []; const showGantt = !!(v.calendar && tasks.some((t) => t.planned_start));
  const next = tasks.filter((t) => t.planned_end && t.planned_end >= v.today && (t.progress ?? 0) < 1).sort((a, b) => a.planned_end.localeCompare(b.planned_end))[0];
  const header = <><div className="small muted" style={{ marginTop: 18 }}>{p.client}</div><h1 style={{ marginTop: 4 }}>{p.name}</h1>
    <div className="row wrap" style={{ marginTop: 10 }}>{p.status && <span className="chip" style={{ '--c': p.status.color }}>{p.status.name}</span>}{p.health && <HealthChip h={p.health} />}<span className="small muted">Updated as of {fmt(v.today)}</span></div></>;
  const byPhase = (phid) => tasks.filter((t) => (phid == null ? true : t.phase_id === phid));
  const TaskTable = ({ list }) => <table className="t compact"><thead><tr><th>Task</th>{v.visibility.departments && <th>Department</th>}{v.visibility.status && <th>Status</th>}{v.visibility.percentages && <th>Progress</th>}{v.visibility.plannedDates && <th>Planned</th>}{fields.map((f) => <th key={f.id}>{f.name}</th>)}</tr></thead><tbody>
    {list.map((t) => <tr key={t.id}><td><b>{t.name}</b></td>{v.visibility.departments && <td className="small soft">{t.department || '—'}</td>}{v.visibility.status && <td>{t.status ? <span className="chip" style={{ '--c': t.status.color }}>{t.status.name}</span> : '—'}</td>}
      {v.visibility.percentages && <td className="mono small">{t.progress != null ? pct(t.progress) : '—'}</td>}{v.visibility.plannedDates && <td className="small nowrap">{fmt(t.planned_start)} → {fmt(t.planned_end)}</td>}{fields.map((f) => <td key={f.id} className="small">{fieldText(f, t.custom?.[f.id])}</td>)}</tr>)}</tbody></table>;
  return <>
    {Top ? <Top>{header}</Top> : <div className="portal-top" style={{ paddingBottom: 40 }}><div className="in">{preview && <span className="badge-ro"><Icon n="eye" s={12} /> Client preview</span>}{header}</div></div>}
    <main className="portal"><div className="lift col gap-l">
      <div className="grid g4">
        {p.progress != null && <div className="card card-b"><h3>Overall progress</h3><div className="stat-n">{pct(p.progress)}</div><Progress actual={p.progress} compact />{p.progress_at && <div className="small muted" style={{ marginTop: 6 }}>Updated {fmt(p.progress_at.slice(0, 10))}</div>}</div>}
        {p.planned_start && <div className="card card-b"><h3>Planned window</h3><div style={{ fontWeight: 600, marginTop: 8 }}>{fmt(p.planned_start)}</div><div className="soft">→ {fmt(p.planned_end)}</div></div>}
        {p.expected_completion && <div className="card card-b"><h3>Expected completion</h3><div className="stat-n" style={{ fontSize: 22 }}>{fmt(p.expected_completion)}</div></div>}
        {next && v.visibility.plannedDates && <div className="card card-b"><h3>Next up</h3><div title={next.name} style={{ fontWeight: 600, marginTop: 8, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{next.name}</div><div className="soft">{fmt(next.planned_end)}{next.department ? ` · ${next.department}` : ''}</div></div>}
      </div>
      {(v.milestones?.length > 0 || v.deliverables?.length > 0) && <div className="card"><div className="card-h"><span className="ic"><Icon n="flag" s={16} /></span><h2>Milestones &amp; deliverables</h2></div><div className="scroll-x">
        <table className="t"><thead><tr><th>Milestone / deliverable</th><th>Status</th><th>Progress</th><th>Agreed date</th><th>Completed</th></tr></thead><tbody>
          {(v.milestones || []).map((m) => [<ClientItemRow key={m.id} i={m} />, ...(m.deliverables || []).map((d) => <ClientItemRow key={d.id} i={d} sub />)])}
          {(v.deliverables || []).map((d) => <ClientItemRow key={d.id} i={d} />)}</tbody></table></div></div>}
      {v.requests?.length > 0 && <div className="card"><div className="card-h"><span className="ic"><Icon n="alert" s={16} /></span><h2>Needed from you</h2></div><div className="card-b mini-list" style={{ paddingTop: 0 }}>
        {v.requests.map((r) => <div key={r.id}><span style={{ flex: 1, minWidth: 0 }}><b className="small">{r.name}</b>{r.description && <div className="small soft">{r.description}</div>}</span>{r.agreed_date && <span className="small nowrap">Needed by {fmt(r.agreed_date)}</span>}<span className="chip" style={{ '--c': r.status === 'closed' ? 'var(--green)' : r.status === 'received' ? 'var(--blue)' : 'var(--amber)' }}>{{ open: 'Waiting for you', received: 'Received', closed: 'Done' }[r.status] || r.status}</span></div>)}</div></div>}
      {p.description && <div className="card card-b"><h3 style={{ marginBottom: 8 }}>About this project</h3><div className="soft" style={{ whiteSpace: 'pre-wrap' }}>{p.description}</div></div>}
      {showGantt && <div className="card"><div className="card-h"><span className="ic"><Icon n="gantt" s={16} /></span><h2>Timeline</h2><div className="seg right">{[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div></div>
        <div className="card-b"><Gantt phases={phases} tasks={tasks} deps={v.dependencies || []} today={v.today} weekend={v.calendar.weekend} view={view} readOnly showPlanned={v.visibility.percentages} /></div></div>}
      {phases.length > 0 && <div className="card"><div className="card-h"><h2>Phases</h2></div><div className="scroll-x"><table className="t"><thead><tr><th>Phase</th>{v.visibility.status && <th>Status</th>}{v.visibility.plannedDates && <th>Planned</th>}</tr></thead><tbody>
        {phases.map((ph) => <tr key={ph.id}><td><b>{ph.name}</b>{ph.subtitle && <span className="muted"> – {ph.subtitle}</span>}</td>{v.visibility.status && <td>{ph.status ? <span className="chip" style={{ '--c': ph.status.color }}>{ph.status.name}</span> : '—'}</td>}
          {v.visibility.plannedDates && <td className="small nowrap">{fmt(ph.planned_start)} → {fmt(ph.planned_end)}</td>}</tr>)}</tbody></table></div></div>}
      {tasks.length > 0 && <div className="card"><div className="card-h"><h2>Tasks</h2></div><div className="scroll-x">{phases.length ? phases.filter((ph) => byPhase(ph.id).length).map((ph) => <div key={ph.id}><div className="small" style={{ padding: '10px 16px 0', fontWeight: 700 }}>{ph.name}{ph.subtitle ? ` – ${ph.subtitle}` : ''}</div><TaskTable list={byPhase(ph.id)} /></div>) : <TaskTable list={tasks} />}</div></div>}
      <div className="grid g2">
        {v.dependencies?.length > 0 && <div className="card"><div className="card-h"><h2>Dependencies</h2></div><table className="t compact"><tbody>{v.dependencies.map((x, i) => { const a = tasks.find((t) => t.id === x.predecessor_id), b = tasks.find((t) => t.id === x.successor_id);
          return <tr key={i}><td className="small"><b>{a?.name}</b> → {b?.name}{x.third_party_name && <div className="muted">{x.third_party_name}{x.dependency_type ? ` · ${x.dependency_type}` : ''}</div>}</td><td className="small">{PARTY[x.responsible_party]}</td><td className="small soft">{x.status}</td></tr>; })}</tbody></table></div>}
        {v.minutes?.length > 0 && <div className="card" style={{ gridColumn: '1 / -1' }}><div className="card-h"><span className="ic"><Icon n="mom" s={16} /></span><h2>Meeting minutes</h2></div><div className="card-b col">{v.minutes.map((m) => <details key={m.id} className="panel card-b"><summary style={{ cursor: 'pointer' }}><b>{m.title}</b> <span className="small muted">· {fmtDT(m.meeting_at)}{m.location ? ` · ${m.location}` : ''}</span></summary>
          <div className="doc" style={{ marginTop: 10 }} dangerouslySetInnerHTML={{ __html: m.content_html || '' }} /></details>)}</div></div>}
        {v.updates && <div className="card"><div className="card-h"><span className="ic"><Icon n="mom" s={16} /></span><h2>Project updates</h2></div><div className="card-b col">{v.updates.map((u, i) => <div key={i} className="panel card-b"><div className="small muted">{fmtDT(u.created_at)}</div><div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{u.body}</div></div>)}{!v.updates.length && <Empty>No updates shared yet.</Empty>}</div></div>}
        {v.approvals && <div className="card"><div className="card-h"><span className="ic"><Icon n="approve" s={16} /></span><h2>Approvals on record</h2></div><table className="t compact"><tbody>{v.approvals.map((a, i) => <tr key={i}><td><b>{a.title}</b><div className="small muted">{a.approved_by}</div></td><td className="small nowrap">{fmt(a.approved_on)}</td><td className="small soft">{METHODS[a.method]}</td></tr>)}</tbody></table>{!v.approvals.length && <Empty>No approvals shared yet.</Empty>}</div>}
        {v.files && <div className="card"><div className="card-h"><span className="ic"><Icon n="paperclip" s={16} /></span><h2>Shared files</h2></div><div className="card-b col gap-s">{v.files.map((f) => (token ? <a key={f.id} className="row" href={`/api/portal/${encodeURIComponent(token)}/files/${f.id}`}><Icon n="dl" s={15} />{f.name}<span className="small muted right">{fmt(f.created_at)}</span></a> : <div key={f.id} className="row"><Icon n="paperclip" s={15} />{f.name}<span className="small muted right">{fmt(f.created_at)}</span></div>))}{!v.files.length && <span className="muted small">No files shared yet.</span>}</div></div>}
      </div>
      {!p.description && !phases.length && !tasks.length && p.progress == null && !v.milestones?.length && !v.deliverables?.length && <div className="card card-b"><Empty>Nothing has been shared on this view yet.</Empty></div>}
      <p className="small muted" style={{ textAlign: 'center' }}>This is a secure, read-only project link shared by Trendlix. Please contact your project manager with any questions.</p>
    </div></main></>;
}

function ClientItemRow({ i, sub }) {
  const st = { not_started: ['Not started', 'var(--grey)'], in_progress: ['In progress', 'var(--purple)'], awaiting_client: ['Waiting for you', 'var(--blue)'], on_hold: ['On hold', 'var(--amber)'], completed: ['Completed', 'var(--green)'] }[i.status] || [i.status, 'var(--grey)'];
  const late = i.status !== 'completed' && i.agreed_date && i.agreed_date < new Date().toISOString().slice(0, 10);
  return <tr><td style={{ paddingLeft: sub ? 34 : undefined }}>{i.kind === 'milestone' ? <span style={{ color: 'var(--amber)' }}>◆ </span> : null}<b>{i.name}</b>{i.department && <div className="small muted">{i.department}</div>}{i.description && <div className="small soft">{i.description}</div>}</td>
    <td><span className="chip" style={{ '--c': st[1] }}>{st[0]}</span></td><td style={{ minWidth: 140 }}>{i.progress != null ? <><Progress actual={i.progress} compact /><span className="small mono">{pct(i.progress)}</span></> : '—'}</td>
    <td className="small nowrap" style={{ color: late ? 'var(--red)' : undefined }}>{fmt(i.agreed_date)}{i.committed_date && i.agreed_date && i.committed_date !== i.agreed_date && <div className="muted">originally {fmt(i.committed_date)}</div>}</td><td className="small nowrap">{fmt(i.actual_date)}</td></tr>;
}
