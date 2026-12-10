import { useState } from 'react';
import { useApp, useLoad, Modal, Field, Empty, HealthChip, StatusChip, Progress, Icon, act, go, fmt, fmtDT, pct, toast, copyText, PARTY, HEALTH } from '../ui.jsx';
import { get, post, patch, del, upload } from '../api.js';
import { DuplicateProject } from './Projects.jsx';
import { GanttView } from './GanttPage.jsx';
import { ProjectNotes } from './Notes.jsx';

const TABS = [['overview', 'Overview'], ['structure', 'Phases & tasks'], ['timeline', 'Gantt'], ['dependencies', 'Dependencies'], ['updates', 'Updates & files'], ['approvals', 'Approvals'], ['notes', 'My notes & to-dos'], ['share', 'Client portal'], ['excel', 'Excel']];

export default function ProjectDetail({ id, tab }) {
  const app = useApp(); const d = useLoad(() => get(`/api/projects/${id}`), [id]); const [modal, setModal] = useState(null);
  if (d.error) return <div className="page"><div className="alert err">{d.error.message}</div></div>; const p = d.data; if (!p) return <div className="page" />;
  const { project: pr } = p; const edit = p.can_edit; const reload = d.reload;
  const tabs = TABS.filter(([k]) => edit || k !== 'share');
  const projectStatuses = app.statuses.filter((s) => s.scope === 'project');
  return (
    <div className="page">
      <div className="crumbs"><a href="#/projects">Projects</a> / <a href={`#/clients/${p.client.id}`}>{p.client.name}</a></div>
      <div className="page-head"><div><h1>{pr.name}{pr.is_template && <span className="chip" style={{ '--c': 'var(--accent)', marginLeft: 10, verticalAlign: 'middle' }}>Template</span>}{pr.archived && <span className="chip" style={{ '--c': 'var(--grey)', marginLeft: 10, verticalAlign: 'middle' }}>Archived</span>}</h1>
        <div className="row wrap" style={{ marginTop: 8 }}><HealthChip h={pr.health} /><StatusChip id={pr.status_id} statuses={app.statuses} /><span className="muted small">Status date {fmt(pr.status_date_effective)}</span></div></div>
        <div className="row right wrap">
          <a className="btn" href={`/api/projects/${id}/export`}><Icon n="excel" /> Excel</a>{app.config?.pdf && <a className="btn" href={`/api/projects/${id}/export?format=pdf`}><Icon n="dl" /> PDF</a>}
          {app.isPM && <button className="btn" onClick={() => setModal('dup')}><Icon n="copy" /> Duplicate</button>}
          {edit && <button className="btn" onClick={async () => { await act(() => post(`/api/projects/${id}/archive`, { archived: !pr.archived }), pr.archived ? 'Project restored' : 'Project archived'); reload(); }}>{pr.archived ? 'Restore' : 'Archive'}</button>}</div></div>
      <nav className="tabs" aria-label="Project sections">{tabs.map(([k, l]) => <a key={k} href={`#/projects/${id}/${k}`} className={tab === k ? 'on' : ''}>{l}</a>)}</nav>
      {tab === 'overview' && <Overview p={p} edit={edit} reload={reload} onEdit={() => setModal('edit')} projectStatuses={projectStatuses} />}
      {tab === 'structure' && <Structure p={p} edit={edit} reload={reload} />}
      {tab === 'timeline' && <GanttView p={p} edit={edit} reload={reload} />}
      {tab === 'dependencies' && <Dependencies p={p} edit={edit} reload={reload} />}
      {tab === 'updates' && <Updates p={p} edit={edit} />}
      {tab === 'approvals' && <Approvals p={p} edit={edit} />}
      {tab === 'notes' && <ProjectNotes projectId={p.project.id} projectName={pr.name} />}
      {tab === 'share' && edit && <Share p={p} />}
      {tab === 'excel' && <ExcelTab p={p} edit={edit} reload={reload} />}
      {modal === 'dup' && <DuplicateProject project={pr} onClose={() => setModal(null)} />}{modal === 'edit' && <EditProject p={p} onClose={() => setModal(null)} onSaved={reload} />}
    </div>
  );
}

