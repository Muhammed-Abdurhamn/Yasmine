// People & access (ClickUp-style sharing) for one project, and the invitation flow used here and in User Management.
import { useState } from 'react';
import { useApp, Modal, Field, Empty, Icon, Avatar, act, toast, fmtDT, ROLE_LABEL } from '../ui.jsx';
import { post, patch } from '../api.js';

export const ACCESS = [['assigned', 'Assigned tasks only', 'Sees only the tasks assigned to them (and their subtasks), in My Tasks and in this project'],
  ['view', 'View', 'Sees the whole project, read-only'], ['comment', 'Comment', 'Sees the whole project and can comment on any task'],
  ['edit', 'Edit', 'Sees the whole project and can create and change any task'], ['full', 'Full', 'Manages the project like its PM: structure, people, client layer']];
const ROLE_MAX = { super_admin: 'full', project_manager: 'full', team_member: 'full', guest: 'edit', internal_viewer: 'view' };
const DEFAULT = { project_manager: 'full', team_member: 'edit', guest: 'comment', internal_viewer: 'view' };
const idx = (a) => ACCESS.findIndex(([k]) => k === a);
export const accessOptions = (role) => ACCESS.filter(([k]) => idx(k) <= idx(ROLE_MAX[role] || 'view'));
export const inviteUrl = (path) => `${window.location.origin}${path}`;

async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Link copied'); } catch { window.prompt('Copy this link', text); } }

/** Shows a freshly created invitation link with copy + share-by-email/WhatsApp shortcuts. */
export function InviteLink({ r, email, name, onClose }) {
  const url = inviteUrl(r.invite_path); const msg = `Hi ${name || ''}, you're invited to the Trendlix Project Portal. Open this link to choose your password and join (valid until ${fmtDT(r.invite_expires)}): ${url}`;
  return <Modal title="Invitation link ready" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
    <div className="col"><p className="soft" style={{ margin: 0 }}>Send this link to <b>{email}</b>. They choose their own password and are signed in straight away. The link works once and expires on {fmtDT(r.invite_expires)}.</p>
      <div className="row"><input type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Invitation link" /><button className="btn primary" onClick={() => copy(url)}><Icon n="copy" s={15} /> Copy</button></div>
      <div className="row wrap"><a className="btn sm" href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Your Trendlix Project Portal invitation')}&body=${encodeURIComponent(msg)}`}><Icon n="send" s={14} /> Open in e-mail</a>
        <a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"><Icon n="msg" s={14} /> Share on WhatsApp</a></div>
      <div className="small muted">Automatic invitation e-mails can be switched on later; for now you send the link yourself.</div></div>
  </Modal>;
}

/** Invite a new person by e-mail address. In a project, they are added with the chosen access. */
export function InviteModal({ projectId, onClose, onDone }) {
  const { isAdmin, departments, reloadLists } = useApp(); const roles = isAdmin ? ['team_member', 'guest', 'project_manager', 'internal_viewer', 'super_admin'] : ['team_member', 'guest'];
  const [f, setF] = useState({ email: '', name: '', role: 'team_member', department_id: '', access: 'edit' }); const [res, setRes] = useState(null);
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim());
  const opts = accessOptions(f.role);
  const send = async () => { const r = await act(() => post('/api/users', { email: f.email.trim(), name: f.name.trim(), role: f.role, department_id: f.department_id || null, invite: true, ...(projectId ? { project_id: projectId, access: f.access } : {}) }), 'Invitation created'); if (r) { reloadLists?.(); onDone?.(); setRes(r); } };
  if (res) return <InviteLink r={res} email={f.email} name={f.name} onClose={onClose} />;
  return <Modal title={projectId ? 'Invite someone to this project' : 'Invite a user'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={send} disabled={!valid}><Icon n="send" s={15} /> Create invitation link</button></>}>
    <div className="col"><div className="grid g2"><Field label="E-mail"><input type="email" value={f.email} onChange={s('email')} autoFocus placeholder="name@trendlix.com" /></Field><Field label="Name" hint="Optional — they can change it"><input type="text" value={f.name} onChange={s('name')} /></Field></div>
      <div className="grid g2"><Field label="Role"><select value={f.role} onChange={(e) => { const role = e.target.value; const o = accessOptions(role); setF({ ...f, role, access: o.some(([k]) => k === f.access) ? f.access : DEFAULT[role] || o[o.length - 1][0] }); }}>{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        <Field label="Department"><select value={f.department_id} onChange={s('department_id')}><option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field></div>
      {projectId && f.role !== 'super_admin' && f.role !== 'project_manager' && <Field label="Access to this project"><AccessSelect value={f.access} role={f.role} onChange={(access) => setF({ ...f, access })} /></Field>}
      <div className="small muted">You get a link to send by e-mail or WhatsApp. They set their own password.</div></div>
  </Modal>;
}

