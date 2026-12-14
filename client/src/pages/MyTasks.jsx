// My Tasks: every task assigned to a person, across all their projects. Super Admins and PMs can switch to any team member.
import { useState, useMemo } from 'react';
import { useApp, useLoad, Empty, Icon, TypeChip, HealthChip, Avatars, fmt, pct, go, todayISO, isRestrictedRole } from '../ui.jsx';
import { get, qs } from '../api.js';
import { TaskForm } from './ProjectDetail.jsx';

const FILTERS = [['open', 'Open'], ['overdue', 'Overdue'], ['week', 'Due this week'], ['done', 'Completed'], ['all', 'All']];
const addDaysISO = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const isDone = (t) => t.category === 'done' || t.category === 'cancelled' || t.actual_progress >= 1;

export default function MyTasks({ query = {} }) {
  const { user, users, statuses, taskTypes } = useApp(); const canPick = !isRestrictedRole(user.role);
  const [uid, setUid] = useState(query.user ? Number(query.user) : user.id); const [flt, setFlt] = useState('open'); const [q, setQ] = useState(''); const [proj, setProj] = useState(''); const [group, setGroup] = useState('due');
  const d = useLoad(() => get('/api/my-tasks' + qs(uid !== user.id ? { user_id: uid } : {})), [uid]);
  const [open, setOpen] = useState(null);
  const today = todayISO(); const weekEnd = addDaysISO(today, 7);
  const all = d.data?.tasks || [];
  const projects = useMemo(() => [...new Map(all.map((t) => [t.project_id, t.project])).entries()], [d.data]);
  const rows = all.filter((t) => (flt === 'all' ? true : flt === 'done' ? isDone(t) : !isDone(t)) && (flt !== 'overdue' || t.overdue) && (flt !== 'week' || (t.planned_end && t.planned_end <= weekEnd))
    && (!proj || t.project_id === Number(proj)) && (!q || `${t.name} ${t.project} ${t.phase || ''}`.toLowerCase().includes(q.toLowerCase())));
  const bucket = (t) => (isDone(t) ? 'Completed' : !t.planned_end ? 'No due date' : t.overdue || t.planned_end < today ? 'Overdue' : t.planned_end === today ? 'Today' : t.planned_end <= weekEnd ? 'This week' : 'Later');
  const ORDER = ['Overdue', 'Today', 'This week', 'Later', 'No due date', 'Completed'];
  const groups = group === 'due' ? ORDER.map((k) => [k, rows.filter((t) => bucket(t) === k)]).filter(([, l]) => l.length)
    : projects.map(([id, name]) => [name, rows.filter((t) => t.project_id === id)]).filter(([, l]) => l.length);
  const counts = { open: all.filter((t) => !isDone(t)).length, overdue: all.filter((t) => !isDone(t) && t.overdue).length };
  const me = uid === user.id; const person = d.data?.person;
  const openTask = async (t) => { try { const p = await get(`/api/projects/${t.project_id}`); setOpen({ p, task: p.tasks.find((x) => x.id === t.id) }); } catch { go(`/projects/${t.project_id}/structure?task=${t.id}`); } };
  return <div className="page">
    <div className="page-head"><div><h1>{me ? 'My Tasks' : `${person?.name || '…'} — assigned tasks`}</h1><p>{me ? 'Everything assigned to you, across all your projects.' : 'Tasks assigned to this person in the projects you can see.'}</p></div>
      {canPick && <select className="right" style={{ width: 240 }} value={uid} onChange={(e) => setUid(Number(e.target.value))} aria-label="Whose tasks"><option value={user.id}>My tasks</option>
        {users.filter((u) => u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.name}{u.pending ? ' (invited)' : ''}</option>)}</select>}</div>
    <div className="grid g4" style={{ marginBottom: 16 }}>
      {[['Open', counts.open, 'var(--accent-2)', 'open'], ['Overdue', counts.overdue, 'var(--red)', 'overdue'], ['Due this week', all.filter((t) => !isDone(t) && t.planned_end && t.planned_end >= today && t.planned_end <= weekEnd).length, 'var(--amber)', 'week'], ['Completed', all.filter(isDone).length, 'var(--green)', 'done']].map(([l, n, c, k]) =>
        <button key={l} className={'card stat link' + (flt === k ? ' on' : '')} style={{ '--c': c, textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer', outline: flt === k ? '2px solid var(--accent)' : undefined }} onClick={() => setFlt(k)}><div style={{ flex: 1 }}><div className="l">{l}</div><div className="n">{d.data ? n : '–'}</div></div></button>)}
    </div>
    <div className="filters"><input type="search" placeholder="Filter tasks…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tasks" style={{ width: 240 }} />
      <select value={proj} onChange={(e) => setProj(e.target.value)} aria-label="Project" style={{ width: 260 }}><option value="">All projects</option>{projects.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
      <span className="seg-s" role="tablist">{FILTERS.map(([k, l]) => <button key={k} className={flt === k ? 'on' : ''} onClick={() => setFlt(k)}>{l}</button>)}</span>
      <span className="seg-s right" role="tablist"><button className={group === 'due' ? 'on' : ''} onClick={() => setGroup('due')}>By due date</button><button className={group === 'project' ? 'on' : ''} onClick={() => setGroup('project')}>By project</button></span></div>
    {d.error && <div className="alert err">{d.error.message}</div>}
    <div className="col gap-l">{groups.map(([g, list]) => <div key={g} className="card"><div className="card-h"><h2 style={{ color: g === 'Overdue' ? 'var(--red)' : undefined }}>{g}</h2><span className="subcount">{list.length}</span></div>
      <div className="scroll-x"><table className="t"><thead><tr><th>Task</th><th>{group === 'due' ? 'Project' : 'Phase'}</th><th>Status</th><th>Due</th><th>Progress</th><th>People</th><th /></tr></thead><tbody>
        {list.map((t) => { const st = statuses.find((s) => s.id === t.status_id);
          return <tr key={t.id} className="hover" onClick={() => openTask(t)}>
            <td style={{ minWidth: 280 }}><div className="row" style={{ gap: 6 }}><TypeChip id={t.type?.id} types={taskTypes} />{t.recurring && <Icon n="repeat" s={13} />}<b className="clamp3">{t.name}</b></div>{t.parent && <div className="small muted">↳ in {t.parent}</div>}</td>
            <td className="small">{group === 'due' ? <><a href={`#/projects/${t.project_id}/structure`} onClick={(e) => e.stopPropagation()}>{t.project}</a><div className="muted">{t.phase}</div></> : t.phase}</td>
            <td>{st ? <span className="chip" style={{ '--c': st.color }}>{st.name}</span> : '—'}</td>
            <td className="small nowrap" style={{ color: !isDone(t) && t.overdue ? 'var(--red)' : undefined, fontWeight: t.overdue ? 600 : undefined }}>{fmt(t.planned_end)}</td>
            <td style={{ minWidth: 110 }}><div className="meter"><i style={{ width: pct(t.actual_progress) }} /></div><span className="small mono">{pct(t.actual_progress)}</span></td>
            <td><Avatars ids={t.assignees.map((a) => a.id)} users={users} /></td>
            <td className="small muted nowrap">{t.checklist && <span title="Checklist"><Icon n="checkSquare" s={13} /> {t.checklist.done}/{t.checklist.total} </span>}{t.comment_count > 0 && <span title="Comments"><Icon n="msg" s={13} /> {t.comment_count}</span>}</td></tr>; })}
      </tbody></table></div></div>)}
      {d.data && !groups.length && <div className="card card-b"><Empty>{all.length ? 'No tasks match these filters.' : me ? 'Nothing is assigned to you yet.' : 'Nothing is assigned to this person yet.'}</Empty></div>}
    </div>
    {open && <TaskForm p={open.p} task={open.task} readOnly={!open.p.can_work} onClose={() => setOpen(null)} onSaved={() => { d.reload(); get(`/api/projects/${open.p.project.id}`).then((p) => setOpen((o) => o && { p, task: p.tasks.find((x) => x.id === o.task.id) || o.task })).catch(() => {}); }} />}
  </div>;
}
