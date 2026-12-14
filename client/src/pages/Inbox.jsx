import { useState } from 'react';
import { useApp, useLoad, Icon, Empty, act, fmtDT, fmt, href, NameLink, UpdateState } from '../ui.jsx';
import { get, post, del } from '../api.js';

export const NOTIF_ICON = { mention: 'msg', comment: 'msg', assigned: 'team', approval_request: 'approve', approved: 'check', rejected: 'alert', published: 'share', due_soon: 'clock', overdue: 'alert', reminder: 'bell', recurring: 'repeat', client_date: 'flag' };
const FILTERS = [['all', 'All'], ['unread', 'Unread'], ['mention', 'Mentions'], ['assigned', 'Assigned to me'], ['approval_request', 'Approvals']];

// Inbox: every in-app notification for the signed-in user, plus approvals and deadlines that need attention.
export function Inbox() {
  const { refreshCounts, isApprover } = useApp(); const [f, setF] = useState('all');
  const d = useLoad(() => get(`/api/notifications?limit=150${f === 'unread' ? '&unread=1' : f !== 'all' ? `&kind=${f}` : ''}`), [f]);
  const pend = useLoad(() => (isApprover ? get('/api/client-updates/pending') : Promise.resolve([])), []);
  const dl = useLoad(() => get('/api/dashboard?days=7').catch(() => null), []);
  const overdue = (dl.data?.attention || []).filter((a) => a.overdue).slice(0, 8); const soon = (dl.data?.deadlines || []).slice(0, 8);
  const read = async (x) => { if (!x.read_at) { await post(`/api/notifications/${x.id}/read`).catch(() => {}); refreshCounts(); } if (x.href) location.hash = x.href.replace(/^#/, ''); };
  const toggle = async (x, e) => { e.preventDefault(); e.stopPropagation(); await post(`/api/notifications/${x.id}/${x.read_at ? 'unread' : 'read'}`); d.reload(); refreshCounts(); };
  return <div className="page">
    <div className="page-head"><div><h1>Inbox</h1><p>Mentions, assignments, comments, approvals and reminders — in the app only.</p></div>
      <div className="row right"><button className="btn" onClick={async () => { await act(() => post('/api/notifications/read-all'), 'All marked as read'); d.reload(); refreshCounts(); }}><Icon n="check" s={15} /> Mark all read</button></div></div>
    <div className="grid g-side">
      <div className="card"><div className="card-h"><div className="seg-s">{FILTERS.map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}</button>)}</div></div>
        <div>{(d.data || []).map((x) => <a key={x.id} href={x.href || '#/inbox'} className={'notif' + (x.read_at ? '' : ' unread')} onClick={(e) => { e.preventDefault(); read(x); }}>
          <span style={{ color: 'var(--accent-2)', marginTop: 2 }}><Icon n={NOTIF_ICON[x.kind] || 'bell'} s={17} /></span>
          <span style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: x.read_at ? 500 : 700 }}>{x.title}</div>{x.body && <div className="small soft" style={{ whiteSpace: 'pre-wrap' }}>{x.body.slice(0, 240)}</div>}
            <div className="small muted">{x.actor_name ? `${x.actor_name} · ` : ''}{x.project_name ? `${x.project_name} · ` : ''}{fmtDT(x.created_at)}</div></span>
          <span className="row" style={{ gap: 2, alignItems: 'flex-start' }}>{!x.read_at && <span className="dotu" />}<button className="btn icon sm ghost" title={x.read_at ? 'Mark unread' : 'Mark read'} onClick={(e) => toggle(x, e)}><Icon n={x.read_at ? 'eye' : 'check'} s={14} /></button>
            <button className="btn icon sm ghost" title="Remove" onClick={async (e) => { e.preventDefault(); e.stopPropagation(); await del(`/api/notifications/${x.id}`); d.reload(); refreshCounts(); }}><Icon n="x" s={14} /></button></span></a>)}
          {d.data && !d.data.length && <Empty>Nothing here. Mentions, assignments and approvals will show up here.</Empty>}</div></div>
      <div className="col gap-l">
        {isApprover && <div className="card"><div className="card-h"><span className="ic"><Icon n="approve" s={16} /></span><h2>Client updates to approve</h2><span className="chip plain right" style={{ '--c': 'var(--amber)' }}>{pend.data?.length ?? 0}</span></div>
          <div className="card-b mini-list" style={{ paddingTop: 0 }}>{(pend.data || []).map((u) => <div key={u.id}><span style={{ flex: 1, minWidth: 0 }}><NameLink to={`#/projects/${u.project_id}/client-updates?update=${u.id}`}><b className="small">{u.title}</b></NameLink><div className="small muted">{u.project} · {u.created_by_name} · {fmtDT(u.submitted_at)}</div></span><UpdateState s="pending" /></div>)}
            {pend.data && !pend.data.length && <div className="small muted">Nothing waiting for approval.</div>}</div></div>}
        <div className="card"><div className="card-h"><span className="ic"><Icon n="clock" s={16} /></span><h2>Deadlines</h2></div><div className="card-b mini-list" style={{ paddingTop: 0 }}>
          {[...overdue.map((x) => ({ ...x, late: true })), ...soon].map((x) => <div key={x.task_id + (x.late ? 'o' : '')}><span className="dot" style={{ '--c': x.late ? 'var(--red)' : 'var(--amber)' }} /><span style={{ flex: 1, minWidth: 0 }}><NameLink to={href.task(x.project_id, x.task_id)}><span className="small" style={{ fontWeight: 600 }}>{x.task}</span></NameLink><div className="small muted ellipsis">{x.project}</div></span><span className="small nowrap" style={{ color: x.late ? 'var(--red)' : 'var(--text-2)' }}>{x.late ? 'Overdue' : fmt(x.planned_end)}</span></div>)}
          {dl.data && !overdue.length && !soon.length && <div className="small muted">No deadlines in the next 7 days.</div>}</div></div>
      </div></div></div>;
}