function EditProject({ p, onClose, onSaved }) {
  const { users, calendars, isAdmin, statuses } = useApp(); const pr = p.project;
  const [f, setF] = useState({ name: pr.name, description: pr.description || '', kickoff_date: pr.kickoff_date || '', expected_completion: pr.expected_completion || '', pm_id: pr.pm_id || '', status_id: pr.status_id || '', calendar_id: pr.calendar_id || '', status_date: pr.status_date || '', note: pr.note || '', members: p.members.map((m) => m.id) });
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const viewers = users.filter((u) => u.role === 'internal_viewer');
  const save = async () => { const r = await act(() => patch(`/api/projects/${pr.id}`, { ...f, pm_id: f.pm_id || null, calendar_id: f.calendar_id || null, status_date: f.status_date || null, members: isAdmin ? f.members : undefined }), 'Project updated'); if (r) { onSaved(); onClose(); } };
  return <Modal title="Edit project" wide onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
    <div className="grid g3"><Field label="Project name"><input type="text" value={f.name} onChange={s('name')} /></Field><Field label="Kick-off date"><input type="date" value={f.kickoff_date} onChange={s('kickoff_date')} /></Field><Field label="Expected completion"><input type="date" value={f.expected_completion} onChange={s('expected_completion')} /></Field>
      <Field label="Project manager"><select value={f.pm_id} onChange={s('pm_id')} disabled={!isAdmin}><option value="">Unassigned</option>{users.filter((u) => u.role !== 'internal_viewer').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Status"><select value={f.status_id} onChange={s('status_id')}>{statuses.filter((x) => x.scope === 'project').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Working calendar"><select value={f.calendar_id} onChange={s('calendar_id')}><option value="">Default calendar</option>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Status date" hint="Progress is measured as of this date. Empty = today"><input type="date" value={f.status_date} onChange={s('status_date')} /></Field></div>
    <div className="grid g2" style={{ marginTop: 14 }}><Field label="Description"><textarea value={f.description} onChange={s('description')} /></Field><Field label="Timeline note" hint="Shown in the Notes column of the Excel export"><textarea value={f.note} onChange={s('note')} /></Field></div>
    {isAdmin && <div style={{ marginTop: 14 }}><h3 style={{ marginBottom: 6 }}>Internal viewers with access</h3><div className="row wrap">{viewers.map((u) => <label key={u.id} className="check"><input type="checkbox" checked={f.members.includes(u.id)} onChange={(e) => setF({ ...f, members: e.target.checked ? [...f.members, u.id] : f.members.filter((x) => x !== u.id) })} />{u.name}</label>)}{!viewers.length && <span className="muted small">No internal viewers yet.</span>}</div></div>}
  </Modal>;
}

function Overview({ p, edit, reload, onEdit, projectStatuses }) {
  const { users } = useApp(); const pr = p.project; const pm = users.find((u) => u.id === pr.pm_id);
  return <div className="grid g-side"><div className="col gap-l">
    <div className="grid g3"><div className="card card-b"><h3>Actual progress</h3><div className="stat-n">{pct(pr.actual_progress)}</div></div><div className="card card-b"><h3>Planned by status date</h3><div className="stat-n">{pct(pr.planned_progress)}</div></div>
      <div className="card card-b"><h3>Gap</h3><div className="stat-n" style={{ color: pr.planned_progress - pr.actual_progress > 0.1 ? 'var(--red)' : 'inherit' }}>{(pr.actual_progress - pr.planned_progress >= 0 ? '+' : '') + Math.round((pr.actual_progress - pr.planned_progress) * 100)} pts</div></div></div>
    <div className="card"><div className="card-h"><h2>Phases</h2>{edit && <button className="btn sm right" onClick={async () => { const r = await act(() => post(`/api/projects/${pr.id}/reschedule`), 'Schedule recalculated'); if (r) reload(); }}>Recalculate schedule</button>}</div>
      <div className="scroll-x"><table className="t"><thead><tr><th>Phase</th><th>Health</th><th>Progress</th><th>Planned</th></tr></thead><tbody>{p.phases.map((ph) => <tr key={ph.id}><td><b>{ph.name}</b>{ph.subtitle && <span className="muted"> – {ph.subtitle}</span>}</td><td><HealthChip h={ph.health} /></td><td style={{ minWidth: 160 }}><Progress planned={ph.planned_progress} actual={ph.actual_progress} health={ph.health} /></td><td className="small nowrap">{fmt(ph.planned_start)} → {fmt(ph.planned_end)}</td></tr>)}</tbody></table>{!p.phases.length && <Empty>No phases yet — add them under “Phases &amp; tasks”.</Empty>}</div></div></div>
    <div className="card"><div className="card-h"><h2>Details</h2>{edit && <button className="btn sm right" onClick={onEdit}>Edit</button>}</div><div className="card-b col small">
      {pr.description && <div>{pr.description}</div>}<Row l="Client" v={p.client.name} /><Row l="Project manager" v={pm?.name || '—'} /><Row l="Kick-off" v={fmt(pr.kickoff_date)} /><Row l="Planned" v={`${fmt(pr.planned_start)} → ${fmt(pr.planned_end)}`} /><Row l="Expected completion" v={fmt(pr.expected_completion)} />
      <Row l="Working week" v={`${p.calendar.name || 'Default'} · off: ${p.calendar.weekend.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ') || 'none'}`} />{p.members.length > 0 && <Row l="Viewers" v={p.members.map((m) => m.name).join(', ')} />}</div></div></div>;
}
const Row = ({ l, v }) => <div className="row"><span className="muted" style={{ width: 130 }}>{l}</span><span>{v}</span></div>;

// ---------------- Structure ----------------
export function TaskForm({ p, task, phaseId, onClose, onSaved }) {
  const { users, statuses } = useApp(); const isNew = !task?.id;
  const [f, setF] = useState({ kind: 'task', name: '', phase_id: phaseId || p.phases[0]?.id, planned_start: '', duration: '', actual_start: '', actual_end: '', actual_progress: 0, status_id: '', owner_id: '', owner_name: '', responsible_party: 'trendlix', client_visible: true, description: '', ...(task ? { ...task, planned_start: task.planned_start || '', duration: task.duration || '', actual_start: task.actual_start || '', actual_end: task.actual_end || '', status_id: task.status_id || '', owner_id: task.owner_id || '', owner_name: task.owner_name || '', description: task.description || '' } : {}) });
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const ms = f.kind === 'milestone'; const list = statuses.filter((x) => x.scope === (ms ? 'milestone' : 'task'));
  const save = async () => {
    const body = { kind: f.kind, name: f.name, description: f.description, planned_start: f.planned_start || undefined, duration: ms ? 1 : (f.duration || undefined), actual_start: f.actual_start || null, actual_end: f.actual_end || null, actual_progress: Number(f.actual_progress) || 0,
      status_id: list.some((x) => x.id === Number(f.status_id)) ? Number(f.status_id) : undefined, owner_id: f.owner_id || null, owner_name: f.owner_name || null, responsible_party: f.responsible_party, client_visible: f.client_visible };
    const r = await act(() => (isNew ? post(`/api/projects/${p.project.id}/tasks`, { ...body, phase_id: Number(f.phase_id) }) : patch(`/api/tasks/${task.id}`, body)), 'Saved');
    if (r) { if (r.shifted?.length) toast(`Saved — ${r.shifted.length} dependent task(s) moved`); if (!isNew && Number(f.phase_id) !== task.phase_id) await act(() => post(`/api/tasks/${task.id}/move`, { phase_id: Number(f.phase_id) })); onSaved(); onClose(); }
  };
  return <Modal title={isNew ? 'Add task' : 'Edit task'} wide onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name}>Save</button></>}>
    <div className="grid g3">
      <div style={{ gridColumn: 'span 2' }}><Field label="Name"><input type="text" value={f.name} onChange={s('name')} autoFocus /></Field></div>
      <Field label="Type"><select value={f.kind} onChange={s('kind')}><option value="task">Task</option><option value="milestone">Milestone</option></select></Field>
      <Field label="Phase"><select value={f.phase_id} onChange={s('phase_id')}>{p.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name}{ph.subtitle ? ` – ${ph.subtitle}` : ''}</option>)}</select></Field>
      <Field label={ms ? 'Date' : 'Planned start'}><input type="date" value={f.planned_start} onChange={s('planned_start')} /></Field>
      {!ms && <Field label="Duration (working days)" hint={task?.planned_end ? `Ends ${fmt(task.planned_end)}` : 'End date is calculated from the working calendar'}><input type="number" min="1" value={f.duration} onChange={s('duration')} /></Field>}
      <Field label="Status"><select value={f.status_id} onChange={s('status_id')}><option value="">Default</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Actual progress (%)" hint="Recorded work completed — not elapsed time"><input type="number" min="0" max="100" value={Math.round(f.actual_progress * 100)} onChange={(e) => setF({ ...f, actual_progress: Math.max(0, Math.min(100, Number(e.target.value))) / 100 })} /></Field>
      <Field label="Actual start"><input type="date" value={f.actual_start} onChange={s('actual_start')} /></Field><Field label="Actual end"><input type="date" value={f.actual_end} onChange={s('actual_end')} /></Field>
      <Field label="Owner (team member)"><select value={f.owner_id} onChange={s('owner_id')}><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Owner (other / external)"><input type="text" value={f.owner_name} onChange={s('owner_name')} /></Field>
      <Field label="Responsible party"><select value={f.responsible_party} onChange={s('responsible_party')}>{Object.entries(PARTY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
    </div>
    <div style={{ marginTop: 14 }}><Field label="Description"><textarea value={f.description} onChange={s('description')} /></Field></div>
    <label className="check" style={{ marginTop: 12 }}><input type="checkbox" checked={!!f.client_visible} onChange={(e) => setF({ ...f, client_visible: e.target.checked })} /> Eligible to appear in the client portal (only if the link’s visibility settings allow tasks)</label>
  </Modal>;
}

function Structure({ p, edit, reload }) {
  const { statuses } = useApp(); const [tf, setTf] = useState(null); const [pf, setPf] = useState(null);
  const sOf = (kind) => statuses.filter((s) => s.scope === (kind === 'milestone' ? 'milestone' : 'task'));
  const run = async (fn, ok) => { const r = await act(fn, ok); if (r !== undefined) reload(); };
  const movePhase = (i, dir) => { const ids = p.phases.map((x) => x.id); const j = i + dir; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; run(() => post(`/api/projects/${p.project.id}/phases/reorder`, { ids })); };
  const moveTask = (t, list, i, dir) => { const j = i + dir; if (j < 0 || j >= list.length) return; run(() => post(`/api/tasks/${t.id}/move`, { phase_id: t.phase_id, index: j })); };
  return <div>
    {edit && <div className="row" style={{ marginBottom: 14 }}><button className="btn primary" onClick={() => setPf({})}><Icon n="plus" /> Add phase</button><button className="btn" disabled={!p.phases.length} onClick={() => setTf({ phaseId: p.phases[0]?.id })}><Icon n="plus" /> Add task</button></div>}
    <div className="card scroll-x"><table className="t"><thead><tr><th>Task</th><th>Planned</th><th>Days</th><th>Actual %</th><th>Status</th><th>Health</th><th>Owner</th>{edit && <th />}</tr></thead><tbody>
      {p.phases.map((ph, pi) => { const list = p.tasks.filter((t) => t.phase_id === ph.id); return [
        <tr key={'p' + ph.id} className="phase-row"><td colSpan={edit ? 3 : 3}>{ph.name}{ph.subtitle && <span className="muted" style={{ fontWeight: 400 }}> – {ph.subtitle}</span>}</td><td><span className="mono">{pct(ph.actual_progress)}</span></td><td>{edit ? <select value={ph.status_id || ''} onChange={(e) => run(() => patch(`/api/phases/${ph.id}`, { status_id: Number(e.target.value) }))} style={{ width: 130 }}>{statuses.filter((s) => s.scope === 'phase').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : <StatusChip id={ph.status_id} statuses={statuses} />}</td><td><HealthChip h={ph.health} /></td><td />
          {edit && <td className="nowrap"><button className="btn icon sm ghost" title="Add task" onClick={() => setTf({ phaseId: ph.id })}><Icon n="plus" s={15} /></button><button className="btn icon sm ghost" title="Rename" onClick={() => setPf(ph)}><Icon n="edit" s={15} /></button><button className="btn icon sm ghost" title="Duplicate phase" onClick={() => run(() => post(`/api/phases/${ph.id}/duplicate`), 'Phase duplicated')}><Icon n="copy" s={15} /></button><button className="btn icon sm ghost" title="Move up" onClick={() => movePhase(pi, -1)}><Icon n="up" s={15} /></button><button className="btn icon sm ghost" title="Move down" onClick={() => movePhase(pi, 1)}><Icon n="down" s={15} /></button><button className="btn icon sm ghost danger" title="Delete phase" onClick={() => confirm(`Delete “${ph.name}” and its ${list.length} task(s)?`) && run(() => del(`/api/phases/${ph.id}`), 'Phase deleted')}><Icon n="trash" s={15} /></button></td>}</tr>,
        ...list.map((t, i) => <tr key={t.id}><td style={{ minWidth: 300 }}><div className="task-name"><span className="kind">{t.kind === 'milestone' ? <Icon n="diamond" s={13} /> : ''}</span><span>{t.name}</span>{t.responsible_party !== 'trendlix' && <span className="chip" style={{ '--c': t.responsible_party === 'client' ? 'var(--blue)' : t.responsible_party === 'third_party' ? 'var(--amber)' : 'var(--purple)' }}>{PARTY[t.responsible_party]}</span>}{t.overdue && <span className="small nowrap" style={{ color: 'var(--red)' }}>overdue</span>}</div></td>
          <td className="small nowrap">{fmt(t.planned_start)} → {fmt(t.planned_end)}</td><td className="mono">{t.kind === 'milestone' ? '◆' : t.duration}</td>
          <td style={{ width: 150 }}>{edit ? <input type="number" min="0" max="100" defaultValue={Math.round(t.actual_progress * 100)} key={t.actual_progress} style={{ width: 70 }} onBlur={(e) => { const v = Math.max(0, Math.min(100, Number(e.target.value))) / 100; if (v !== t.actual_progress) run(() => patch(`/api/tasks/${t.id}`, { actual_progress: v })); }} aria-label={`Actual progress for ${t.name}`} /> : pct(t.actual_progress)}</td>
          <td>{edit ? <select value={t.status_id || ''} onChange={(e) => run(() => patch(`/api/tasks/${t.id}`, { status_id: Number(e.target.value) }))} style={{ width: 130, borderLeft: `4px solid ${statuses.find((s) => s.id === t.status_id)?.color || '#ccc'}` }}>{sOf(t.kind).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : <StatusChip id={t.status_id} statuses={statuses} />}</td>
          <td><HealthChip h={t.health} /></td><td className="small">{t.owner_name || '—'}</td>
          {edit && <td className="nowrap"><button className="btn icon sm ghost" title="Edit" onClick={() => setTf({ task: t })}><Icon n="edit" s={15} /></button><button className="btn icon sm ghost" title="Duplicate" onClick={() => run(() => post(`/api/tasks/${t.id}/duplicate`), 'Task duplicated')}><Icon n="copy" s={15} /></button><button className="btn icon sm ghost" title="Move up" onClick={() => moveTask(t, list, i, -1)}><Icon n="up" s={15} /></button><button className="btn icon sm ghost" title="Move down" onClick={() => moveTask(t, list, i, 1)}><Icon n="down" s={15} /></button><button className="btn icon sm ghost danger" title="Delete" onClick={() => confirm(`Delete “${t.name}”?`) && run(() => del(`/api/tasks/${t.id}`), 'Task deleted')}><Icon n="trash" s={15} /></button></td>}</tr>)]; })}
    </tbody></table>{!p.phases.length && <Empty>Start by adding a phase, then add tasks and milestones to it.</Empty>}</div>
    {tf && <TaskForm p={p} task={tf.task} phaseId={tf.phaseId} onClose={() => setTf(null)} onSaved={reload} />}
    {pf && <PhaseForm p={p} phase={pf} onClose={() => setPf(null)} onSaved={reload} />}
  </div>;
}
function PhaseForm({ p, phase, onClose, onSaved }) {
  const [f, setF] = useState({ name: phase.name || '', subtitle: phase.subtitle || '' });
  const save = async () => { const r = await act(() => (phase.id ? patch(`/api/phases/${phase.id}`, f) : post(`/api/projects/${p.project.id}/phases`, f)), 'Phase saved'); if (r) { onSaved(); onClose(); } };
  return <Modal title={phase.id ? 'Edit phase' : 'Add phase'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name}>Save</button></>}>
    <div className="col"><Field label="Phase name"><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="Phase 1" /></Field><Field label="Subtitle" hint="Shown under the phase name, e.g. “Static Website”"><input type="text" value={f.subtitle} onChange={(e) => setF({ ...f, subtitle: e.target.value })} /></Field></div></Modal>;
}

// ---------------- Dependencies ----------------
function Dependencies({ p, edit, reload }) {
  const [m, setM] = useState(false); const name = (id) => p.tasks.find((t) => t.id === id)?.name || '?';
  return <div className="card"><div className="card-h"><h2>Task dependencies</h2>{edit && <button className="btn sm primary right" onClick={() => setM(true)}><Icon n="plus" s={14} /> Add dependency</button>}</div><div className="scroll-x"><table className="t"><thead><tr><th>Predecessor</th><th>→ Successor</th><th>Type</th><th>Responsible</th><th>Third party</th><th>Status</th><th>Client sees</th>{edit && <th />}</tr></thead><tbody>
    {p.dependencies.map((d) => <tr key={d.id}><td>{name(d.predecessor_id)}</td><td>{name(d.successor_id)}</td><td className="small">{d.type}{d.lag ? ` ${d.lag > 0 ? '+' : ''}${d.lag}d` : ''}</td><td>{PARTY[d.responsible_party]}</td><td className="small">{d.third_party_name ? `${d.third_party_name}${d.dependency_type ? ` · ${d.dependency_type}` : ''}` : '—'}</td>
      <td>{edit ? <select value={d.dep_status} onChange={async (e) => { await act(() => patch(`/api/dependencies/${d.id}`, { dep_status: e.target.value })); reload(); }} style={{ width: 120 }}>{['pending', 'in progress', 'received', 'blocked'].map((x) => <option key={x}>{x}</option>)}</select> : d.dep_status}</td>
      <td>{edit ? <input type="checkbox" checked={d.client_visible} onChange={async (e) => { await act(() => patch(`/api/dependencies/${d.id}`, { client_visible: e.target.checked })); reload(); }} aria-label="Visible to client if dependencies are shown" /> : d.client_visible ? 'Yes' : 'No'}</td>
      {edit && <td><button className="btn icon sm ghost danger" onClick={async () => { await act(() => del(`/api/dependencies/${d.id}`), 'Removed'); reload(); }}><Icon n="trash" s={15} /></button></td>}</tr>)}</tbody></table>
    {!p.dependencies.length && <Empty>No dependencies defined.</Empty>}</div>{m && <DepForm p={p} onClose={() => setM(false)} onSaved={reload} />}</div>;
}
function DepForm({ p, onClose, onSaved }) {
  const [f, setF] = useState({ predecessor_id: '', successor_id: '', type: 'FS', lag: 0, responsible_party: 'trendlix', third_party_name: '', dependency_type: '', client_visible: false }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const r = await act(() => post(`/api/projects/${p.project.id}/dependencies`, { ...f, predecessor_id: Number(f.predecessor_id), successor_id: Number(f.successor_id), lag: Number(f.lag) }), 'Dependency added'); if (r) { if (r.shifted?.length) toast(`${r.shifted.length} task(s) rescheduled`); onSaved(); onClose(); } };
  const opts = p.tasks.map((t) => <option key={t.id} value={t.id}>{t.name.slice(0, 70)}</option>);
  return <Modal title="Add dependency" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.predecessor_id || !f.successor_id}>Add</button></>}>
    <div className="grid g2"><Field label="Predecessor (must happen first)"><select value={f.predecessor_id} onChange={s('predecessor_id')}><option value="">Select…</option>{opts}</select></Field><Field label="Successor"><select value={f.successor_id} onChange={s('successor_id')}><option value="">Select…</option>{opts}</select></Field>
      <Field label="Type"><select value={f.type} onChange={s('type')}><option value="FS">Finish → Start</option><option value="SS">Start → Start</option><option value="FF">Finish → Finish</option></select></Field><Field label="Lag (working days)"><input type="number" value={f.lag} onChange={s('lag')} /></Field>
      <Field label="Responsible party"><select value={f.responsible_party} onChange={s('responsible_party')}>{Object.entries(PARTY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      {f.responsible_party === 'third_party' && <><Field label="Third-party name"><input type="text" value={f.third_party_name} onChange={s('third_party_name')} /></Field><Field label="Dependency type" hint="e.g. Payment gateway, hosting, content"><input type="text" value={f.dependency_type} onChange={s('dependency_type')} /></Field></>}</div>
    <label className="check" style={{ marginTop: 12 }}><input type="checkbox" checked={f.client_visible} onChange={(e) => setF({ ...f, client_visible: e.target.checked })} /> May be shown in the client portal (when dependencies are enabled for the link)</label>
  </Modal>;
}

// ---------------- Updates + deliverables ----------------
function Updates({ p, edit }) {
  const u = useLoad(() => get(`/api/projects/${p.project.id}/updates`), [p.project.id]); const fl = useLoad(() => get(`/api/projects/${p.project.id}/files`), [p.project.id]); const [t, setT] = useState(''); const [cv, setCv] = useState(false);
  const add = async () => { if (await act(() => post(`/api/projects/${p.project.id}/updates`, { body: t, client_visible: cv }), 'Update posted')) { setT(''); u.reload(); } };
  const up = async (file) => { if (!file) return; await act(() => upload(`/api/files?owner_type=project&owner_id=${p.project.id}&name=${encodeURIComponent(file.name)}`, file), 'File uploaded'); fl.reload(); };
  return <div className="grid g2"><div className="card"><div className="card-h"><h2>Project updates</h2></div><div className="card-b col">
    {edit && <div className="col gap-s"><textarea placeholder="Write a status update…" value={t} onChange={(e) => setT(e.target.value)} /><div className="row"><label className="check"><input type="checkbox" checked={cv} onChange={(e) => setCv(e.target.checked)} /> Visible to client (when updates are enabled)</label><button className="btn primary sm right" disabled={!t.trim()} onClick={add}>Post</button></div></div>}
    {(u.data || []).map((x) => <div key={x.id} className="panel card-b"><div className="small muted row">{fmtDT(x.created_at)} · {x.author}{x.client_visible ? <span className="chip" style={{ '--c': 'var(--blue)' }}>Client visible</span> : <span className="chip" style={{ '--c': 'var(--grey)' }}>Internal</span>}{edit && <button className="btn icon sm ghost danger right" onClick={async () => { await act(() => del(`/api/updates/${x.id}`)); u.reload(); }}><Icon n="trash" s={14} /></button>}</div><div style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{x.body}</div></div>)}
    {u.data && !u.data.length && <Empty>No updates yet.</Empty>}</div></div>
    <div className="card"><div className="card-h"><h2>Deliverables &amp; attachments</h2>{edit && <label className="btn sm right"><input type="file" hidden onChange={(e) => up(e.target.files[0])} /><Icon n="upload" s={14} /> Upload</label>}</div><div className="card-b col gap-s">
      {(fl.data || []).map((f) => <div key={f.id} className="row"><a href={`/api/files/${f.id}/download`}>{f.name}</a><span className="small muted">{Math.ceil(f.size / 1024)} KB</span>{edit && <><label className="check small right"><input type="checkbox" checked={f.client_visible} onChange={async (e) => { await act(() => patch(`/api/files/${f.id}`, { client_visible: e.target.checked })); fl.reload(); }} /> Client</label><button className="btn icon sm ghost danger" onClick={async () => { if (confirm('Delete this file?')) { await act(() => del(`/api/files/${f.id}`)); fl.reload(); } }}><Icon n="trash" s={14} /></button></>}</div>)}
      {fl.data && !fl.data.length && <span className="muted small">No files.</span>}</div></div></div>;
}

// ---------------- Share (client portal) ----------------
export const VIS = [['overview', 'Project overview'], ['status', 'Project status & health'], ['progress', 'Overall progress'], ['phases', 'Phases'], ['tasks', 'Tasks & activities'], ['percentages', 'Task completion percentages'], ['plannedDates', 'Planned dates & Gantt'], ['milestones', 'Milestones'], ['dependencies', 'Dependencies'], ['thirdParty', 'Third-party information'], ['updates', 'Project updates'], ['deliverables', 'Deliverables & attachments'], ['approvals', 'Approvals received']];
function Share({ p }) {
  const l = useLoad(() => get(`/api/projects/${p.project.id}/share-links`), [p.project.id]); const [m, setM] = useState(null); const [url, setUrl] = useState(null);
  return <div className="col gap-l"><div className="alert">Clients open a unique read-only link — no login. Nothing is visible unless you switch it on below. Links can be revoked, regenerated or set to expire.</div>
    <div className="row"><button className="btn primary" onClick={() => setM({})}><Icon n="link" s={15} /> Create client link</button></div>
    {(l.data || []).map((x) => <div key={x.id} className="card"><div className="card-h"><h2>{x.label || 'Client link'}</h2><span className="chip" style={{ '--c': x.active ? 'var(--green)' : 'var(--red)' }}>{x.revoked_at ? 'Revoked' : x.active ? 'Active' : 'Expired'}</span><span className="small muted">…{x.token_hint} · {x.expires_at ? `expires ${fmt(x.expires_at)}` : 'no expiry'} · {x.last_viewed_at ? `last opened ${fmtDT(x.last_viewed_at)}` : 'never opened'}</span>
      <div className="row right"><button className="btn sm" onClick={() => setM(x)}>Visibility</button><button className="btn sm" onClick={async () => { if (!confirm('Regenerate? The current link stops working.')) return; const r = await act(() => post(`/api/share-links/${x.id}/regenerate`)); if (r) { setUrl(r.url); l.reload(); } }}>Regenerate</button>{!x.revoked_at && <button className="btn sm danger" onClick={async () => { await act(() => post(`/api/share-links/${x.id}/revoke`), 'Link revoked'); l.reload(); }}>Revoke</button>}<button className="btn icon sm ghost danger" onClick={async () => { if (confirm('Delete this link permanently?')) { await act(() => del(`/api/share-links/${x.id}`)); l.reload(); } }}><Icon n="trash" s={14} /></button></div></div>
      <div className="card-b row wrap small">{VIS.filter(([k]) => x.visibility[k]).map(([k, lab]) => <span key={k} className="tag">{lab}</span>)}{!Object.values(x.visibility).some(Boolean) && <span className="muted">Nothing is visible yet.</span>}</div></div>)}
    {m && <LinkForm p={p} link={m} onClose={() => setM(null)} onDone={(u2) => { l.reload(); if (u2) setUrl(u2); }} />}
    {url && <Modal title="Client link" onClose={() => setUrl(null)} footer={<button className="btn primary" onClick={() => setUrl(null)}>Done</button>}><p>Copy this link now — for security it is shown only once and cannot be retrieved later (you can regenerate it).</p><div className="row"><input type="text" readOnly value={url} onFocus={(e) => e.target.select()} /><button className="btn" onClick={() => copyText(url)}><Icon n="copy" s={15} /> Copy</button></div></Modal>}</div>;
}
function LinkForm({ p, link, onClose, onDone }) {
  const [vis, setVis] = useState({ ...link.visibility }); const [label, setLabel] = useState(link.label || ''); const [exp, setExp] = useState(link.expires_at ? link.expires_at.slice(0, 10) : '');
  const save = async () => { const body = { label, visibility: vis, expires_at: exp || null }; const r = await act(() => (link.id ? patch(`/api/share-links/${link.id}`, body) : post(`/api/projects/${p.project.id}/share-links`, body)), 'Saved'); if (r) { onDone(r.url); onClose(); } };
  return <Modal title={link.id ? 'Link visibility' : 'New client link'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>{link.id ? 'Save' : 'Create link'}</button></>}>
    <div className="grid g2" style={{ marginBottom: 14 }}><Field label="Label" hint="Internal only"><input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Elite Home steering group" /></Field><Field label="Expires" hint="Optional"><input type="date" value={exp} onChange={(e) => setExp(e.target.value)} /></Field></div>
    <h3 style={{ marginBottom: 8 }}>What the client can see</h3><div className="grid g2">{VIS.map(([k, lab]) => <label key={k} className="check"><input type="checkbox" checked={!!vis[k]} onChange={(e) => setVis({ ...vis, [k]: e.target.checked })} />{lab}</label>)}</div>
    <div className="alert small" style={{ marginTop: 14 }}>Individual tasks, dependencies and files also have their own “client” switch. Internal updates, owners, descriptions and weights are never exposed.</div></Modal>;
}

// ---------------- Excel ----------------
function ExcelTab({ p, edit, reload }) {
  const { config } = useApp();
  const chk = useLoad(() => get(`/api/projects/${p.project.id}/export-check`).catch((e) => ({ error: e.message })), [p.project.id, p.tasks.length]);
  const up = async (file) => { if (!file) return; await act(() => upload(`/api/projects/${p.project.id}/template?name=${encodeURIComponent(file.name)}`, file), 'Template replaced'); reload(); };
  return <div className="grid g2"><div className="card"><div className="card-h"><h2>Export template</h2></div><div className="card-b col small">
    <p style={{ margin: 0 }}>Exports are produced from the original workbook design: sheet names, widths, fonts, colours, merged cells, conditional formatting, formulas and the Gantt grid are preserved; only the project data is filled in.</p>
    <div className="row"><b>In use:</b> {p.excel_template?.name || 'none'}</div>
    <div className="row wrap"><a className="btn primary" href={`/api/projects/${p.project.id}/export`}><Icon n="dl" /> Download Excel</a>{config?.pdf && <a className="btn" href={`/api/projects/${p.project.id}/export?format=pdf`}>Download PDF</a>}{edit && <label className="btn"><input type="file" accept=".xlsx" hidden onChange={(e) => up(e.target.files[0])} /><Icon n="upload" s={15} /> Replace template…</label>}</div></div></div>
    <div className="card"><div className="card-h"><h2>Export check</h2></div><div className="card-b col small">{chk.data?.error ? <div className="alert err">{chk.data.error}</div> : chk.data ? <>
      <div>{chk.data.extendedWeeks ? `The Gantt grid will be extended by ${chk.data.extendedWeeks} week(s) to cover this schedule.` : 'The schedule fits the template’s Gantt grid.'}</div>
      {chk.data.warnings.length ? <><b>{chk.data.warnings.length} row(s) use fixed dates instead of formulas:</b><ul style={{ margin: 0, paddingLeft: 18 }}>{chk.data.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}</ul></> : <div>All planned dates are written as live formulas.</div>}</> : 'Checking…'}</div></div></div>;
}

// ---------------- Approvals received outside the portal ----------------
const METHODS = { email: 'Email', meeting: 'Meeting', phone: 'Phone call', signed_document: 'Signed document', message: 'Message / chat', other: 'Other' };
function Approvals({ p, edit }) {
  const l = useLoad(() => get(`/api/projects/${p.project.id}/approvals`), [p.project.id]); const [m, setM] = useState(null);
  return <div className="card"><div className="card-h"><span className="ic"><Icon n="approve" s={16} /></span><h2>Approvals received</h2><span className="small muted">Clients never approve inside the portal — record approvals you received by email, meeting, phone or signed document.</span>
    {edit && <button className="btn sm primary right" onClick={() => setM({})}><Icon n="plus" s={14} /> Record approval</button>}</div>
    <div className="scroll-x"><table className="t"><thead><tr><th>What was approved</th><th>Approved by</th><th>Date</th><th>How</th><th>Reference</th><th>Recorded by</th><th>Client sees</th>{edit && <th />}</tr></thead><tbody>
      {(l.data || []).map((a) => <tr key={a.id}><td><b>{a.title}</b>{a.task_name && <div className="small muted">{a.task_name}</div>}{a.note && <div className="small soft">{a.note}</div>}</td><td>{a.approved_by}</td><td className="nowrap">{fmt(a.approved_on)}</td><td>{METHODS[a.method]}</td><td className="small">{a.reference || '—'}</td><td className="small muted">{a.recorded_by_name || '—'}</td>
        <td>{edit ? <input type="checkbox" checked={a.client_visible} onChange={async (e) => { await act(() => patch(`/api/approvals/${a.id}`, { client_visible: e.target.checked })); l.reload(); }} aria-label="Show to client when approvals are enabled for the link" /> : a.client_visible ? 'Yes' : 'No'}</td>
        {edit && <td className="nowrap"><button className="btn icon sm ghost" onClick={() => setM(a)} aria-label="Edit"><Icon n="edit" s={15} /></button><button className="btn icon sm ghost danger" aria-label="Delete" onClick={async () => { if (confirm('Delete this approval record?')) { await act(() => del(`/api/approvals/${a.id}`), 'Deleted'); l.reload(); } }}><Icon n="trash" s={15} /></button></td>}</tr>)}
    </tbody></table>{l.data && !l.data.length && <Empty>No approvals recorded yet.</Empty>}</div>
    {m && <ApprovalForm p={p} a={m} onClose={() => setM(null)} onSaved={l.reload} />}</div>;
}
function ApprovalForm({ p, a, onClose, onSaved }) {
  const [f, setF] = useState({ title: '', approved_by: '', approved_on: new Date().toISOString().slice(0, 10), method: 'email', client_visible: false, ...a, task_id: a.task_id || '', reference: a.reference || '', note: a.note || '' }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const body = { ...f, task_id: f.task_id ? Number(f.task_id) : null }; const r = await act(() => (a.id ? patch(`/api/approvals/${a.id}`, body) : post(`/api/projects/${p.project.id}/approvals`, body)), 'Approval saved'); if (r) { onSaved(); onClose(); } };
  return <Modal title={a.id ? 'Edit approval' : 'Record approval'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.title || !f.approved_by || !f.approved_on} onClick={save}>Save</button></>}>
    <div className="grid g2"><div style={{ gridColumn: '1 / -1' }}><Field label="What was approved"><input type="text" value={f.title} onChange={s('title')} autoFocus placeholder="e.g. UI/UX prototypes v2" /></Field></div>
      <Field label="Approved by (client contact)"><input type="text" value={f.approved_by} onChange={s('approved_by')} /></Field><Field label="Approval date"><input type="date" value={f.approved_on} onChange={s('approved_on')} /></Field>
      <Field label="Received via"><select value={f.method} onChange={s('method')}>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Related task / milestone" hint="Optional"><select value={f.task_id} onChange={s('task_id')}><option value="">—</option>{p.tasks.map((t) => <option key={t.id} value={t.id}>{t.name.slice(0, 70)}</option>)}</select></Field>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Reference" hint="Internal — e.g. email subject or document number"><input type="text" value={f.reference} onChange={s('reference')} /></Field></div>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Internal note"><textarea value={f.note} onChange={s('note')} /></Field></div></div>
    <label className="check" style={{ marginTop: 12 }}><input type="checkbox" checked={!!f.client_visible} onChange={(e) => setF({ ...f, client_visible: e.target.checked })} /> Show in the client portal (title, approver, date and method only — when the link allows approvals)</label></Modal>;
}