export function AccessSelect({ value, role, onChange, disabled }) {
  return <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label="Access level" title={ACCESS.find(([k]) => k === value)?.[2]}>{accessOptions(role).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}

/** Project tab: who can see this project and how much. */
export function ProjectPeople({ p, reload }) {
  const { users, user, isAdmin } = useApp(); const pr = p.project; const [inv, setInv] = useState(false); const [add, setAdd] = useState({ user_id: '', access: '' });
  const members = p.members; const ids = new Set(members.map((m) => m.id));
  const candidates = users.filter((u) => !ids.has(u.id) && u.role !== 'super_admin' && u.id !== pr.pm_id);
  const save = async (list, ok) => { if ((await act(() => patch(`/api/projects/${pr.id}`, { members: list.map((m) => ({ user_id: m.id, access: m.access })) }), ok)) !== undefined) reload(); };
  const pm = users.find((u) => u.id === pr.pm_id); const assignedOnlyExtra = users.filter((u) => u.role === 'team_member' && !ids.has(u.id) && p.tasks.some((t) => t.assignees?.includes(u.id)));
  const addRole = users.find((u) => u.id === Number(add.user_id))?.role;
  return <div className="grid g-side">
    <div className="card"><div className="card-h"><h2>People with access</h2><button className="btn primary sm right" onClick={() => setInv(true)}><Icon n="send" s={14} /> Invite by e-mail</button></div>
      <div className="scroll-x"><table className="t"><thead><tr><th>Person</th><th>Role</th><th style={{ width: 230 }}>Access to this project</th><th /></tr></thead><tbody>
        <tr><td><div className="row"><Avatar name={pm?.name} size={28} />{pm ? <b>{pm.name}</b> : <span className="muted">No PM</span>}</div></td><td className="small">Project manager</td><td className="small">Full (owner)</td><td /></tr>
        {members.map((m) => { const u = users.find((x) => x.id === m.id) || m;
          return <tr key={m.id}><td><div className="row"><Avatar name={u.name} size={28} /><div><b>{m.name}</b>{u.pending && <span className="chip plain" style={{ '--c': 'var(--amber)', marginLeft: 6 }}>Invited</span>}<div className="small muted">{u.email}</div></div></div></td>
            <td className="small">{ROLE_LABEL[m.role]}</td>
            <td>{m.role === 'project_manager' ? <span className="small">Full</span> : <AccessSelect value={m.access} role={m.role} onChange={(access) => save(members.map((x) => (x.id === m.id ? { ...x, access } : x)), 'Access updated')} />}</td>
            <td><button className="btn icon sm ghost danger" title="Remove from project" aria-label={`Remove ${m.name}`} onClick={() => confirm(`Remove ${m.name} from this project? Tasks assigned to them stay assigned; team members then see only those tasks.`) && save(members.filter((x) => x.id !== m.id), 'Removed')}><Icon n="x" s={15} /></button></td></tr>; })}
        {assignedOnlyExtra.map((u) => <tr key={'a' + u.id}><td><div className="row"><Avatar name={u.name} size={28} /><b>{u.name}</b></div></td><td className="small">{ROLE_LABEL[u.role]}</td><td className="small muted">Assigned tasks only <span title="Not added to the project, but has tasks assigned here">(not a member)</span></td>
          <td><button className="btn sm" onClick={() => save([...members, { id: u.id, access: 'edit' }], `${u.name} can now see the whole project`)}>Give whole-project access</button></td></tr>)}
      </tbody></table></div>
      <div className="card-b row wrap" style={{ borderTop: '1px solid var(--line-2)' }}>
        <select value={add.user_id} onChange={(e) => { const u = users.find((x) => x.id === Number(e.target.value)); setAdd({ user_id: e.target.value, access: u ? DEFAULT[u.role] || 'view' : '' }); }} style={{ width: 260 }} aria-label="Person to add"><option value="">Add an existing person…</option>
          {candidates.map((u) => <option key={u.id} value={u.id}>{u.name} · {ROLE_LABEL[u.role]}{u.pending ? ' (invited)' : ''}</option>)}</select>
        {add.user_id && addRole !== 'project_manager' && <AccessSelect value={add.access} role={addRole} onChange={(access) => setAdd({ ...add, access })} />}
        <button className="btn primary" disabled={!add.user_id} onClick={async () => { await save([...members, { id: Number(add.user_id), access: add.access }], 'Added to the project'); setAdd({ user_id: '', access: '' }); }}><Icon n="plus" s={15} /> Add</button></div></div>
    <div className="col gap-l"><div className="card card-b col small"><h3 style={{ margin: 0 }}>Access levels</h3>{ACCESS.map(([k, l, dsc]) => <div key={k}><b>{l}</b><div className="soft">{dsc}</div></div>)}
      <div className="muted">Super Admins and Project Managers see every project. Guests can go up to Edit; internal viewers are read-only. A team member who is not added but has a task assigned here gets “Assigned tasks only”.</div></div></div>
    {inv && <InviteModal projectId={pr.id} onClose={() => setInv(false)} onDone={reload} />}
  </div>;
}
