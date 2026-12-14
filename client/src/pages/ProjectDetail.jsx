import { useState, useEffect, useMemo, useRef } from 'react';
import { useApp, useLoad, Modal, Field, VField, Empty, HealthChip, StatusChip, Progress, Icon, NameLink, act, go, fmt, fmtDT, pct, toast, copyText, PARTY, HEALTH, href, emailError, phoneError, todayISO, Avatars, Avatar, TypeChip, MentionInput, MentionText, ROLE_LABEL } from '../ui.jsx';
import { get, post, patch, put, del, upload } from '../api.js';
import { DuplicateProject } from './Projects.jsx';
import { GanttView } from './GanttPage.jsx';
import { ProjectNotes } from './Notes.jsx';
import { PortalView } from './Portal.jsx';
import { treeOrder } from '../Gantt.jsx';
import { BoardView, CalendarView, LanesView, WorkloadView, TeamView, ActivityView } from './Views.jsx';
import { MilestonesTab, ClientUpdatesTab } from './ClientItems.jsx';
import { ProjectPeople } from './People.jsx';

/** After “show to client”: the item waits for approval in Client updates. */
export const shareToast = (r) => { if (r?.pending_client_update) toast('Sent for approval — it reaches the client once published from Client updates'); };
// Task views share one set of task records; each is a different way of looking at them.
export const VIEWS = [['structure', 'List', 'list'], ['board', 'Board', 'board'], ['calendar', 'Calendar', 'calendar'], ['timeline', 'Gantt', 'gantt'], ['lanes', 'Timeline', 'timeline'], ['workload', 'Workload', 'reports'], ['team', 'Team', 'team'], ['activity', 'Activity', 'pulse']];
const TABS = [['overview', 'Overview'], ['structure', 'Tasks'], ['milestones', 'Milestones & deliverables'], ['client-updates', 'Client updates', 'edit'], ['dependencies', 'Dependencies'], ['updates', 'Updates & files'], ['approvals', 'Approvals'], ['notes', 'My notes & to-dos'], ['people', 'People', 'edit'], ['share', 'Client view & link', 'edit'], ['excel', 'Excel']];

export default function ProjectDetail({ id, tab, query = {} }) {
  const app = useApp(); const d = useLoad(() => get(`/api/projects/${id}`), [id]); const [modal, setModal] = useState(null);
  if (d.error) return <div className="page"><div className="alert err">{d.error.message}</div></div>; const p = d.data; if (!p) return <div className="page" />;
  const { project: pr } = p; const edit = p.can_edit; const work = p.can_work; const reload = d.reload;
  const own = p.assigned_only; // ClickUp-style "assigned tasks only" access: just their tasks, in the task views
  const tabs = own ? [['structure', 'My tasks here']] : TABS.filter(([, , need]) => !need || edit); const views = own ? VIEWS.filter(([k]) => ['structure', 'board', 'calendar', 'timeline'].includes(k)) : VIEWS;
  const isView = views.some(([k]) => k === tab); const known = isView || tabs.some(([k]) => k === tab) ? tab : own ? 'structure' : 'overview'; // an unknown tab in a link falls back to the overview
  const projectStatuses = app.statuses.filter((s) => s.scope === 'project');
  return (
    <div className="page">
      <div className="crumbs"><a href="#/projects">Projects</a> / <a href={href.client(p.client.id)}>{p.client.name}</a></div>
      <div className="page-head"><div><h1>{pr.name}{pr.is_template && <span className="chip" style={{ '--c': 'var(--accent)', marginLeft: 10, verticalAlign: 'middle' }}>Template</span>}{pr.archived && <span className="chip" style={{ '--c': 'var(--grey)', marginLeft: 10, verticalAlign: 'middle' }}>Archived</span>}</h1>
        <div className="row wrap" style={{ marginTop: 8 }}><HealthChip h={pr.health} /><StatusChip id={pr.status_id} statuses={app.statuses} /><span className="muted small">Status date {fmt(pr.status_date_effective)}</span>{!work && <span className="chip plain" style={{ '--c': 'var(--grey)' }}>{p.can_comment ? 'View and comment' : 'View only'}</span>}</div></div>
        <div className="row right wrap">
          {!own && <><a className="btn" href={`#/messages?new=1&project=${pr.id}`} title="Start a project thread"><Icon n="msg" /> Thread</a>
          {p.tasks.length ? <><a className="btn" href={`/api/projects/${id}/export`}><Icon n="excel" /> Excel</a>{app.config?.pdf && <a className="btn" href={`/api/projects/${id}/export?format=pdf`}><Icon n="dl" /> PDF</a>}</> : <button className="btn" disabled title="Add at least one task to export"><Icon n="excel" /> Excel</button>}
          </>}{app.isPM && <button className="btn" onClick={() => setModal('dup')}><Icon n="copy" /> Duplicate</button>}
          {edit && <button className="btn" onClick={async () => { await act(() => post(`/api/projects/${id}/archive`, { archived: !pr.archived }), pr.archived ? 'Project restored' : 'Project archived'); reload(); }}>{pr.archived ? 'Restore' : 'Archive'}</button>}</div></div>
      <nav className="tabs" aria-label="Project sections">{tabs.map(([k, l]) => <a key={k} href={`#/projects/${id}/${k}`} className={known === k || (k === 'structure' && isView) ? 'on' : ''}>{l}</a>)}</nav>
      {own && <div className="alert" style={{ marginBottom: 12 }}>You can see the tasks assigned to you in this project. Ask the project manager if you need access to the whole project.</div>}
      {(isView || own) && <nav className="subnav" aria-label="Task views">{views.map(([k, l, i]) => <a key={k} href={`#/projects/${id}/${k}`} className={known === k ? 'on' : ''}><Icon n={i} s={14} />{l}</a>)}</nav>}
      {known === 'overview' && <Overview p={p} edit={edit} reload={reload} onEdit={() => setModal('edit')} projectStatuses={projectStatuses} />}
      {known === 'structure' && <Structure p={p} edit={edit} work={work && !own} reload={reload} query={query} />}
      {known === 'board' && <BoardView p={p} work={work} reload={reload} query={query} />}
      {known === 'calendar' && <CalendarView p={p} work={work} reload={reload} query={query} />}
      {known === 'timeline' && <GanttView p={p} edit={work} reload={reload} />}
      {known === 'lanes' && <LanesView p={p} work={work} reload={reload} query={query} />}
      {known === 'workload' && <WorkloadView p={p} work={work} reload={reload} query={query} />}
      {known === 'team' && <TeamView p={p} work={work} reload={reload} query={query} />}
      {known === 'activity' && <ActivityView p={p} />}
      {known === 'milestones' && <MilestonesTab p={p} edit={edit} reload={reload} query={query} />}
      {known === 'client-updates' && edit && <ClientUpdatesTab p={p} reload={reload} query={query} />}
      {known === 'dependencies' && <Dependencies p={p} edit={edit} reload={reload} />}
      {known === 'updates' && <Updates p={p} edit={edit} />}
      {known === 'approvals' && <Approvals p={p} edit={edit} />}
      {known === 'notes' && <ProjectNotes projectId={p.project.id} projectName={pr.name} />}
      {known === 'share' && edit && <ClientViewTab p={p} reload={reload} />}
      {known === 'people' && edit && <ProjectPeople p={p} reload={reload} />}
      {known === 'excel' && <ExcelTab p={p} edit={edit} reload={reload} />}
      {modal === 'dup' && <DuplicateProject project={pr} onClose={() => setModal(null)} />}{modal === 'edit' && <EditProject p={p} onClose={() => setModal(null)} onSaved={reload} />}
    </div>
  );
}
/** Opens the task drawer for ?task=… on any task view, and closes it back to the same view. */
export function TaskDrawerFromQuery({ p, query, view, reload }) {
  const t = query.task ? p.tasks.find((x) => x.id === Number(query.task)) : null; if (!query.task) return null;
  const close = () => go(`/projects/${p.project.id}/${view}`);
  if (!t) return <Modal title="Task not found" onClose={close}><p>This task no longer exists or was moved to another project.</p></Modal>;
  return <TaskForm p={p} task={t} readOnly={!p.can_work} initialTab={query.tab} onClose={close} onSaved={reload} />;
}

