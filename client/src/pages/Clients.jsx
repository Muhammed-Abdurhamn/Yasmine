import { useState } from 'react';
import { useApp, useLoad, Modal, Field, VField, Empty, HealthChip, Progress, StatusChip, Icon, NameLink, act, go, fmt, href, emailError, phoneError } from '../ui.jsx';
import { get, post, patch, qs } from '../api.js';
import { NewProject } from './Projects.jsx';

function ClientForm({ initial = {}, onClose, onSaved }) {
  const [f, setF] = useState({ name: '', code: '', industry: '', contact_name: '', contact_email: '', contact_phone: '', notes: '', ...initial }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const [touched, setTouched] = useState({}); const blur = (k) => () => setTouched({ ...touched, [k]: true });
  const errs = { name: (f.name || '').trim() ? '' : 'Client name is required', contact_email: emailError(f.contact_email), contact_phone: phoneError(f.contact_phone) };
  const show = (k) => (touched[k] || touched.all) && errs[k];
  const save = async () => { if (Object.values(errs).some(Boolean)) { setTouched({ all: true }); return; } const r = await act(() => (initial.id ? patch(`/api/clients/${initial.id}`, f) : post('/api/clients', f)), 'Client saved'); if (r) { onSaved(r); onClose(); } };
  return <Modal title={initial.id ? 'Edit client' : 'New client'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save client</button></>}>
    <div className="grid g2"><VField label="Client name" error={show('name')}><input type="text" value={f.name} onChange={s('name')} onBlur={blur('name')} autoFocus /></VField><Field label="Code"><input type="text" value={f.code || ''} onChange={s('code')} /></Field>
      <Field label="Industry"><input type="text" value={f.industry || ''} onChange={s('industry')} /></Field><Field label="Main contact"><input type="text" value={f.contact_name || ''} onChange={s('contact_name')} /></Field>
      <VField label="Contact email" error={show('contact_email')}><input type="email" value={f.contact_email || ''} onChange={s('contact_email')} onBlur={blur('contact_email')} placeholder="name@company.com" /></VField>
      <VField label="Contact phone" error={show('contact_phone')} hint="Digits, with an optional leading +"><input type="tel" value={f.contact_phone || ''} onChange={s('contact_phone')} onBlur={blur('contact_phone')} placeholder="+20 100 123 4567" /></VField></div>
    <div style={{ marginTop: 14 }}><Field label="Notes"><textarea value={f.notes || ''} onChange={s('notes')} /></Field></div></Modal>;
}

export function Clients() {
  const { isPM } = useApp(); const [q, setQ] = useState(''); const [arch, setArch] = useState(false); const [modal, setModal] = useState(false);
  const d = useLoad(() => get('/api/clients' + qs({ q, archived: arch ? '1' : '' })), [q, arch]);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Clients</h1><p>Each client has its own profile, projects and meeting records.</p></div>{isPM && <button className="btn primary right" onClick={() => setModal(true)}><Icon n="plus" s={16} /> New client</button>}</div>
      <div className="filters"><input type="search" placeholder="Search name, code, contact or industry…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" /><label className="check"><input type="checkbox" checked={arch} onChange={(e) => setArch(e.target.checked)} /> Show archived</label></div>
      <div className="card scroll-x"><table className="t"><thead><tr><th>Client</th><th>Industry</th><th>Main contact</th><th>Active projects</th></tr></thead><tbody>
        {(d.data || []).map((c) => <tr key={c.id} className="hover" onClick={() => go(`/clients/${c.id}`)}><td><b>{c.name}</b>{c.code && <span className="muted small"> · {c.code}</span>}</td><td>{c.industry || '—'}</td><td>{c.contact_name || '—'}{c.contact_email && <div className="small muted">{c.contact_email}</div>}</td><td className="mono">{c.project_count}</td></tr>)}
      </tbody></table>{d.data && !d.data.length && <Empty>No clients found.</Empty>}</div>
      {modal && <ClientForm onClose={() => setModal(false)} onSaved={(r) => go(`/clients/${r.id}`)} />}
    </div>
  );
}

