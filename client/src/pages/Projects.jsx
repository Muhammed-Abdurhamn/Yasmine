import { useState } from 'react';
import { useApp, useLoad, Modal, Field, VField, Empty, HealthChip, Progress, StatusChip, NameLink, act, go, fmt, toast, href, emailError, phoneError } from '../ui.jsx';
import { get, post, qs, upload } from '../api.js';

export function NewProject({ clientId, onClose, from }) {
  const { users, calendars, isAdmin, user } = useApp(); const clients = useLoad(() => get('/api/clients'), []); const templates = useLoad(() => get('/api/projects?templates=1'), []); const existing = useLoad(() => get('/api/projects'), []);
  const [f, setF] = useState({ client_id: clientId || '', name: '', kickoff_date: '', pm_id: user.role === 'project_manager' ? user.id : '', calendar_id: '', from_project_id: from || '', reset_progress: true, contact_name: '', contact_email: '', contact_phone: '' });
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const [touched, setTouched] = useState({});
  // the client's main contact is suggested as the project contact person (editable)
  const pickClient = (e) => { const c = (clients.data || []).find((x) => x.id === Number(e.target.value)); setF({ ...f, client_id: e.target.value, contact_name: f.contact_name || c?.contact_name || '', contact_email: f.contact_email || c?.contact_email || '', contact_phone: f.contact_phone || c?.contact_phone || '' }); };
  const errs = { client_id: f.client_id ? '' : 'Choose a client', name: f.name.trim() ? '' : 'Project name is required', contact_email: emailError(f.contact_email), contact_phone: phoneError(f.contact_phone) };
  const show = (k) => (touched[k] || touched.all) && errs[k]; const blur = (k) => () => setTouched({ ...touched, [k]: true });
  const save = async () => { if (Object.values(errs).some(Boolean)) { setTouched({ all: true }); return; } const r = await act(() => post('/api/projects', { ...f, calendar_id: f.calendar_id || undefined, pm_id: f.pm_id || undefined, from_project_id: f.from_project_id || undefined }), 'Project created'); if (r) { onClose(); go(`/projects/${r.id}`); } };
  return <Modal title="New project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Create project</button></>}>
    <div className="grid g2">
      <VField label="Client" error={show('client_id')}><select value={f.client_id} onChange={pickClient} onBlur={blur('client_id')}><option value="">Select…</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></VField>
      <VField label="Project name" error={show('name')}><input type="text" value={f.name} onChange={s('name')} onBlur={blur('name')} autoFocus /></VField>
      <Field label="Kick-off date"><input type="date" value={f.kickoff_date} onChange={s('kickoff_date')} /></Field>
      <Field label="Project manager"><select value={f.pm_id} onChange={s('pm_id')} disabled={!isAdmin && user.role === 'project_manager'}><option value="">Unassigned</option>{users.filter((u) => ['super_admin', 'project_manager'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Working calendar" hint="Default: Sunday–Thursday"><select value={f.calendar_id} onChange={s('calendar_id')}><option value="">Default calendar</option>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Start from" hint="Copies phases, tasks and dependencies; the copy is fully independent"><select value={f.from_project_id} onChange={s('from_project_id')}><option value="">Blank project</option>{[{ label: 'Reusable templates', items: templates.data || [] }, { label: 'Existing projects', items: existing.data || [] }].filter((g) => g.items.length).map((g) => <optgroup key={g.label} label={g.label}>{g.items.map((t) => <option key={t.id} value={t.id}>{t.name}{t.client_name && g.label !== 'Reusable templates' ? ` — ${t.client_name}` : ''}</option>)}</optgroup>)}</select></Field>
    </div>
    <h3 style={{ margin: '18px 0 8px' }}>Client contact person</h3>
    <div className="grid g3"><Field label="Name"><input type="text" value={f.contact_name} onChange={s('contact_name')} /></Field>
      <VField label="Email" error={(touched.contact_email || touched.all || f.contact_email.length > 5) && errs.contact_email}><input type="email" value={f.contact_email} onChange={s('contact_email')} onBlur={blur('contact_email')} placeholder="name@company.com" /></VField>
      <VField label="Phone number" error={(touched.contact_phone || touched.all) && errs.contact_phone}><input type="tel" value={f.contact_phone} onChange={s('contact_phone')} onBlur={blur('contact_phone')} placeholder="+20 100 123 4567" /></VField></div>
    {f.from_project_id && <label className="check" style={{ marginTop: 14 }}><input type="checkbox" checked={f.reset_progress} onChange={(e) => setF({ ...f, reset_progress: e.target.checked })} /> Reset progress and actual dates in the copy</label>}
  </Modal>;
}

export function DuplicateProject({ project, onClose }) {
  const { isPM } = useApp(); const [f, setF] = useState({ name: `${project.name} (copy)`, kickoff_date: project.kickoff_date || '', as_template: false, reset_progress: true, copy: { phases: true, tasks: true, dependencies: true, template: true } });
  const tog = (k) => (e) => setF({ ...f, copy: { ...f.copy, [k]: e.target.checked } });
  const save = async () => { const r = await act(() => post(`/api/projects/${project.id}/duplicate`, f), 'Project duplicated'); if (r) { onClose(); go(`/projects/${r.id}`); } };
  return <Modal title="Duplicate project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Duplicate</button></>}>
    <div className="col"><Field label="New project name"><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
      <Field label="New kick-off date" hint="All planned dates shift by the same amount"><input type="date" value={f.kickoff_date} onChange={(e) => setF({ ...f, kickoff_date: e.target.value })} /></Field>
      <div className="grid g2"><label className="check"><input type="checkbox" checked={f.copy.phases} onChange={tog('phases')} /> Phases</label><label className="check"><input type="checkbox" checked={f.copy.tasks} onChange={tog('tasks')} disabled={!f.copy.phases} /> Tasks &amp; subtasks</label>
        <label className="check"><input type="checkbox" checked={f.copy.dependencies} onChange={tog('dependencies')} /> Dependencies</label><label className="check"><input type="checkbox" checked={f.copy.template} onChange={tog('template')} /> Excel template</label><label className="check"><input type="checkbox" checked={f.copy.fields !== false} onChange={tog('fields')} /> Custom fields</label></div>
      <label className="check"><input type="checkbox" checked={f.reset_progress} onChange={(e) => setF({ ...f, reset_progress: e.target.checked })} /> Reset progress &amp; actual dates</label>
      <label className="check"><input type="checkbox" checked={f.as_template} onChange={(e) => setF({ ...f, as_template: e.target.checked })} /> Save as reusable project template</label>
      <div className="alert small">The copy is independent: changing it never affects the original.</div></div></Modal>;
}

// ---- Excel import wizard: upload → preview/mapping → create project (the workbook is kept as this project's export template) ----
const FIELD_LABELS = { phase: 'Phase', name: 'Task', days: 'Working days', pStart: 'Planned start', pEnd: 'Planned end', aStart: 'Actual start', aEnd: 'Actual end', progress: 'Progress', status: 'Status', note: 'Notes' };
function ImportWizard({ onClose }) {
  const { users, calendars, user } = useApp(); const clients = useLoad(() => get('/api/clients'), []);
  const [pv, setPv] = useState(null); const [fileId, setFileId] = useState(null); const [busy, setBusy] = useState(false); const [map, setMap] = useState({}); const [sheet, setSheet] = useState('');
  const [f, setF] = useState({ client_id: '', name: '', kickoff_date: '', pm_id: user.role === 'project_manager' ? user.id : '', calendar_id: '', save_as_template: true, chain_deps: true });
  const apply = (r) => { setPv(r); setMap(r.map); setSheet(r.sheet); setF((x) => ({ ...x, name: x.name || r.projectName || '', kickoff_date: x.kickoff_date || r.kickoff || '' })); };
  const onFile = async (file) => { if (!file) return; setBusy(true); try { const r = await upload(`/api/import/upload?name=${encodeURIComponent(file.name)}`, file); setFileId(r.file_id); apply(r); } catch (e) { toast(e.message, true); } finally { setBusy(false); } };
  const repreview = async (m2 = map, sh = sheet) => { setBusy(true); try { const r = await post('/api/import/preview', { file_id: fileId, sheet: sh, map: m2 }); setPv(r); setMap(r.map); } catch (e) { toast(e.message, true); } finally { setBusy(false); } };
  const commit = async () => { const r = await act(() => post('/api/import/commit', { ...f, file_id: fileId, sheet: pv.sheet, headerRow: pv.headerRow, firstRow: pv.firstRow, map, calendar_id: f.calendar_id || undefined, pm_id: f.pm_id || undefined }), 'Project imported'); if (r) { onClose(); go(`/projects/${r.id}`); } };
  const cols = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return <Modal title="Import project from Excel" wide onClose={onClose} footer={pv && <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.client_id || !f.name || busy || !pv.rows.length} onClick={commit}>Import {pv.rows.length} tasks</button></>}>
    {!pv ? <div className="col" style={{ alignItems: 'center', padding: 30 }}><p className="muted" style={{ textAlign: 'center', maxWidth: 520 }}>Upload your existing timeline workbook. It is stored as this project’s <b>export template</b>, so exports keep your sheet design, colours, fonts, merged cells, conditional formatting and Gantt layout.</p>
      <label className="btn primary"><input type="file" accept=".xlsx" hidden onChange={(e) => onFile(e.target.files[0])} />{busy ? 'Reading workbook…' : 'Choose .xlsx workbook'}</label></div>
      : <div className="col gap-l">
        <div className="grid g3"><Field label="Client"><select value={f.client_id} onChange={s('client_id')}><option value="">Select…</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Project name"><input type="text" value={f.name} onChange={s('name')} /></Field><Field label="Kick-off date"><input type="date" value={f.kickoff_date} onChange={s('kickoff_date')} /></Field>
          <Field label="Project manager"><select value={f.pm_id} onChange={s('pm_id')}><option value="">Unassigned</option>{users.filter((u) => ['super_admin', 'project_manager'].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          <Field label="Working calendar"><select value={f.calendar_id} onChange={s('calendar_id')}><option value="">Default</option>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Worksheet"><select value={sheet} onChange={(e) => { setSheet(e.target.value); repreview({}, e.target.value); }}>{pv.sheets.map((x) => <option key={x.name} value={x.name}>{x.name}{x.hidden ? ' (hidden)' : ''}</option>)}</select></Field></div>
        <div><h3 style={{ marginBottom: 8 }}>Column mapping</h3><div className="row wrap">{Object.entries(FIELD_LABELS).map(([k, l]) => <label key={k} className="f" style={{ width: 118 }}>{l}<select value={map[k] || ''} onChange={(e) => { const m2 = { ...map, [k]: e.target.value }; if (!e.target.value) delete m2[k]; setMap(m2); repreview(m2); }}><option value="">— none —</option>{cols.map((c) => <option key={c}>{c}</option>)}</select></label>)}</div></div>
        {pv.issues.length > 0 && <div className="alert err"><b>{pv.issues.length} issue{pv.issues.length > 1 ? 's' : ''} found</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{pv.issues.slice(0, 8).map((i, k) => <li key={k}>Row {i.row}: {i.message}</li>)}</ul></div>}
        <div className="card scroll-x" style={{ maxHeight: 320, overflow: 'auto' }}><table className="t"><thead><tr><th>Row</th><th>Phase</th><th>Task</th><th>Days</th><th>Planned</th><th>Actual</th><th>%</th><th>Status</th></tr></thead><tbody>
          {pv.rows.map((r) => <tr key={r.row} style={r.issues.length ? { background: 'color-mix(in srgb, var(--red) 10%, transparent)' } : undefined}><td className="muted">{r.row}</td><td className="small">{r.phase.name}{r.phase.subtitle ? ` – ${r.phase.subtitle}` : ''}</td><td style={{ maxWidth: 320 }}>{r.name.slice(0, 90)}</td><td>{r.days ?? '—'}</td><td className="small nowrap">{fmt(r.pStart)} → {fmt(r.pEnd)}</td><td className="small nowrap">{fmt(r.aStart)} → {fmt(r.aEnd)}</td><td>{Math.round(r.progress * 100)}%</td><td className="small">{r.status || '—'}</td></tr>)}
        </tbody></table></div>
        <div className="row wrap"><label className="check"><input type="checkbox" checked={f.save_as_template} onChange={(e) => setF({ ...f, save_as_template: e.target.checked })} /> Keep this workbook as the project’s export template</label><label className="check"><input type="checkbox" checked={f.chain_deps} onChange={(e) => setF({ ...f, chain_deps: e.target.checked })} /> Create dependencies for sequential tasks</label>{pv.statusDate && <label className="check"><input type="checkbox" checked={!!f.keep_status_date} onChange={(e) => setF({ ...f, keep_status_date: e.target.checked })} /> Measure progress as of the workbook’s status date ({fmt(pv.statusDate)}) instead of today</label>}</div>
      </div>}
  </Modal>;
}

export function Projects() {
  const { isPM, statuses } = useApp(); const [f, setF] = useState({ q: '', archived: '', templates: '' }); const [modal, setModal] = useState(null);
  const d = useLoad(() => get('/api/projects' + qs(f)), [JSON.stringify(f)]);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Projects</h1><p>All projects across clients — create, duplicate, archive and reuse templates.</p></div>
        {isPM && <div className="row right"><button className="btn" onClick={() => setModal('import')}>Import from Excel</button><button className="btn primary" onClick={() => setModal('new')}>New project</button></div>}</div>
      <div className="filters"><input type="search" placeholder="Search projects or clients…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search projects" />
        <select value={f.templates ? 't' : f.archived ? 'a' : ''} onChange={(e) => setF({ ...f, templates: e.target.value === 't' ? '1' : '', archived: e.target.value === 'a' ? '1' : '' })} aria-label="View"><option value="">Active projects</option><option value="a">Archived</option><option value="t">Reusable templates</option></select></div>
      <div className="card scroll-x"><table className="t"><thead><tr><th>Project</th><th>Client</th><th>Manager</th><th>Status</th><th>Health</th><th>Progress</th><th>Planned</th></tr></thead><tbody>
        {(d.data || []).map((p) => <tr key={p.id} className="hover" onClick={() => go(`/projects/${p.id}`)}><td><NameLink to={href.project(p.id)}><b>{p.name}</b></NameLink></td><td><NameLink to={href.client(p.client_id)}>{p.client_name}</NameLink></td><td>{p.pm_name || '—'}</td><td><StatusChip id={p.status_id} statuses={statuses} /></td><td><HealthChip h={p.health} /></td><td style={{ minWidth: 150 }}><Progress planned={p.planned_progress} actual={p.actual_progress} health={p.health} /></td><td className="small nowrap">{fmt(p.planned_start)} → {fmt(p.planned_end)}</td></tr>)}
      </tbody></table>{d.data && !d.data.length && <Empty>No projects here yet.</Empty>}</div>
      {modal === 'new' && <NewProject onClose={() => setModal(null)} />}{modal === 'import' && <ImportWizard onClose={() => setModal(null)} />}
    </div>
  );
}