function EditProject({ p, onClose, onSaved }) {
  const { users, calendars, isAdmin, statuses } = useApp(); const pr = p.project;
  const [f, setF] = useState({ name: pr.name, description: pr.description || '', kickoff_date: pr.kickoff_date || '', expected_completion: pr.expected_completion || '', pm_id: pr.pm_id || '', status_id: pr.status_id || '', calendar_id: pr.calendar_id || '', status_date: pr.status_date || '', note: pr.note || '', members: p.members.map((m) => m.id),
    contact_name: pr.contact_name || '', contact_email: pr.contact_email || '', contact_phone: pr.contact_phone || '' });
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const viewers = users.filter((u) => ['team_member', 'internal_viewer', 'guest'].includes(u.role));
  const errs = { contact_email: emailError(f.contact_email), contact_phone: phoneError(f.contact_phone), name: f.name.trim() ? '' : 'Project name is required' }; const invalid = Object.values(errs).some(Boolean);
  const save = async () => { const r = await act(() => patch(`/api/projects/${pr.id}`, { ...f, pm_id: f.pm_id || null, calendar_id: f.calendar_id || null, status_date: f.status_date || null, members: undefined }), 'Project updated'); if (r) { onSaved(); onClose(); } };
  return <Modal title="Edit project" wide onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={invalid}>Save</button></>}>
    <div className="grid g3"><VField label="Project name" error={errs.name}><input type="text" value={f.name} onChange={s('name')} /></VField><Field label="Kick-off date"><input type="date" value={f.kickoff_date} onChange={s('kickoff_date')} /></Field><Field label="Expected completion"><input type="date" value={f.expected_completion} onChange={s('expected_completion')} /></Field>
      <Field label="Project manager"><select value={f.pm_id} onChange={s('pm_id')} disabled={!isAdmin}><option value="">Unassigned</option>{users.filter((u) => ['super_admin', 'project_manager'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Status"><select value={f.status_id} onChange={s('status_id')}>{statuses.filter((x) => x.scope === 'project').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Working calendar"><select value={f.calendar_id} onChange={s('calendar_id')}><option value="">Default calendar</option>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Status date" hint="Progress is measured as of this date. Empty = today"><input type="date" value={f.status_date} onChange={s('status_date')} /></Field></div>
    <h3 style={{ margin: '18px 0 8px' }}>Client contact person</h3>
    <div className="grid g3"><Field label="Name"><input type="text" value={f.contact_name} onChange={s('contact_name')} /></Field>
      <VField label="Email" error={errs.contact_email}><input type="email" value={f.contact_email} onChange={s('contact_email')} placeholder="name@company.com" /></VField>
      <VField label="Phone number" error={errs.contact_phone}><input type="tel" value={f.contact_phone} onChange={s('contact_phone')} placeholder="+20 100 123 4567" /></VField></div>
    <div className="grid g2" style={{ marginTop: 14 }}><Field label="Description"><textarea value={f.description} onChange={s('description')} /></Field><Field label="Timeline note" hint="Shown in the Notes column of the Excel export"><textarea value={f.note} onChange={s('note')} /></Field></div>
    <div className="small muted" style={{ marginTop: 14 }}>People and their access to this project are managed on the <a href={`#/projects/${pr.id}/people`} onClick={onClose}>People</a> tab.</div>
  </Modal>;
}

function Overview({ p, edit, reload, onEdit }) {
  const { users } = useApp(); const pr = p.project; const pm = users.find((u) => u.id === pr.pm_id); const pid = pr.id;
  const folderName = (fid) => p.folders?.find((f) => f.id === fid)?.name;
  return <div className="grid g-side"><div className="col gap-l">
    <div className="grid g4"><div className="card card-b"><h3>Internal progress</h3><div className="stat-n">{pct(pr.actual_progress)}</div><div className="small muted">From task and subtask completion</div></div><div className="card card-b"><h3>Planned by status date</h3><div className="stat-n">{pct(pr.planned_progress)}</div></div>
      <div className="card card-b"><h3>Client sees</h3><div className="stat-n">{pr.pub_progress != null ? pct(pr.pub_progress) : '—'}</div><div className="small muted">{pr.pub_progress != null ? `Published ${fmtDT(pr.pub_progress_at)}` : 'No progress published yet'}{edit && <> · <a href={`#/projects/${pid}/client-updates`}>Update</a></>}</div></div>
      <div className="card card-b"><h3>Gap</h3><div className="stat-n" style={{ color: pr.planned_progress - pr.actual_progress > 0.1 ? 'var(--red)' : 'inherit' }}>{(pr.actual_progress - pr.planned_progress >= 0 ? '+' : '') + Math.round((pr.actual_progress - pr.planned_progress) * 100)} pts</div></div></div>
    <div className="card"><div className="card-h"><h2>Phases</h2>{edit && <button className="btn sm right" onClick={async () => { const r = await act(() => post(`/api/projects/${pr.id}/reschedule`), 'Schedule recalculated'); if (r) reload(); }}>Recalculate schedule</button>}</div>
      <div className="scroll-x"><table className="t"><thead><tr><th>Phase</th><th>Health</th><th>Progress</th><th>Tasks</th><th>Planned</th></tr></thead><tbody>{p.phases.map((ph) => { const ts = p.tasks.filter((t) => t.phase_id === ph.id); const done = ts.filter((t) => t.actual_progress >= 1).length; return <tr key={ph.id} className="hover" onClick={() => go(href.phase(pid, ph.id).slice(1))}>
        <td><NameLink to={href.phase(pid, ph.id)}><b>{ph.name}</b>{ph.subtitle && <span className="muted"> – {ph.subtitle}</span>}</NameLink>{ph.folder_id && <div className="small muted"><Icon n="folder" s={12} /> {folderName(ph.folder_id)}</div>}</td><td><HealthChip h={ph.health} /></td>
        <td style={{ minWidth: 160 }}><Progress planned={ph.planned_progress} actual={ph.actual_progress} health={ph.health} /></td><td className="small mono nowrap">{done}/{ts.length}</td><td className="small nowrap">{fmt(ph.planned_start)} → {fmt(ph.planned_end)}</td></tr>; })}</tbody></table>{!p.phases.length && <Empty>No phases yet — add them under “Phases &amp; tasks”.</Empty>}</div></div></div>
    <div className="card"><div className="card-h"><h2>Details</h2>{edit && <button className="btn sm right" onClick={onEdit}>Edit</button>}</div><div className="card-b col small">
      {pr.description && <div>{pr.description}</div>}<Row l="Client" v={<a href={href.client(p.client.id)}>{p.client.name}</a>} /><Row l="Project manager" v={pm?.name || '—'} />
      {(pr.contact_name || pr.contact_email || pr.contact_phone) && <Row l="Client contact" v={<span>{pr.contact_name}{pr.contact_email && <div><a href={`mailto:${pr.contact_email}`}>{pr.contact_email}</a></div>}{pr.contact_phone && <div><a href={`tel:${pr.contact_phone.replace(/[^\d+]/g, '')}`}>{pr.contact_phone}</a></div>}</span>} />}
      <Row l="Kick-off" v={fmt(pr.kickoff_date)} /><Row l="Planned" v={`${fmt(pr.planned_start)} → ${fmt(pr.planned_end)}`} /><Row l="Expected completion" v={fmt(pr.expected_completion)} />
      <Row l="Working week" v={`${p.calendar.name || 'Default'} · off: ${p.calendar.weekend.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ') || 'none'}`} />{p.members.length > 0 && <Row l="Viewers" v={p.members.map((m) => m.name).join(', ')} />}</div></div></div>;
}
const Row = ({ l, v }) => <div className="row" style={{ alignItems: 'flex-start' }}><span className="muted" style={{ width: 130, flex: 'none' }}>{l}</span><span>{v}</span></div>;

// ---------------- custom fields: editors and display ----------------
export const FIELD_TYPE_LABEL = { text: 'Text', textarea: 'Long text', number: 'Number', currency: 'Money', percent: 'Percentage', date: 'Date', dropdown: 'Dropdown', labels: 'Labels (multi-select)', checkbox: 'Checkbox', email: 'Email', phone: 'Phone', url: 'Website / link', people: 'People', rating: 'Rating' };
export function FieldValue({ f, v, users = [] }) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return <span className="muted">—</span>;
  const ch = (id) => f.options?.choices?.find((c) => c.id === id);
  switch (f.type) {
    case 'dropdown': { const c = ch(v); return c ? <span className="chip" style={{ '--c': c.color }}>{c.label}</span> : <span className="muted">—</span>; }
    case 'labels': return <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>{v.map((id) => ch(id)).filter(Boolean).map((c) => <span key={c.id} className="chip plain" style={{ '--c': c.color }}>{c.label}</span>)}</span>;
    case 'checkbox': return v ? <Icon n="checkSquare" s={16} /> : null;
    case 'date': return <span className="nowrap">{fmt(v)}</span>;
    case 'currency': return <span className="mono">{Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} {f.options?.currency || ''}</span>;
    case 'number': return <span className="mono">{Number(v).toLocaleString('en-US', { maximumFractionDigits: f.options?.decimals ?? 2, minimumFractionDigits: f.options?.decimals ?? 0 })}</span>;
    case 'percent': return <span className="mono">{v}%</span>;
    case 'url': return <a href={v} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{String(v).replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>;
    case 'email': return <a href={`mailto:${v}`} onClick={(e) => e.stopPropagation()}>{v}</a>;
    case 'phone': return <a href={`tel:${String(v).replace(/[^\d+]/g, '')}`} onClick={(e) => e.stopPropagation()}>{v}</a>;
    case 'people': return <span>{v.map((id) => users.find((u) => u.id === id)?.name).filter(Boolean).join(', ')}</span>;
    case 'rating': return <span className="rating" aria-label={`${v} of ${f.options?.max || 5}`}>{'★'.repeat(v)}<span className="muted">{'★'.repeat(Math.max(0, (f.options?.max || 5) - v))}</span></span>;
    default: return <span>{String(v)}</span>;
  }
}
export function FieldEditor({ f, v, onChange, users = [], disabled }) {
  const set = (x) => onChange(x);
  switch (f.type) {
    case 'textarea': return <textarea value={v || ''} onChange={(e) => set(e.target.value)} disabled={disabled} />;
    case 'number': case 'currency': case 'percent': return <input type="number" step="any" min={f.type === 'percent' ? 0 : undefined} max={f.type === 'percent' ? 100 : undefined} value={v ?? ''} onChange={(e) => set(e.target.value === '' ? null : e.target.value)} disabled={disabled} />;
    case 'date': return <input type="date" value={v || ''} onChange={(e) => set(e.target.value || null)} disabled={disabled} />;
    case 'dropdown': return <select value={v || ''} onChange={(e) => set(e.target.value || null)} disabled={disabled}><option value="">—</option>{(f.options?.choices || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>;
    case 'labels': return <div className="row wrap" style={{ gap: 6 }}>{(f.options?.choices || []).map((c) => { const on = (v || []).includes(c.id); return <button type="button" key={c.id} disabled={disabled} className="chip plain" style={{ '--c': on ? c.color : 'var(--grey)', cursor: 'pointer', opacity: on ? 1 : 0.6 }} onClick={() => set(on ? (v || []).filter((x) => x !== c.id) : [...(v || []), c.id])}>{on ? '✓ ' : ''}{c.label}</button>; })}</div>;
    case 'checkbox': return <label className="check"><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} disabled={disabled} /> Yes</label>;
    case 'email': return <input type="email" value={v || ''} onChange={(e) => set(e.target.value)} disabled={disabled} placeholder="name@company.com" />;
    case 'phone': return <input type="tel" value={v || ''} onChange={(e) => set(e.target.value)} disabled={disabled} placeholder="+20 100 123 4567" />;
    case 'url': return <input type="url" value={v || ''} onChange={(e) => set(e.target.value)} disabled={disabled} placeholder="https://" />;
    case 'people': return <div className="row wrap" style={{ gap: 6 }}>{users.map((u) => { const on = (v || []).includes(u.id); return <label key={u.id} className="check small"><input type="checkbox" checked={on} disabled={disabled} onChange={() => set(on ? (v || []).filter((x) => x !== u.id) : [...(v || []), u.id])} />{u.name}</label>; })}</div>;
    case 'rating': { const max = f.options?.max || 5; return <div className="rating" role="radiogroup" aria-label={f.name}>{Array.from({ length: max }, (_, i) => <button type="button" key={i} disabled={disabled} onClick={() => set(v === i + 1 ? null : i + 1)} style={{ border: 0, background: 'none', cursor: 'pointer', fontSize: 18, color: i < (v || 0) ? 'var(--amber)' : 'var(--muted)', padding: 0 }} aria-label={`${i + 1}`}>★</button>)}</div>; }
    default: return <input type="text" value={v || ''} onChange={(e) => set(e.target.value)} disabled={disabled} />;
  }
}
const fieldError = (f, v) => {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (f.type === 'email') return emailError(v); if (f.type === 'phone') return phoneError(v);
  if (f.type === 'percent' && (Number(v) < 0 || Number(v) > 100)) return 'Between 0 and 100';
  if ((f.type === 'number' || f.type === 'currency') && !Number.isFinite(Number(v))) return 'Enter a number';
  return '';
};

// ---------------- Task drawer (open from any task name in the app) ----------------
// ---------------- Task drawer (open from any task name in the app) ----------------
const descendantsOf = (tasks, id) => { const out = new Set(); const walk = (pid) => tasks.filter((t) => t.parent_id === pid).forEach((t) => { if (!out.has(t.id)) { out.add(t.id); walk(t.id); } }); walk(id); return out; };
const RECUR = { '': 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };
export function TaskForm({ p, task, phaseId, parentId, onClose, onSaved, readOnly, initialTab }) {
  const { users, statuses, departments, taskTypes } = useApp(); const isNew = !task?.id; const pid = p.project.id; const fields = p.custom_fields || [];
  const parent0 = parentId ? p.tasks.find((t) => t.id === Number(parentId)) : null;
  const [tab, setTab] = useState(isNew ? 'details' : initialTab || 'details');
  const [f, setF] = useState(() => ({ name: '', phase_id: parent0?.phase_id || phaseId || p.phases[0]?.id, parent_id: parentId || '', planned_start: '', duration: '', actual_start: '', actual_end: '', actual_progress: 0, status_id: '', owner_id: '', owner_name: '', department_id: '', responsible_party: 'trendlix', client_visible: true, description: '', weight: '', custom: {},
    type_id: taskTypes.find((t) => t.is_default)?.id || '', assignees: [], recur: '', recur_interval: 1, recur_until: '',
    ...(task ? { ...task, parent_id: task.parent_id || '', planned_start: task.planned_start || '', duration: task.duration || '', actual_start: task.actual_start || '', actual_end: task.actual_end || '', status_id: task.status_id || '', owner_id: task.owner_id || '', owner_name: task.owner_id ? '' : task.owner_name || '', department_id: task.department_id || '', description: task.description || '', weight: task.weight || '', custom: task.custom || {},
      type_id: task.type_id || '', assignees: task.assignees || [], recur: task.recurrence?.freq || '', recur_interval: task.recurrence?.interval || 1, recur_until: task.recurrence?.until || '' } : {}) }));
  const [sub, setSub] = useState(''); const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const list = statuses.filter((x) => x.scope === 'task');
  const exclude = task?.id ? descendantsOf(p.tasks, task.id).add(task.id) : new Set(); const parentOpts = treeOrder(p.tasks.filter((t) => !exclude.has(t.id)));
  const kids = task?.id ? treeOrder(p.tasks.filter((t) => descendantsOf(p.tasks, task.id).has(t.id) || t.id === task.id)).filter((t) => t.id !== task.id) : [];
  const ownerDept = (oid) => users.find((u) => u.id === Number(oid))?.department_id || '';
  const errs = { name: f.name.trim() ? '' : 'Give the task a name', duration: f.duration !== '' && !(Number(f.duration) >= 1) ? 'At least 1 working day' : '', actual_end: f.actual_start && f.actual_end && f.actual_end < f.actual_start ? 'Cannot be before the actual start' : '' };
  fields.forEach((fd) => { errs[`cf${fd.id}`] = fieldError(fd, f.custom?.[fd.id]); });
  const invalid = Object.values(errs).some(Boolean);
  const extras = useLoad(() => (isNew ? Promise.resolve(null) : get(`/api/tasks/${task.id}/extras`)), [task?.id]);
  const save = async () => {
    const body = { name: f.name, description: f.description, planned_start: f.planned_start || undefined, duration: f.duration || (f.planned_start && !task?.duration ? 1 : undefined), actual_start: f.actual_start || null, actual_end: f.actual_end || null, actual_progress: Number(f.actual_progress) || 0,
      status_id: list.some((x) => x.id === Number(f.status_id)) ? Number(f.status_id) : undefined, owner_id: f.owner_id || null, owner_name: f.owner_id ? null : f.owner_name || null, department_id: f.department_id || null, responsible_party: f.responsible_party, client_visible: f.client_visible,
      weight: f.weight || null, custom: f.custom, parent_id: f.parent_id ? Number(f.parent_id) : null, phase_id: Number(f.phase_id), type_id: f.type_id || null, assignees: f.assignees,
      recurrence: f.recur ? { freq: f.recur, interval: Number(f.recur_interval) || 1, until: f.recur_until || undefined } : null };
    const r = await act(() => (isNew ? post(`/api/projects/${pid}/tasks`, body) : patch(`/api/tasks/${task.id}`, body)), isNew ? 'Task added' : 'Saved');
    if (r) { if (r.shifted?.length) toast(`Saved — ${r.shifted.length} dependent task(s) moved`); onSaved(); onClose(); }
  };
  const addSub = async () => { if (!sub.trim()) return; if (await act(() => post(`/api/projects/${pid}/tasks`, { name: sub.trim(), parent_id: task.id }), 'Subtask added')) { setSub(''); onSaved(); } };
  const ro = readOnly; const ph = p.phases.find((x) => x.id === Number(f.phase_id)); const ex = extras.data;
  const tabs = isNew ? [['details', 'Details']] : [['details', 'Details'], ['checklist', `Checklist${task.checklist ? ` ${task.checklist.done}/${task.checklist.total}` : ''}`], ['comments', `Comments${ex?.comments?.filter((c) => !c.deleted).length ? ` ${ex.comments.filter((c) => !c.deleted).length}` : ''}`], ['activity', 'Activity']];
  return <div className="drawer-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="drawer" role="dialog" aria-label={isNew ? 'New task' : task.name}>
    <div className="modal-h"><div style={{ minWidth: 0 }}><div className="small muted ellipsis">{ph && <NameLink to={href.phase(pid, ph.id)}>{ph.name}{ph.subtitle ? ` – ${ph.subtitle}` : ''}</NameLink>}{task?.parent_id && <> / <NameLink to={href.task(pid, task.parent_id)}>{p.tasks.find((t) => t.id === task.parent_id)?.name}</NameLink></>}</div>
      <h2 className="ellipsis">{isNew ? (f.parent_id ? 'New subtask' : 'New task') : task.name}</h2></div>
      {!isNew && <span className="right row" style={{ gap: 6 }}>{task.recurrence && <span title={RECUR[task.recurrence.freq]} style={{ color: 'var(--accent-2)' }}><Icon n="repeat" s={15} /></span>}<HealthChip h={task.health} /><span className="mono small">{pct(task.actual_progress)}</span></span>}
      <button className={'btn icon ghost' + (isNew ? ' right' : '')} onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>
    <div className="modal-b">
      {tabs.length > 1 && <div className="dtabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>}
      {tab === 'details' && <>
      <div className="grid g3">
        <div style={{ gridColumn: 'span 2' }}><VField label="Name" error={!isNew || f.name ? errs.name : ''}><input type="text" value={f.name} onChange={s('name')} autoFocus={isNew} disabled={ro} /></VField></div>
        <Field label="Type"><select value={f.type_id} onChange={s('type_id')} disabled={ro}><option value="">—</option>{taskTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Phase"><select value={f.phase_id} onChange={s('phase_id')} disabled={ro || !!f.parent_id || (p.assigned_only && !isNew)}>{p.phases.map((x) => <option key={x.id} value={x.id}>{x.name}{x.subtitle ? ` – ${x.subtitle}` : ''}</option>)}</select></Field>
        <div style={{ gridColumn: 'span 2' }}><Field label="Subtask of" hint="Optional — group this task under another task"><select value={f.parent_id} onChange={(e) => { const par = p.tasks.find((t) => t.id === Number(e.target.value)); setF({ ...f, parent_id: e.target.value, phase_id: par ? par.phase_id : f.phase_id }); }} disabled={ro || (p.assigned_only && !isNew)}>
          <option value="">— Top-level task —</option>{parentOpts.map((t) => <option key={t.id} value={t.id}>{'  '.repeat(t.depth)}{t.depth ? '↳ ' : ''}{t.name.slice(0, 80)}</option>)}</select></Field></div>
        <Field label="Planned start"><input type="date" value={f.planned_start} onChange={s('planned_start')} disabled={ro} /></Field>
        <VField label="Duration (working days)" error={errs.duration} hint={task?.planned_end ? `Ends ${fmt(task.planned_end)}` : 'Empty = 1 day. End date follows the working calendar'}><input type="number" min="1" value={f.duration} onChange={s('duration')} disabled={ro} /></VField>
        <Field label="Status"><select value={f.status_id} onChange={s('status_id')} disabled={ro}><option value="">Default</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Actual progress (%)" hint={task?.subtask_count ? 'Calculated from its subtasks' : 'Work completed — not elapsed time'}><input type="number" min="0" max="100" value={Math.round(f.actual_progress * 100)} onChange={(e) => setF({ ...f, actual_progress: Math.max(0, Math.min(100, Number(e.target.value))) / 100 })} disabled={ro || !!task?.subtask_count} /></Field>
        <Field label="Actual start"><input type="date" value={f.actual_start} onChange={s('actual_start')} disabled={ro} /></Field><VField label="Actual end" error={errs.actual_end}><input type="date" value={f.actual_end} onChange={s('actual_end')} disabled={ro} /></VField>
        <Field label="Owner (internal team only)" hint="Main person responsible. Never shown to the client"><select value={f.owner_id} onChange={(e) => setF({ ...f, owner_id: e.target.value, assignees: e.target.value && !f.assignees.includes(Number(e.target.value)) ? [...f.assignees, Number(e.target.value)] : f.assignees, department_id: f.department_id || ownerDept(e.target.value) })} disabled={ro}><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        <Field label="Department (shown to the client)" hint="Clients see the department, not the person"><select value={f.department_id} onChange={s('department_id')} disabled={ro}><option value="">—</option>{departments.filter((d) => d.active || d.id === Number(f.department_id)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="Responsible party"><select value={f.responsible_party} onChange={s('responsible_party')} disabled={ro}>{Object.entries(PARTY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <div style={{ gridColumn: 'span 3' }}><div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Assignees <span className="muted" style={{ fontWeight: 400 }}>· everyone working on it (internal only)</span></div>
          <div className="row wrap" style={{ gap: 6 }}>{users.filter((u) => !['guest', 'internal_viewer'].includes(u.role) || f.assignees.includes(u.id)).map((u) => { const on = f.assignees.includes(u.id);
            return <button type="button" key={u.id} disabled={ro} className="chip plain" style={{ '--c': on ? 'var(--accent)' : 'var(--grey)', cursor: ro ? 'default' : 'pointer', opacity: on ? 1 : 0.7, padding: '2px 8px 2px 2px' }} onClick={() => setF({ ...f, assignees: on ? f.assignees.filter((x) => x !== u.id) : [...f.assignees, u.id] })}><Avatar name={u.name} size={18} /> {u.name}{on ? ' ✓' : ''}</button>; })}</div></div>
        {!f.owner_id && <Field label="Owner (external, if not a team member)"><input type="text" value={f.owner_name} onChange={s('owner_name')} disabled={ro} /></Field>}
        <Field label="Repeat" hint="When completed, the next one is created automatically"><select value={f.recur} onChange={s('recur')} disabled={ro}>{Object.entries(RECUR).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {f.recur && <Field label={`Every how many ${f.recur === 'daily' ? 'days' : f.recur === 'weekly' ? 'weeks' : 'months'}`}><input type="number" min="1" max="365" value={f.recur_interval} onChange={s('recur_interval')} disabled={ro} /></Field>}
        {f.recur && <Field label="Repeat until" hint="Optional"><input type="date" value={f.recur_until} onChange={s('recur_until')} disabled={ro} /></Field>}
        <Field label="Weight" hint="Optional. Default = working days"><input type="number" min="0" step="any" value={f.weight} onChange={s('weight')} disabled={ro} /></Field>
      </div>
      <div style={{ marginTop: 14 }}><Field label="Description"><textarea value={f.description} onChange={s('description')} disabled={ro} /></Field></div>
      {fields.length > 0 && <><h3 style={{ margin: '18px 0 8px' }}>Custom fields</h3><div className="grid g2">{fields.map((fd) => <VField key={fd.id} label={<span>{fd.name}{fd.client_visible && <span className="small muted"> · client sees</span>}</span>} hint={fd.description} error={errs[`cf${fd.id}`]}>
        <FieldEditor f={fd} v={f.custom?.[fd.id]} users={users} disabled={ro} onChange={(x) => setF((cur) => ({ ...cur, custom: { ...cur.custom, [fd.id]: x } }))} /></VField>)}</div></>}
      <label className="check" style={{ marginTop: 14 }}><input type="checkbox" checked={!!f.client_visible} onChange={(e) => setF({ ...f, client_visible: e.target.checked })} disabled={ro} /> Show this task in the client view (only when the Tasks section is switched on for the project). Subtasks are never shown to clients.</label>
      {!isNew && <div style={{ marginTop: 18 }}><div className="row" style={{ marginBottom: 6 }}><h3 style={{ margin: 0 }}>Subtasks</h3>{task.subtask_count > 0 && <span className="subcount">{task.subtasks_done || 0}/{task.subtask_count} done</span>}</div>
        <div className="mini-list">{kids.map((k) => <div key={k.id} style={{ paddingLeft: (k.depth - 0) * 16 }}><span className="dot" style={{ '--c': statuses.find((x) => x.id === k.status_id)?.color || 'var(--grey)' }} /><NameLink to={href.task(pid, k.id)} className={k.actual_progress >= 1 ? 'done' : ''}>{k.name}</NameLink><span className="right"><Avatars ids={k.assignees} users={users} size={18} /></span><span className="mono small">{pct(k.actual_progress)}</span></div>)}
          {!kids.length && <div className="small muted">No subtasks yet.</div>}</div>
        {!ro && <div className="row" style={{ marginTop: 8 }}><input type="text" placeholder="Add a subtask and press Enter" value={sub} onChange={(e) => setSub(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addSub()} /><button className="btn" onClick={addSub} disabled={!sub.trim()}><Icon n="plus" s={14} /> Add</button></div>}</div>}
      </>}
      {tab === 'checklist' && ex && <Checklist task={task} items={ex.checklist} ro={ro} reload={() => { extras.reload(); onSaved(); }} />}
      {tab === 'comments' && ex && <Comments p={p} task={task} comments={ex.comments} canComment={p.can_comment} reload={extras.reload} />}
      {tab === 'activity' && ex && <ActivityList items={ex.activity} p={p} />}
      {tab !== 'details' && !ex && <div className="muted small">Loading…</div>}
    </div>
    <div className="modal-f">{!isNew && p.can_edit && <button className="btn danger" onClick={async () => { if (confirm(`Delete “${task.name}”${task.subtask_count ? ` and its ${task.subtask_count} subtask(s)` : ''}?`) && (await act(() => del(`/api/tasks/${task.id}`), 'Task deleted'))) { onSaved(); onClose(); } }}><Icon n="trash" s={15} /> Delete</button>}
      <span className="right" /><button className="btn" onClick={onClose}>{ro || tab !== 'details' ? 'Close' : 'Cancel'}</button>{!ro && tab === 'details' && <button className="btn primary" onClick={save} disabled={invalid}>{isNew ? 'Add task' : 'Save'}</button>}</div>
  </div></div>;
}
function Checklist({ task, items, ro, reload }) {
  const { users } = useApp(); const [t, setT] = useState(''); const done = items.filter((i) => i.done).length;
  const add = async () => { if (!t.trim()) return; if ((await act(() => post(`/api/tasks/${task.id}/checklist`, { text: t }))) !== undefined) { setT(''); reload(); } };
  const upd = async (i, b) => { if ((await act(() => patch(`/api/checklist/${i.id}`, b))) !== undefined) reload(); };
  return <div>
    {items.length > 0 && <div style={{ marginBottom: 10 }}><Progress actual={items.length ? done / items.length : 0} compact /><div className="small muted" style={{ marginTop: 4 }}>{done} of {items.length} done</div></div>}
    {items.map((i) => <div key={i.id} className={'check-row' + (i.done ? ' done' : '')}><input type="checkbox" checked={i.done} disabled={ro} onChange={(e) => upd(i, { done: e.target.checked })} aria-label={i.text} />
      <span className="txt" style={{ flex: 1 }}>{i.text}</span>
      <select value={i.assignee_id || ''} disabled={ro} onChange={(e) => upd(i, { assignee_id: e.target.value || null })} style={{ width: 150 }} aria-label="Assigned to"><option value="">Unassigned</option>{users.filter((u) => !['guest', 'internal_viewer'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      {!ro && <button className="btn icon sm ghost danger" onClick={async () => { await act(() => del(`/api/checklist/${i.id}`)); reload(); }} aria-label="Remove"><Icon n="x" s={14} /></button>}</div>)}
    {!items.length && <div className="small muted">No checklist items yet.</div>}
    {!ro && <div className="row" style={{ marginTop: 10 }}><textarea rows={1} placeholder="Add an item (paste several lines to add many)" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); } }} /><button className="btn" onClick={add} disabled={!t.trim()}><Icon n="plus" s={14} /> Add</button></div>}
  </div>;
}
function Comments({ p, task, comments, canComment, reload }) {
  const { user, users, isAdmin } = useApp(); const [t, setT] = useState(''); const [reply, setReply] = useState(null); const [rt, setRt] = useState(''); const [ed, setEd] = useState(null);
  const people = users.filter((u) => u.id !== user.id);
  const send = async (body, parent) => { if (!body.trim()) return false; return (await act(() => post(`/api/tasks/${task.id}/comments`, { body: body.trim(), parent_id: parent || undefined }))) !== undefined; };
  const roots = comments.filter((c) => !c.parent_id); const repliesOf = (id) => comments.filter((c) => c.parent_id === id);
  const one = (c) => <div className="cmt" key={c.id}><Avatar name={c.user_name || '?'} size={26} /><div className="bubble"><div className="small"><b>{c.user_name || 'Former user'}</b> <span className="muted">{fmtDT(c.created_at)}{c.edited_at ? ' · edited' : ''}</span></div>
    {ed?.id === c.id ? <div className="col gap-s" style={{ marginTop: 4 }}><MentionInput value={ed.body} onChange={(v) => setEd({ ...ed, body: v })} users={people} /><div className="row"><button className="btn sm primary" onClick={async () => { if ((await act(() => patch(`/api/comments/${c.id}`, { body: ed.body }))) !== undefined) { setEd(null); reload(); } }}>Save</button><button className="btn sm" onClick={() => setEd(null)}>Cancel</button></div></div>
      : <div style={{ marginTop: 2 }}>{c.deleted ? <span className="muted small">Comment deleted</span> : <MentionText text={c.body} />}</div>}
    {!c.deleted && ed?.id !== c.id && <div className="row small" style={{ gap: 10, marginTop: 2 }}>{canComment && !c.parent_id && <a href="#" onClick={(e) => { e.preventDefault(); setReply(c.id); setRt(''); }}>Reply</a>}
      {(c.user_id === user.id || isAdmin) && <><a href="#" onClick={(e) => { e.preventDefault(); setEd({ id: c.id, body: c.body }); }}>Edit</a><a href="#" style={{ color: 'var(--red)' }} onClick={async (e) => { e.preventDefault(); if (confirm('Delete this comment?')) { await act(() => del(`/api/comments/${c.id}`)); reload(); } }}>Delete</a></>}</div>}</div></div>;
  return <div>
    {roots.map((c) => <div key={c.id} style={{ borderBottom: '1px solid var(--line-2)' }}>{one(c)}
      <div className="reply">{repliesOf(c.id).map((r) => one(r))}
        {reply === c.id && <div className="col gap-s" style={{ paddingBottom: 10 }}><MentionInput value={rt} onChange={setRt} users={people} placeholder="Write a reply…" autoFocus onSend={async () => { if (await send(rt, c.id)) { setReply(null); reload(); } }} /><div className="row"><button className="btn sm primary" disabled={!rt.trim()} onClick={async () => { if (await send(rt, c.id)) { setReply(null); reload(); } }}>Reply</button><button className="btn sm" onClick={() => setReply(null)}>Cancel</button></div></div>}</div></div>)}
    {!roots.length && <div className="small muted" style={{ marginBottom: 10 }}>No comments yet.</div>}
    {canComment ? <div className="col gap-s" style={{ marginTop: 12 }}><MentionInput value={t} onChange={setT} users={people} placeholder="Write a comment… type @ to mention someone" onSend={async () => { if (await send(t)) { setT(''); reload(); } }} rows={3} />
      <div><button className="btn primary sm" disabled={!t.trim()} onClick={async () => { if (await send(t)) { setT(''); reload(); } }}><Icon n="send" s={14} /> Comment</button></div></div> : <div className="small muted">You can read comments on this project but not add them.</div>}
  </div>;
}
export function ActivityList({ items, p, showTask }) {
  const { users, statuses, departments, taskTypes } = useApp(); const name = (k, v) => {
    if (v == null || v === '') return '—'; if (k === 'status_id') return statuses.find((s) => s.id === Number(v))?.name || v; if (k === 'owner_id') return users.find((u) => u.id === Number(v))?.name || v;
    if (k === 'department_id') return departments.find((d) => d.id === Number(v))?.name || v; if (k === 'type_id') return taskTypes.find((t) => t.id === Number(v))?.name || v; if (k === 'phase_id') return p?.phases.find((x) => x.id === Number(v))?.name || v;
    if (k === 'assignees') return (v || []).map((id) => users.find((u) => u.id === id)?.name).filter(Boolean).join(', ') || '—'; if (k === 'actual_progress') return pct(v); if (k === 'client_visible') return v ? 'Yes' : 'No';
    if (k === 'recurrence') { try { const r = typeof v === 'string' ? JSON.parse(v) : v; return r ? `${RECUR[r.freq]}${r.interval > 1 ? ` ×${r.interval}` : ''}` : '—'; } catch { return String(v); } }
    if (/date|start|end/.test(k) && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmt(v); return String(v); };
  const VERB = { created: 'created', updated: 'changed', deleted: 'deleted', commented: 'commented on', checked: 'ticked a checklist item on', unchecked: 'unticked a checklist item on', checklist: 'updated the checklist of', repeated: 'created the next occurrence of', drafted: 'drafted the client update', submitted: 'submitted for approval', approved: 'approved', rejected: 'requested changes to', published: 'published to the client', withdrawn: 'withdrew', 'hidden from client': 'hid from the client' };
  const link = (a) => (a.entity === 'task' && a.task_id && p ? <NameLink to={href.task(p.project.id, a.task_id)}><b>{a.entity_name}</b></NameLink> : a.entity === 'client_item' && p ? <NameLink to={`#/projects/${p.project.id}/milestones?item=${a.entity_id}`}><b>{a.entity_name}</b></NameLink> : a.entity === 'client_update' && p ? <NameLink to={`#/projects/${p.project.id}/client-updates?update=${a.entity_id}`}><b>{a.entity_name}</b></NameLink> : <b>{a.entity_name}</b>);
  return <div className="feed">{items.map((a) => <div key={a.id}><Avatar name={a.user_name || 'System'} size={26} /><div style={{ minWidth: 0, flex: 1 }}>
    <div className="small"><b>{a.user_name || 'System'}</b> {VERB[a.action] || a.action} {showTask !== false && link(a)}</div>
    {a.detail?.excerpt && <div className="small soft" style={{ marginTop: 2 }}>“{a.detail.excerpt}”</div>}{a.detail?.item && <div className="small soft">{a.detail.item}</div>}
    {a.detail?.changes?.map((c, i) => <div key={i} className="chg">{c.field}{c.from !== undefined ? <>: <span className="muted">{name(c.key, c.from)}</span> → <b>{name(c.key, c.to)}</b></> : ' edited'}</div>)}
    {a.detail?.reason && <div className="small muted">Reason: {a.detail.reason}</div>}</div><span className="when">{fmtDT(a.created_at)}</span></div>)}
    {!items.length && <div className="small muted">No activity yet.</div>}</div>;
}

// ---------------- Structure: folders → phases → tasks → subtasks, with drag and drop ----------------
function Structure({ p, edit, work, reload, query }) {
  const { statuses, users } = useApp(); const pid = p.project.id; const fields = (p.custom_fields || []).filter((f) => f.show_in_list);
  const [tf, setTf] = useState(null); const [pf, setPf] = useState(null); const [ff, setFf] = useState(null); const [cfm, setCfm] = useState(false);
  const [collapsed, setCollapsed] = useState(() => new Set()); const [drag, setDrag] = useState(null); const [over, setOver] = useState(null); const [focus, setFocus] = useState(null);
  const run = async (fn, ok) => { const r = await act(fn, ok); if (r !== undefined) reload(); return r; };
  const toggle = (k) => setCollapsed((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const taskStatuses = statuses.filter((s) => s.scope === 'task');

  // open / highlight whatever a link pointed at: ?task=…, ?phase=…, ?folder=…
  const openTask = query.task ? p.tasks.find((t) => t.id === Number(query.task)) : null;
  useEffect(() => {
    const key = query.phase ? `phase-${query.phase}` : query.folder ? `folder-${query.folder}` : query.task ? `task-${query.task}` : null; if (!key) return;
    if (query.task) { const t = p.tasks.find((x) => x.id === Number(query.task)); if (t) setCollapsed((s) => { const n = new Set(s); n.delete(`p${t.phase_id}`); const ph = p.phases.find((x) => x.id === t.phase_id); if (ph?.folder_id) n.delete(`f${ph.folder_id}`); let cur = t; while (cur?.parent_id) { n.delete(`t${cur.parent_id}`); cur = p.tasks.find((x) => x.id === cur.parent_id); } return n; }); }
    setFocus(key); const tm = setTimeout(() => document.getElementById(`row-${key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80); const t2 = setTimeout(() => setFocus(null), 2400);
    return () => { clearTimeout(tm); clearTimeout(t2); };
  }, [query.task, query.phase, query.folder]); // eslint-disable-line
  const closeTask = () => go(`/projects/${pid}/structure`);

  // top level: folders and loose phases share one order
  const folderIds = new Set((p.folders || []).map((f) => f.id));
  const top = useMemo(() => [...(p.folders || []).map((f) => ({ type: 'folder', item: f, sort: f.sort_order })), ...p.phases.filter((ph) => !ph.folder_id || !folderIds.has(ph.folder_id)).map((ph) => ({ type: 'phase', item: ph, sort: ph.sort_order }))]
    .sort((a, b) => a.sort - b.sort || (a.type === 'folder' ? -1 : 1)), [p]); // eslint-disable-line
  const desc = useMemo(() => { const m = new Map(); p.tasks.forEach((t) => m.set(t.id, descendantsOf(p.tasks, t.id))); return m; }, [p.tasks]);

  // ---- drag and drop ----
  const canDrop = (target, pos) => {
    if (!drag || !(drag.type === 'task' ? work : edit)) return false; const d = drag;
    if (d.type === 'task') { if (target.type === 'task') return target.id !== d.id && !desc.get(d.id)?.has(target.id); return target.type === 'phase' && pos === 'into'; }
    if (d.type === 'phase') return (target.type === 'phase' && target.id !== d.id && pos === 'before') || (target.type === 'folder' && pos === 'into') || target.type === 'top';
    if (d.type === 'folder') return (target.type === 'folder' && target.id !== d.id && pos === 'before') || (target.type === 'phase' && pos === 'before') || target.type === 'top';
    return false;
  };
  const posFor = (e, target) => {
    const r = e.currentTarget.getBoundingClientRect(); const lower = e.clientY > r.top + r.height / 2;
    if (target.type === 'task') return drag?.type === 'task' && lower ? 'into' : 'before';
    if (target.type === 'phase') return drag?.type === 'task' ? 'into' : 'before';
    if (target.type === 'folder') return drag?.type === 'phase' ? 'into' : 'before';
    return 'into';
  };
  const dnd = (target) => (!work ? {} : {
    draggable: target.type === 'task' || (edit && target.type !== 'top'), onDragStart: (e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', `${target.type}:${target.id}`); setTimeout(() => setDrag(target), 0); },
    onDragEnd: () => { setDrag(null); setOver(null); },
    onDragOver: (e) => { const pos = posFor(e, target); if (!canDrop(target, pos)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over?.key !== `${target.type}-${target.id}` || over?.pos !== pos) setOver({ key: `${target.type}-${target.id}`, pos }); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver((o) => (o?.key === `${target.type}-${target.id}` ? null : o)); },
    onDrop: async (e) => {
      e.preventDefault(); const pos = posFor(e, target); const d = drag; setDrag(null); setOver(null); if (!d || !canDrop(target, pos)) return;
      if (d.type === 'task') {
        if (target.type === 'task') await run(() => post(`/api/tasks/${d.id}/move`, pos === 'into' ? { parent_id: target.id } : { before_task_id: target.id }), pos === 'into' ? 'Moved under that task as a subtask' : 'Task moved');
        else await run(() => post(`/api/tasks/${d.id}/move`, { phase_id: target.id, parent_id: null }), 'Task moved');
      } else {
        const body = { type: d.type, id: d.id };
        if (target.type === 'top') body.folder_id = null; else if (pos === 'into') body.folder_id = target.id; else body.before = { type: target.type, id: target.id };
        await run(() => post(`/api/projects/${pid}/structure/move`, body), d.type === 'folder' ? 'Folder moved' : 'Phase moved');
      }
    },
  });
  const rowCls = (key, extra = '') => [extra, drag && `${drag.type}-${drag.id}` === key ? 'dragging' : '', over?.key === key ? (over.pos === 'into' ? 'drop-into' : 'drop-before') : '', focus === key ? 'focus' : ''].filter(Boolean).join(' ');
  const Grip = ({ on = edit }) => (on ? <span className="grip" title="Drag to move" aria-hidden="true"><Icon n="grip" s={14} sw={3} /></span> : null);
  const { taskTypes } = useApp();

  const nCols = 8 + fields.length + (work ? 1 : 0);
  const phaseRows = (ph) => {
    const key = `phase-${ph.id}`; const list = treeOrder(p.tasks.filter((t) => t.phase_id === ph.id)); const isOpen = !collapsed.has(`p${ph.id}`);
    const rows = [<tr key={key} id={`row-${key}`} className={rowCls(key, 'phase-row')} {...dnd({ type: 'phase', id: ph.id })}>
      <td colSpan={3}><div className="tn" style={{ paddingLeft: ph.folder_id && folderIds.has(ph.folder_id) ? 18 : 0 }}><Grip /><button className={'twisty' + (isOpen ? ' open' : '')} onClick={() => toggle(`p${ph.id}`)} aria-expanded={isOpen} aria-label={isOpen ? 'Collapse phase' : 'Expand phase'}><Icon n="right" s={14} /></button>
        <span className="nm"><NameLink to={href.phase(pid, ph.id)}>{ph.name}</NameLink>{ph.subtitle && <span className="muted" style={{ fontWeight: 400 }}> – {ph.subtitle}</span>}</span><span className="subcount">{list.filter((t) => !t.parent_id).length} tasks</span></div></td>
      <td><span className="mono">{pct(ph.actual_progress)}</span></td>
      <td>{edit ? <select value={ph.status_id || ''} onChange={(e) => run(() => patch(`/api/phases/${ph.id}`, { status_id: Number(e.target.value) }))} style={{ width: 130 }} aria-label={`Status of ${ph.name}`}>{statuses.filter((s) => s.scope === 'phase').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : <StatusChip id={ph.status_id} statuses={statuses} />}</td>
      <td><HealthChip h={ph.health} /></td><td colSpan={2 + fields.length} className="small muted">{fmt(ph.planned_start)} → {fmt(ph.planned_end)}</td>
      {work && <td className="nowrap"><button className="btn icon sm ghost" title="Add task to this phase" onClick={() => setTf({ phaseId: ph.id })}><Icon n="plus" s={15} /></button>{edit && <><button className="btn icon sm ghost" title="Edit phase" onClick={() => setPf(ph)}><Icon n="edit" s={15} /></button><button className="btn icon sm ghost" title="Duplicate phase" onClick={() => run(() => post(`/api/phases/${ph.id}/duplicate`), 'Phase duplicated')}><Icon n="copy" s={15} /></button><button className="btn icon sm ghost danger" title="Delete phase" onClick={() => confirm(`Delete “${ph.name}” and its ${list.length} task(s)?`) && run(() => del(`/api/phases/${ph.id}`), 'Phase deleted')}><Icon n="trash" s={15} /></button></>}</td>}</tr>];
    if (!isOpen) return rows;
    let hideBelow = Infinity;
    for (const t of list) {
      if (t.depth > hideBelow) continue; hideBelow = collapsed.has(`t${t.id}`) ? t.depth : Infinity;
      const tk = `task-${t.id}`; const hasKids = (t.subtask_count || 0) > 0; const st = statuses.find((x) => x.id === t.status_id);
      rows.push(<tr key={tk} id={`row-${tk}`} className={rowCls(tk, t.depth ? 'sub' : '')} {...dnd({ type: 'task', id: t.id })}>
        <td style={{ minWidth: 320 }}><div className="tn" style={{ paddingLeft: 18 + (ph.folder_id && folderIds.has(ph.folder_id) ? 18 : 0) + t.depth * 20 }}><Grip on={work} />
          {hasKids ? <button className={'twisty' + (!collapsed.has(`t${t.id}`) ? ' open' : '')} onClick={() => toggle(`t${t.id}`)} aria-expanded={!collapsed.has(`t${t.id}`)} aria-label="Show or hide subtasks"><Icon n="right" s={13} /></button> : <span style={{ width: 18, flex: 'none', color: 'var(--muted)', textAlign: 'center' }}>{t.depth ? <Icon n="sub" s={12} /> : ''}</span>}
          <TypeChip id={t.type_id} types={taskTypes} /><span className="nm"><NameLink to={href.task(pid, t.id)} title={t.name}>{t.name}</NameLink></span>
          {t.recurrence && <span title="Repeats" style={{ color: 'var(--accent-2)' }}><Icon n="repeat" s={13} /></span>}{t.checklist && <span className="subcount" title="Checklist">☑ {t.checklist.done}/{t.checklist.total}</span>}{t.comment_count > 0 && <a className="subcount" href={`${href.task(pid, t.id)}&tab=comments`} title="Comments" onClick={(e) => e.stopPropagation()}>💬 {t.comment_count}</a>}
          {hasKids && <span className="subcount" title="Subtasks done">{t.subtasks_done || 0}/{t.subtask_count}</span>}
          {t.responsible_party !== 'trendlix' && <span className="chip" style={{ '--c': t.responsible_party === 'client' ? 'var(--blue)' : t.responsible_party === 'third_party' ? 'var(--amber)' : 'var(--purple)' }}>{PARTY[t.responsible_party]}</span>}
          {!t.client_visible && !t.parent_id && <span className="small muted" title="Hidden from the client view"><Icon n="eye" s={13} /></span>}{t.overdue && <span className="small nowrap" style={{ color: 'var(--red)' }}>overdue</span>}</div></td>
        <td className="small nowrap">{fmt(t.planned_start)} → {fmt(t.planned_end)}</td><td className="mono">{t.duration ?? '—'}</td>
        <td style={{ width: 110 }}>{work && !hasKids ? <input type="number" min="0" max="100" defaultValue={Math.round(t.actual_progress * 100)} key={t.actual_progress} style={{ width: 70 }} onBlur={(e) => { const v = Math.max(0, Math.min(100, Number(e.target.value))) / 100; if (v !== t.actual_progress) run(() => patch(`/api/tasks/${t.id}`, { actual_progress: v })); }} aria-label={`Actual progress for ${t.name}`} /> : <span className="mono" title={hasKids ? 'From subtasks' : undefined}>{pct(t.actual_progress)}</span>}</td>
        <td>{work ? <select value={t.status_id || ''} onChange={(e) => run(() => patch(`/api/tasks/${t.id}`, { status_id: Number(e.target.value) }))} style={{ width: 130, borderLeft: `4px solid ${st?.color || '#ccc'}` }} aria-label={`Status of ${t.name}`}>{taskStatuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : <StatusChip id={t.status_id} statuses={statuses} />}</td>
        <td><HealthChip h={t.health} /></td><td className="small" title={t.owner_name ? `Owner: ${t.owner_name}` : undefined}>{t.assignees?.length ? <Avatars ids={t.assignees} users={users} /> : t.owner_name || '—'}</td><td className="dept">{t.department_name || '—'}</td>
        {fields.map((f) => <td key={f.id} className="cf"><FieldValue f={f} v={t.custom?.[f.id]} users={users} /></td>)}
        {work && <td className="nowrap"><button className="btn icon sm ghost" title="Add subtask" onClick={() => setTf({ parentId: t.id, phaseId: t.phase_id })}><Icon n="sub" s={15} /></button><button className="btn icon sm ghost" title="Duplicate" onClick={() => run(() => post(`/api/tasks/${t.id}/duplicate`), 'Task duplicated')}><Icon n="copy" s={15} /></button>{edit && <button className="btn icon sm ghost danger" title="Delete" onClick={() => confirm(`Delete “${t.name}”${hasKids ? ` and its ${t.subtask_count} subtask(s)` : ''}?`) && run(() => del(`/api/tasks/${t.id}`), 'Task deleted')}><Icon n="trash" s={15} /></button>}</td>}</tr>);
    }
    if (!list.length) rows.push(<tr key={`empty-${ph.id}`}><td colSpan={nCols} className="small muted" style={{ paddingLeft: 48 }}>No tasks yet{edit ? ' — add one with + or drag a task here.' : '.'}</td></tr>);
    return rows;
  };
  const folderRow = (f) => { const key = `folder-${f.id}`; const isOpen = !collapsed.has(`f${f.id}`); const phs = p.phases.filter((ph) => ph.folder_id === f.id);
    return [<tr key={key} id={`row-${key}`} className={rowCls(key, 'folder-row')} {...dnd({ type: 'folder', id: f.id })}>
      <td colSpan={3}><div className="tn"><Grip /><button className={'twisty' + (isOpen ? ' open' : '')} onClick={() => toggle(`f${f.id}`)} aria-expanded={isOpen} aria-label="Open or close folder"><Icon n="right" s={14} /></button>
        <span style={{ color: f.color || 'var(--accent-2)' }}><Icon n="folder" s={16} /></span><span className="nm"><NameLink to={href.folder(pid, f.id)}>{f.name}</NameLink></span><span className="subcount">{phs.length} phase{phs.length === 1 ? '' : 's'}</span></div></td>
      <td><span className="mono">{pct(f.actual_progress)}</span></td><td colSpan={4 + fields.length} className="small muted" style={{ fontWeight: 400 }}>{f.planned_start ? `${fmt(f.planned_start)} → ${fmt(f.planned_end)}` : ''}</td>
      {work && <td className="nowrap">{edit && <><button className="btn icon sm ghost" title="Add phase to this folder" onClick={() => setPf({ folder_id: f.id })}><Icon n="plus" s={15} /></button><button className="btn icon sm ghost" title="Rename folder" onClick={() => setFf(f)}><Icon n="edit" s={15} /></button><button className="btn icon sm ghost danger" title="Remove folder (keeps its phases)" onClick={() => confirm(`Remove the folder “${f.name}”? Its phases and tasks stay in the project.`) && run(() => del(`/api/folders/${f.id}`), 'Folder removed')}><Icon n="trash" s={15} /></button></>}</td>}</tr>,
    ...(isOpen ? phs.flatMap(phaseRows) : [])]; };
  const allKeys = () => new Set([...(p.folders || []).map((f) => `f${f.id}`), ...p.phases.map((ph) => `p${ph.id}`), ...p.tasks.filter((t) => t.subtask_count).map((t) => `t${t.id}`)]);

  return <div>
    <div className="row wrap" style={{ marginBottom: 14 }}>
      {edit && <button className="btn primary" onClick={() => setPf({})}><Icon n="plus" /> Add phase</button>}{work && <button className={'btn' + (edit ? '' : ' primary')} disabled={!p.phases.length} onClick={() => setTf({ phaseId: p.phases[0]?.id })}><Icon n="plus" /> Add task</button>}
      {edit && <><button className="btn" onClick={() => setFf({})}><Icon n="folder" /> Add folder</button><button className="btn" onClick={() => setCfm(true)}><Icon n="fields" /> Custom fields</button></>}
      <button className="btn ghost right" onClick={() => setCollapsed(collapsed.size ? new Set() : allKeys())}>{collapsed.size ? 'Expand all' : 'Collapse all'}</button></div>
    {work && p.tasks.length > 0 && <div className="small muted" style={{ marginBottom: 8 }}>Drag rows by the <Icon n="grip" s={12} sw={3} /> handle: drop a task on the top half of another task to place it before, on the bottom half to make it a subtask, or on a phase to move it there. Drop a phase on a folder to group it.</div>}
    <div className="card scroll-x"><table className="t tree"><thead><tr><th>Task</th><th>Planned</th><th>Days</th><th>Actual %</th><th>Status</th><th>Health</th><th>Assignees <span className="muted" title="Internal only">(internal)</span></th><th>Department</th>{fields.map((f) => <th key={f.id} title={FIELD_TYPE_LABEL[f.type]}>{f.name}</th>)}{work && <th />}</tr></thead>
      <tbody>{top.flatMap((it) => (it.type === 'folder' ? folderRow(it.item) : phaseRows(it.item)))}</tbody></table>
      {!p.phases.length && !(p.folders || []).length && <Empty>Start by adding a phase, then add tasks to it. Group phases into folders whenever you need.</Empty>}</div>
    {edit && drag && drag.type !== 'task' && <div className={'dropzone-top' + (over?.key === 'top-0' ? ' over' : '')} {...dnd({ type: 'top', id: 0 })}>Drop here to move it to the end, outside any folder</div>}
    {(tf || openTask) && <TaskForm p={p} task={tf ? tf.task : openTask} phaseId={tf?.phaseId} parentId={tf?.parentId} readOnly={!work} initialTab={query.tab} onClose={() => (tf ? setTf(null) : closeTask())} onSaved={reload} />}
    {query.task && !openTask && p && <Modal title="Task not found" onClose={closeTask}><p>This task no longer exists or was moved to another project.</p></Modal>}
    {pf && <PhaseForm p={p} phase={pf} onClose={() => setPf(null)} onSaved={reload} />}
    {ff && <FolderForm p={p} folder={ff} onClose={() => setFf(null)} onSaved={reload} />}
    {cfm && <CustomFieldsManager p={p} onClose={() => setCfm(false)} onSaved={reload} />}
  </div>;
}
function PhaseForm({ p, phase, onClose, onSaved }) {
  const [f, setF] = useState({ name: phase.name || '', subtitle: phase.subtitle || '', folder_id: phase.folder_id || '' });
  const save = async () => { const body = { ...f, folder_id: f.folder_id ? Number(f.folder_id) : null }; const r = await act(() => (phase.id ? patch(`/api/phases/${phase.id}`, body) : post(`/api/projects/${p.project.id}/phases`, body)), 'Phase saved'); if (r) { onSaved(); onClose(); } };
  return <Modal title={phase.id ? 'Edit phase' : 'Add phase'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name.trim()}>Save</button></>}>
    <div className="col"><Field label="Phase name"><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="Phase 1" /></Field><Field label="Subtitle" hint="Shown under the phase name, e.g. “Static Website”"><input type="text" value={f.subtitle} onChange={(e) => setF({ ...f, subtitle: e.target.value })} /></Field>
      <Field label="Folder" hint="Optional — group related phases"><select value={f.folder_id} onChange={(e) => setF({ ...f, folder_id: e.target.value })}><option value="">— No folder —</option>{(p.folders || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field></div></Modal>;
}
const FOLDER_COLORS = ['#8B5CF6', '#60A5FA', '#22C55E', '#F59E0B', '#EF4444', '#EC4899', '#14B8A6', '#737373'];
function FolderForm({ p, folder, onClose, onSaved }) {
  const [f, setF] = useState({ name: folder.name || '', color: folder.color || FOLDER_COLORS[0], phase_ids: [] });
  const save = async () => { const r = await act(() => (folder.id ? patch(`/api/folders/${folder.id}`, f) : post(`/api/projects/${p.project.id}/folders`, f)), 'Folder saved'); if (r) { onSaved(); onClose(); } };
  const loose = p.phases.filter((ph) => !ph.folder_id);
  return <Modal title={folder.id ? 'Rename folder' : 'New folder'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name.trim()}>Save</button></>}>
    <div className="col"><Field label="Folder name"><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="e.g. Website build" /></Field>
      <div><div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Colour</div><div className="row">{FOLDER_COLORS.map((c) => <button key={c} type="button" onClick={() => setF({ ...f, color: c })} aria-label={c} style={{ width: 24, height: 24, borderRadius: 6, background: c, border: f.color === c ? '2px solid var(--text)' : '2px solid transparent', cursor: 'pointer' }} />)}</div></div>
      {!folder.id && loose.length > 0 && <div><div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Move these phases into the folder</div><div className="col gap-s">{loose.map((ph) => <label key={ph.id} className="check"><input type="checkbox" checked={f.phase_ids.includes(ph.id)} onChange={(e) => setF({ ...f, phase_ids: e.target.checked ? [...f.phase_ids, ph.id] : f.phase_ids.filter((x) => x !== ph.id) })} />{ph.name}{ph.subtitle ? ` – ${ph.subtitle}` : ''}</label>)}</div></div>}</div></Modal>;
}

// ---------------- custom fields manager ----------------
export function CustomFieldsManager({ p, onClose, onSaved, workspace }) {
  const { isAdmin } = useApp(); const l = useLoad(() => get(workspace ? '/api/custom-fields' : `/api/projects/${p.project.id}/custom-fields`), []); const [ed, setEd] = useState(null);
  const done = () => { l.reload(); onSaved?.(); };
  const body = <div className="col gap-l">
    <p className="small muted" style={{ margin: 0 }}>Add your own columns to tasks, like ClickUp custom fields. {workspace ? 'Workspace fields appear on every project.' : 'Fields added here belong to this project; workspace fields (set by an admin in Settings) appear on every project.'} A field marked “client sees” is shown in the client view when custom fields are switched on for the project.</p>
    <table className="t compact"><thead><tr><th>Field</th><th>Type</th><th>Where</th><th>In list</th><th>Client sees</th><th /></tr></thead><tbody>
      {(l.data || []).map((f) => { const locked = f.scope === 'workspace' && !workspace && !isAdmin; return <tr key={f.id}><td><b>{f.name}</b>{f.description && <div className="small muted">{f.description}</div>}</td><td className="small">{FIELD_TYPE_LABEL[f.type]}</td><td className="small">{f.scope === 'workspace' ? 'Workspace' : 'This project'}</td>
        <td>{f.show_in_list ? 'Yes' : 'No'}</td><td>{f.client_visible ? 'Yes' : 'No'}</td>
        <td className="nowrap">{!locked && (workspace || f.scope === 'project' || isAdmin) && <><button className="btn icon sm ghost" onClick={() => setEd(f)} aria-label="Edit field"><Icon n="edit" s={15} /></button><button className="btn icon sm ghost danger" aria-label="Delete field" onClick={async () => { if (confirm(`Delete the field “${f.name}”? Values stored in it are removed from all tasks.`) && (await act(() => del(`/api/custom-fields/${f.id}`), 'Field deleted')) !== undefined) done(); }}><Icon n="trash" s={15} /></button></>}</td></tr>; })}
    </tbody></table>{l.data && !l.data.length && <Empty>No custom fields yet.</Empty>}
    <div><button className="btn primary" onClick={() => setEd({})}><Icon n="plus" s={15} /> New field</button></div>
    {ed && <FieldForm p={p} f={ed} workspace={workspace} onClose={() => setEd(null)} onSaved={done} />}
  </div>;
  if (workspace) return body;
  return <Modal title="Custom fields" wide onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>{body}</Modal>;
}
function FieldForm({ p, f, workspace, onClose, onSaved }) {
  const isNew = !f.id; const [x, setX] = useState({ name: f.name || '', type: f.type || 'text', description: f.description || '', client_visible: !!f.client_visible, show_in_list: f.show_in_list !== false, options: f.options || {} });
  const choices = x.options.choices || []; const needsChoices = x.type === 'dropdown' || x.type === 'labels';
  const setChoices = (c) => setX({ ...x, options: { ...x.options, choices: c } });
  const save = async () => { const b = { ...x, project_id: workspace ? undefined : p.project.id }; const r = await act(() => (isNew ? post('/api/custom-fields', b) : patch(`/api/custom-fields/${f.id}`, b)), 'Field saved'); if (r !== undefined) { onSaved(); onClose(); } };
  return <Modal title={isNew ? 'New custom field' : `Edit “${f.name}”`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!x.name.trim() || (needsChoices && !choices.some((c) => c.label?.trim()))}>Save field</button></>}>
    <div className="col"><div className="grid g2"><Field label="Field name"><input type="text" value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} autoFocus placeholder="e.g. Story points" /></Field>
      <Field label="Type" hint={isNew ? undefined : 'The type cannot change after creation'}><select value={x.type} disabled={!isNew} onChange={(e) => setX({ ...x, type: e.target.value, options: (e.target.value === 'dropdown' || e.target.value === 'labels') && !choices.length ? { choices: [{ id: 'a', label: '', color: '#8B5CF6' }] } : x.options })}>{Object.entries(FIELD_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div>
      <Field label="Description" hint="Optional help text shown under the field"><input type="text" value={x.description} onChange={(e) => setX({ ...x, description: e.target.value })} /></Field>
      {needsChoices && <div><div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Options</div><div className="col gap-s">{choices.map((c, i) => <div key={c.id || i} className="row"><input type="color" value={c.color || '#8B5CF6'} onChange={(e) => setChoices(choices.map((y, j) => (j === i ? { ...y, color: e.target.value } : y)))} style={{ width: 38, height: 32, padding: 0, border: 0, background: 'none' }} aria-label="Option colour" />
        <input type="text" value={c.label} placeholder={`Option ${i + 1}`} onChange={(e) => setChoices(choices.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} /><button className="btn icon ghost danger" onClick={() => setChoices(choices.filter((_, j) => j !== i))} aria-label="Remove option"><Icon n="x" s={15} /></button></div>)}
        <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setChoices([...choices, { id: `o${Date.now().toString(36)}`, label: '', color: FOLDER_COLORS[choices.length % FOLDER_COLORS.length] }])}><Icon n="plus" s={14} /> Add option</button></div></div>}
      {x.type === 'currency' && <Field label="Currency" hint="3-letter code"><input type="text" maxLength={3} value={x.options.currency || 'EGP'} onChange={(e) => setX({ ...x, options: { ...x.options, currency: e.target.value.toUpperCase() } })} style={{ width: 100 }} /></Field>}
      {x.type === 'number' && <Field label="Decimal places"><input type="number" min="0" max="4" value={x.options.decimals ?? 0} onChange={(e) => setX({ ...x, options: { ...x.options, decimals: Number(e.target.value) } })} style={{ width: 100 }} /></Field>}
      {x.type === 'rating' && <Field label="Stars"><input type="number" min="3" max="10" value={x.options.max ?? 5} onChange={(e) => setX({ ...x, options: { ...x.options, max: Number(e.target.value) } })} style={{ width: 100 }} /></Field>}
      <label className="check"><input type="checkbox" checked={x.show_in_list} onChange={(e) => setX({ ...x, show_in_list: e.target.checked })} /> Show as a column in the task list</label>
      <label className="check"><input type="checkbox" checked={x.client_visible} disabled={x.type === 'people'} onChange={(e) => setX({ ...x, client_visible: e.target.checked })} /> Client sees this field (in the client view, when custom fields are switched on){x.type === 'people' && ' — people fields are always internal'}</label></div></Modal>;
}

// ---------------- Client view (set once per project, change any time) + view-only link ----------------
export const VIS = [['overview', 'Project overview', 'Name, description and kick-off'], ['status', 'Project status', 'The status you set for the project and its phases'], ['progress', 'Published progress', 'The overall % you publish through Client updates — never the live internal value'],
  ['milestones', 'Milestones & deliverables', 'Published milestones, their deliverables and agreed dates'], ['requests', 'Actions needed from the client', 'Published client action items'], ['minutes', 'Meeting minutes', 'Only minutes you choose to share, after approval'],
  ['phases', 'Phases', 'Phase names (and dates if Dates is on)'], ['departments', 'Department on items', 'Which team works on it — never the person'], ['plannedDates', 'Internal plan dates & timeline', 'Planned dates and the Gantt chart from your internal plan'],
  ['tasks', 'Task list (detailed)', 'Top-level tasks marked “show to client”. Off by default; subtasks never'], ['percentages', 'Task completion % (live)', 'Live per-task progress — only with the task list'],
  ['customFields', 'Custom fields', 'Only fields marked “client sees”'], ['dependencies', 'Dependencies', 'Hand-offs between tasks'], ['thirdParty', 'Third-party details', 'Names of external parties'], ['updates', 'Project updates', 'Written updates, after approval'],
  ['deliverables', 'Files', 'Files, after approval'], ['approvals', 'Approvals received', 'Approval records, after approval']];
const linkUrl = (token) => `${location.origin}/#/portal/${token}`;
function ClientViewTab({ p, reload }) {
  const pid = p.project.id; const [view, setView] = useState(p.client_view || {}); const [dirty, setDirty] = useState(false);
  const l = useLoad(() => get(`/api/projects/${pid}/share-links`), [pid]); const [preview, setPreview] = useState(null);
  const links = l.data || []; const main = links.find((x) => x.active) || links[0];
  const save = async () => { const r = await act(() => put(`/api/projects/${pid}/client-view`, { view }), 'Client view saved — every link of this project now shows it'); if (r) { setDirty(false); reload(); } };
  const create = async () => { const r = await act(() => post(`/api/projects/${pid}/share-links`, { label: 'Client link', view: dirty ? view : undefined }), 'Client link created'); if (r) { if (dirty) { setDirty(false); reload(); } l.reload(); copyText(linkUrl(r.token)); } };
  const openPreview = async () => { if (dirty) await save(); const d = await act(() => get(`/api/projects/${pid}/client-preview`)); if (d) setPreview(d); };
  return <div className="col gap-l">
    <div className="card"><div className="card-h"><span className="ic"><Icon n="eye" s={16} /></span><h2>What the client sees</h2><span className="small muted">Set once for this project and change it whenever you need. All links of the project show the same view.</span>
      <div className="row right"><button className="btn" onClick={openPreview}><Icon n="eye" s={15} /> Preview as client</button><button className="btn primary" disabled={!dirty} onClick={save}>Save view</button></div></div>
      <div className="card-b"><div className="vis-grid">{VIS.map(([k, lab, hint]) => <label key={k} className="check"><input type="checkbox" checked={!!view[k]} onChange={(e) => { setView({ ...view, [k]: e.target.checked }); setDirty(true); }} /><span>{lab}<small>{hint}</small></span></label>)}</div>
        <div className="alert small" style={{ marginTop: 14 }}>Nothing reaches the client without approval: milestones, deliverables, progress, updates, files and minutes are published through <b>Client updates</b>. Owners, assignees, subtasks, internal descriptions, comments and messages are never shown. Tasks show their <b>department</b> instead of the person. Each task, file, update and approval also has its own “show to client” switch.</div></div></div>
    <div className="card"><div className="card-h"><span className="ic"><Icon n="link" s={16} /></span><h2>View-only link</h2><span className="small muted">Anyone with the link can view — no login, read-only.</span>{links.length === 0 && <button className="btn primary right" onClick={create}><Icon n="link" s={15} /> Create client link</button>}</div>
      <div className="card-b col">{l.loading && !l.data ? <span className="muted small">Loading…</span> : !links.length ? <span className="muted small">No link yet. Create one, then send it to your client. You can copy it again any time.</span> : links.map((x) => <LinkCard key={x.id} x={x} primary={x.id === main?.id} reload={l.reload} />)}
        {links.length > 0 && <div><button className="btn sm" onClick={create}><Icon n="plus" s={14} /> Another link (e.g. for a different contact)</button></div>}</div></div>
    {preview && <div className="drawer-scrim" onMouseDown={(e) => e.target === e.currentTarget && setPreview(null)}><div className="drawer" style={{ width: 'min(1180px, 100%)' }}>
      <div className="modal-h"><h2>Client preview</h2><span className="small muted">Exactly what the link shows right now</span><button className="btn icon ghost right" onClick={() => setPreview(null)} aria-label="Close"><Icon n="x" /></button></div>
      <div className="modal-b" style={{ padding: 0 }}><PortalView v={preview} preview /></div></div></div>}
  </div>;
}
function LinkCard({ x, primary, reload }) {
  const [exp, setExp] = useState(x.expires_at ? x.expires_at.slice(0, 10) : ''); const url = x.token ? linkUrl(x.token) : null;
  const doit = async (fn, ok) => { if ((await act(fn, ok)) !== undefined) reload(); };
  return <div className="panel card-b col gap-s">
    <div className="row wrap"><b>{x.label || 'Client link'}</b>{primary && <span className="chip plain" style={{ '--c': 'var(--accent)' }}>Main</span>}<span className="chip" style={{ '--c': x.active ? 'var(--green)' : 'var(--red)' }}>{x.revoked_at ? 'Switched off' : x.active ? 'Active' : 'Expired'}</span>
      <span className="small muted">{x.last_viewed_at ? `Last opened ${fmtDT(x.last_viewed_at)}` : 'Not opened yet'}</span></div>
    {url ? <div className="linkbox"><input type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Client link" /><button className="btn" onClick={() => copyText(url)}><Icon n="copy" s={15} /> Copy</button><a className="btn" href={url} target="_blank" rel="noreferrer"><Icon n="ext" s={15} /> Open</a></div>
      : <div className="alert small">This link was created before links could be copied again (…{x.token_hint}). Regenerate it to get a link you can copy at any time — the old address stops working.</div>}
    <div className="row wrap"><label className="row small muted">Expires <input type="date" value={exp} min={todayISO()} onChange={(e) => setExp(e.target.value)} style={{ width: 160 }} /></label>
      {(exp || '') !== (x.expires_at ? x.expires_at.slice(0, 10) : '') && <button className="btn sm" onClick={() => doit(() => patch(`/api/share-links/${x.id}`, { expires_at: exp || null }), 'Expiry saved')}>Save expiry</button>}
      <span className="right" />{x.revoked_at ? <button className="btn sm" onClick={() => doit(() => post(`/api/share-links/${x.id}/restore`), 'Link switched on')}>Switch on</button> : <button className="btn sm" onClick={() => doit(() => post(`/api/share-links/${x.id}/revoke`), 'Link switched off')}>Switch off</button>}
      <button className="btn sm" onClick={async () => { if (!confirm('Create a new address for this link? The current address stops working immediately.')) return; const r = await act(() => post(`/api/share-links/${x.id}/regenerate`), 'New link created and copied'); if (r) { copyText(linkUrl(r.token)); reload(); } }}>Regenerate</button>
      <button className="btn icon sm ghost danger" aria-label="Delete link" onClick={() => confirm('Delete this link permanently?') && doit(() => del(`/api/share-links/${x.id}`), 'Link deleted')}><Icon n="trash" s={14} /></button></div>
  </div>;
}

// ---------------- Dependencies ----------------
function Dependencies({ p, edit, reload }) {
  const [m, setM] = useState(false); const name = (id) => p.tasks.find((t) => t.id === id)?.name || '?';
  return <div className="card"><div className="card-h"><h2>Task dependencies</h2>{edit && <button className="btn sm primary right" onClick={() => setM(true)}><Icon n="plus" s={14} /> Add dependency</button>}</div><div className="scroll-x"><table className="t"><thead><tr><th>Predecessor</th><th>→ Successor</th><th>Type</th><th>Responsible</th><th>Third party</th><th>Status</th><th>Client sees</th>{edit && <th />}</tr></thead><tbody>
    {p.dependencies.map((d) => <tr key={d.id}><td><NameLink to={href.task(p.project.id, d.predecessor_id)}>{name(d.predecessor_id)}</NameLink></td><td><NameLink to={href.task(p.project.id, d.successor_id)}>{name(d.successor_id)}</NameLink></td><td className="small">{d.type}{d.lag ? ` ${d.lag > 0 ? '+' : ''}${d.lag}d` : ''}</td><td>{PARTY[d.responsible_party]}</td><td className="small">{d.third_party_name ? `${d.third_party_name}${d.dependency_type ? ` · ${d.dependency_type}` : ''}` : '—'}</td>
      <td>{edit ? <select value={d.dep_status} onChange={async (e) => { await act(() => patch(`/api/dependencies/${d.id}`, { dep_status: e.target.value })); reload(); }} style={{ width: 120 }}>{['pending', 'in progress', 'received', 'blocked'].map((x) => <option key={x}>{x}</option>)}</select> : d.dep_status}</td>
      <td>{edit ? <input type="checkbox" checked={d.client_visible} onChange={async (e) => { await act(() => patch(`/api/dependencies/${d.id}`, { client_visible: e.target.checked })); reload(); }} aria-label="Visible to client if dependencies are shown" /> : d.client_visible ? 'Yes' : 'No'}</td>
      {edit && <td><button className="btn icon sm ghost danger" onClick={async () => { await act(() => del(`/api/dependencies/${d.id}`), 'Removed'); reload(); }}><Icon n="trash" s={15} /></button></td>}</tr>)}</tbody></table>
    {!p.dependencies.length && <Empty>No dependencies defined.</Empty>}</div>{m && <DepForm p={p} onClose={() => setM(false)} onSaved={reload} />}</div>;
}
function DepForm({ p, onClose, onSaved }) {
  const [f, setF] = useState({ predecessor_id: '', successor_id: '', type: 'FS', lag: 0, responsible_party: 'trendlix', third_party_name: '', dependency_type: '', client_visible: false }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const r = await act(() => post(`/api/projects/${p.project.id}/dependencies`, { ...f, predecessor_id: Number(f.predecessor_id), successor_id: Number(f.successor_id), lag: Number(f.lag) }), 'Dependency added'); if (r) { if (r.shifted?.length) toast(`${r.shifted.length} task(s) rescheduled`); onSaved(); onClose(); } };
  const opts = p.tasks.map((t) => <option key={t.id} value={t.id}>{t.parent_id ? '↳ ' : ''}{t.name.slice(0, 70)}</option>);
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
  const add = async () => { const r = await act(() => post(`/api/projects/${p.project.id}/updates`, { body: t, client_visible: cv }), 'Update posted'); if (r) { shareToast(r); setT(''); u.reload(); } };
  const up = async (file) => { if (!file) return; await act(() => upload(`/api/files?owner_type=project&owner_id=${p.project.id}&name=${encodeURIComponent(file.name)}`, file), 'File uploaded'); fl.reload(); };
  return <div className="grid g2"><div className="card"><div className="card-h"><h2>Project updates</h2></div><div className="card-b col">
    {edit && <div className="col gap-s"><textarea placeholder="Write a status update…" value={t} onChange={(e) => setT(e.target.value)} /><div className="row"><label className="check"><input type="checkbox" checked={cv} onChange={(e) => setCv(e.target.checked)} /> Visible to client (when updates are enabled)</label><button className="btn primary sm right" disabled={!t.trim()} onClick={add}>Post</button></div></div>}
    {(u.data || []).map((x) => <div key={x.id} className="panel card-b"><div className="small muted row">{fmtDT(x.created_at)} · {x.author}{x.client_visible ? <span className="chip" style={{ '--c': 'var(--blue)' }}>Shown to client</span> : <span className="chip" style={{ '--c': 'var(--grey)' }}>Internal</span>}{edit && !x.client_visible && <button className="btn sm ghost" onClick={async () => { shareToast(await act(() => patch(`/api/updates/${x.id}`, { client_visible: true }))); u.reload(); }}>Share with client…</button>}{edit && !!x.client_visible && <button className="btn sm ghost" onClick={async () => { await act(() => patch(`/api/updates/${x.id}`, { client_visible: false }), 'Hidden from the client'); u.reload(); }}>Hide from client</button>}{edit && <button className="btn icon sm ghost danger right" onClick={async () => { await act(() => del(`/api/updates/${x.id}`)); u.reload(); }}><Icon n="trash" s={14} /></button>}</div><div style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{x.body}</div></div>)}
    {u.data && !u.data.length && <Empty>No updates yet.</Empty>}</div></div>
    <div className="card"><div className="card-h"><h2>Deliverables &amp; attachments</h2>{edit && <label className="btn sm right"><input type="file" hidden onChange={(e) => up(e.target.files[0])} /><Icon n="upload" s={14} /> Upload</label>}</div><div className="card-b col gap-s">
      {(fl.data || []).map((f) => <div key={f.id} className="row"><a href={`/api/files/${f.id}/download`}>{f.name}</a><span className="small muted">{Math.ceil(f.size / 1024)} KB</span>{edit && <><label className="check small right"><input type="checkbox" checked={f.client_visible} onChange={async (e) => { shareToast(await act(() => patch(`/api/files/${f.id}`, { client_visible: e.target.checked }))); fl.reload(); }} /> Client</label><button className="btn icon sm ghost danger" onClick={async () => { if (confirm('Delete this file?')) { await act(() => del(`/api/files/${f.id}`)); fl.reload(); } }}><Icon n="trash" s={14} /></button></>}</div>)}
      {fl.data && !fl.data.length && <span className="muted small">No files.</span>}</div></div></div>;
}

// ---------------- Excel ----------------
function ExcelTab({ p, edit, reload }) {
  const { config } = useApp();
  const chk = useLoad(() => (p.tasks.length ? get(`/api/projects/${p.project.id}/export-check`).catch((e) => ({ error: e.message })) : Promise.resolve({ error: 'Add at least one task before exporting.' })), [p.project.id, p.tasks.length]);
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
        <td>{edit ? <input type="checkbox" checked={a.client_visible} onChange={async (e) => { shareToast(await act(() => patch(`/api/approvals/${a.id}`, { client_visible: e.target.checked }))); l.reload(); }} aria-label="Show to client when approvals are enabled for the link" /> : a.client_visible ? 'Yes' : 'No'}</td>
        {edit && <td className="nowrap"><button className="btn icon sm ghost" onClick={() => setM(a)} aria-label="Edit"><Icon n="edit" s={15} /></button><button className="btn icon sm ghost danger" aria-label="Delete" onClick={async () => { if (confirm('Delete this approval record?')) { await act(() => del(`/api/approvals/${a.id}`), 'Deleted'); l.reload(); } }}><Icon n="trash" s={15} /></button></td>}</tr>)}
    </tbody></table>{l.data && !l.data.length && <Empty>No approvals recorded yet.</Empty>}</div>
    {m && <ApprovalForm p={p} a={m} onClose={() => setM(null)} onSaved={l.reload} />}</div>;
}
function ApprovalForm({ p, a, onClose, onSaved }) {
  const [f, setF] = useState({ title: '', approved_by: '', approved_on: new Date().toISOString().slice(0, 10), method: 'email', client_visible: false, ...a, task_id: a.task_id || '', reference: a.reference || '', note: a.note || '' }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const body = { ...f, task_id: f.task_id ? Number(f.task_id) : null }; const r = await act(() => (a.id ? patch(`/api/approvals/${a.id}`, body) : post(`/api/projects/${p.project.id}/approvals`, body)), 'Approval saved'); if (r) { shareToast(r); onSaved(); onClose(); } };
  return <Modal title={a.id ? 'Edit approval' : 'Record approval'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.title || !f.approved_by || !f.approved_on} onClick={save}>Save</button></>}>
    <div className="grid g2"><div style={{ gridColumn: '1 / -1' }}><Field label="What was approved"><input type="text" value={f.title} onChange={s('title')} autoFocus placeholder="e.g. UI/UX prototypes v2" /></Field></div>
      <Field label="Approved by (client contact)"><input type="text" value={f.approved_by} onChange={s('approved_by')} /></Field><Field label="Approval date"><input type="date" value={f.approved_on} onChange={s('approved_on')} /></Field>
      <Field label="Received via"><select value={f.method} onChange={s('method')}>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Related task" hint="Optional"><select value={f.task_id} onChange={s('task_id')}><option value="">—</option>{p.tasks.map((t) => <option key={t.id} value={t.id}>{t.name.slice(0, 70)}</option>)}</select></Field>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Reference" hint="Internal — e.g. email subject or document number"><input type="text" value={f.reference} onChange={s('reference')} /></Field></div>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Internal note"><textarea value={f.note} onChange={s('note')} /></Field></div></div>
    <label className="check" style={{ marginTop: 12 }}><input type="checkbox" checked={!!f.client_visible} onChange={(e) => setF({ ...f, client_visible: e.target.checked })} /> Show in the client portal (title, approver, date and method only — when the link allows approvals)</label></Modal>;
}