export function ClientDetail({ id }) {
  const { isPM, statuses } = useApp(); const d = useLoad(() => get(`/api/clients/${id}`), [id]); const [edit, setEdit] = useState(false); const [np, setNp] = useState(false);
  const m = useLoad(() => get('/api/meetings' + qs({ client_id: id })), [id]);
  if (d.error) return <div className="page"><div className="alert err">{d.error.message}</div></div>; const c = d.data; if (!c) return <div className="page" />;
  return (
    <div className="page">
      <div className="crumbs"><a href="#/clients">Clients</a> / {c.name}</div>
      <div className="page-head"><div><h1>{c.name}</h1><p>{[c.code, c.industry].filter(Boolean).join(' · ') || 'Client profile'}{c.archived && ' · Archived'}</p></div>
        {isPM && <div className="row right"><button className="btn" onClick={() => setEdit(true)}>Edit profile</button><button className="btn" onClick={async () => { await act(() => patch(`/api/clients/${c.id}`, { archived: !c.archived }), c.archived ? 'Client restored' : 'Client archived'); d.reload(); }}>{c.archived ? 'Restore' : 'Archive'}</button><button className="btn primary" onClick={() => setNp(true)}>New project</button></div>}</div>
      <div className="grid g-side">
        <div className="card"><div className="card-h"><h2>Projects</h2></div><div className="scroll-x"><table className="t"><thead><tr><th>Project</th><th>Status</th><th>Health</th><th>Progress</th><th>Planned</th></tr></thead><tbody>
          {c.projects.map((p) => <tr key={p.id} className="hover" onClick={() => go(`/projects/${p.id}`)}><td><NameLink to={href.project(p.id)}><b>{p.name}</b></NameLink>{p.archived && <span className="muted small"> · archived</span>}</td><td><StatusChip id={p.status_id} statuses={statuses} /></td><td><HealthChip h={p.health} /></td><td style={{ minWidth: 140 }}><Progress planned={p.planned_progress} actual={p.actual_progress} health={p.health} /></td><td className="small nowrap">{fmt(p.planned_start)} → {fmt(p.planned_end)}</td></tr>)}
        </tbody></table>{!c.projects.length && <Empty>No projects yet.</Empty>}</div></div>
        <div className="col">
          <div className="card"><div className="card-h"><h2>Profile</h2></div><div className="card-b col small">
            <div><span className="muted">Contact</span><br />{c.contact_name || '—'}</div><div><span className="muted">Email</span><br />{c.contact_email ? <a href={`mailto:${c.contact_email}`}>{c.contact_email}</a> : '—'}</div><div><span className="muted">Phone</span><br />{c.contact_phone ? <a href={`tel:${c.contact_phone.replace(/[^\d+]/g, '')}`}>{c.contact_phone}</a> : '—'}</div>{c.notes && <div><span className="muted">Notes</span><br />{c.notes}</div>}</div></div>
          <div className="card"><div className="card-h"><h2>Meetings</h2><a className="right small" href={`#/meetings?client=${c.id}`}>All →</a></div><div className="card-b col gap-s small">
            {(m.data || []).slice(0, 5).map((x) => <a key={x.id} href={`#/meetings/${x.id}`}><b>{x.title}</b><div className="muted">{fmt(x.meeting_at)} · {x.status === 'final' ? `Final rev ${x.official_rev}` : x.status === 'revising' ? 'Revising' : 'Draft'}</div></a>)}{m.data && !m.data.length && <span className="muted">No meetings recorded.</span>}</div></div>
        </div>
      </div>
      {edit && <ClientForm initial={c} onClose={() => setEdit(false)} onSaved={d.reload} />}{np && <NewProject clientId={c.id} onClose={() => setNp(false)} />}
    </div>
  );
}
