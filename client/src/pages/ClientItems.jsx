// Client delivery layer: milestones, deliverables and client action items (what the client sees), and the client update approval workflow.
import { useState, useEffect } from 'react';
import { useApp, useLoad, Modal, Field, Empty, Icon, NameLink, ItemStatus, UpdateState, ITEM_STATUS, act, fmt, fmtDT, pct, toast } from '../ui.jsx';
import { get, post, patch, put, del } from '../api.js';
import { PortalView } from './Portal.jsx';

const KIND = { milestone: 'Milestone', deliverable: 'Deliverable', request: 'Client action' };
const STATUSES = { milestone: ['not_started', 'in_progress', 'awaiting_client', 'on_hold', 'completed'], deliverable: ['not_started', 'in_progress', 'awaiting_client', 'on_hold', 'completed'], request: ['open', 'received', 'closed'] };
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const variance = (it) => { const ref = it.agreed_date || it.committed_date; if (!it.actual_date || !ref) return null; const d = dayDiff(ref, it.actual_date); return d < 0 ? [`${-d}d early`, 'var(--green)'] : d === 0 ? ['On time', 'var(--green)'] : [`${d}d late`, 'var(--red)']; };
function PubState({ it }) {
  if (it.open_update === 'pending') return <span className="chip" style={{ '--c': 'var(--amber)' }}>Waiting for approval</span>;
  if (it.open_update === 'approved') return <span className="chip" style={{ '--c': 'var(--blue)' }}>Approved · scheduled</span>;
  if (it.open_update === 'draft') return <span className="chip" style={{ '--c': 'var(--grey)' }}>Draft update</span>;
  if (!it.published) return <span className="chip" style={{ '--c': 'var(--grey)' }}>Not published</span>;
  return it.unpublished_changes ? <span className="chip" style={{ '--c': 'var(--amber)' }}>Changes not published</span> : <span className="chip" style={{ '--c': 'var(--green)' }}>Published</span>;
}

export function MilestonesTab({ p, edit, reload, query = {} }) {
  const { isApprover } = useApp(); const pid = p.project.id; const d = useLoad(() => get(`/api/projects/${pid}/client-items`), [pid]); const [ed, setEd] = useState(null); const [hist, setHist] = useState(null);
  const items = d.data || []; const ms = items.filter((i) => i.kind === 'milestone'); const dl = items.filter((i) => i.kind === 'deliverable'); const rq = items.filter((i) => i.kind === 'request');
  useEffect(() => { if (query.item && d.data) { const it = items.find((i) => i.id === Number(query.item)); if (it) setTimeout(() => document.getElementById(`ci-${it.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60); } }, [query.item, !!d.data]); // eslint-disable-line
  const done = () => { d.reload(); reload?.(); };
  const send = async (it, now) => { const r = await act(() => post(`/api/projects/${pid}/client-updates`, { kind: 'item', item_id: it.id, submit: !now, publish_now: now }), now ? 'Published to the client' : 'Sent for approval'); if (r) done(); };
  const Row = ({ it, sub }) => { const v = variance(it);
    return <tr id={`ci-${it.id}`} className={'ci-row' + (sub ? ' ci-sub' : '') + (Number(query.item) === it.id ? ' focus' : '')}>
      <td style={{ minWidth: 260 }}><div className="row" style={{ gap: 6 }}>{it.kind === 'milestone' ? <span style={{ color: 'var(--amber)' }}>◆</span> : it.kind === 'deliverable' ? <Icon n="paperclip" s={14} /> : <Icon n="flag" s={14} />}<b>{it.name}</b></div>
        {it.client_department && <div className="small muted">{it.client_department}</div>}{it.flags.filter((f) => !/publish/i.test(f)).map((f) => <span key={f} className="flag">⚠ {f}</span>)}</td>
      <td><ItemStatus s={it.status} /></td>
      <td className="nowrap">{it.kind === 'request' ? '—' : <><b className="mono">{pct(it.progress)}</b>{it.internal_progress != null && <div className="small muted">internal {pct(it.internal_progress)}</div>}</>}</td>
      <td className="small nowrap">{fmt(it.committed_date)}</td><td className="small nowrap"><b>{fmt(it.agreed_date)}</b>{it.committed_date && it.agreed_date && it.committed_date !== it.agreed_date && <div><a href="#" className="small" onClick={(e) => { e.preventDefault(); setHist(it); }}>changed · history</a></div>}</td>
      <td className="small nowrap">{fmt(it.actual_date)}{v && <div style={{ color: v[1] }} className="small">{v[0]}</div>}</td>
      <td><PubState it={it} />{it.published && it.pub && <div className="pubbox">Client sees: {ITEM_STATUS[it.pub.status]?.[0]}{it.pub.progress != null ? ` · ${pct(it.pub.progress)}` : ''}{it.pub.agreed_date ? ` · ${fmt(it.pub.agreed_date)}` : ''}</div>}</td>
      <td className="nowrap">{edit && <><button className="btn icon sm ghost" title="Edit" onClick={() => setEd(it)}><Icon n="edit" s={15} /></button>
        {it.unpublished_changes && !it.open_update && <>{isApprover ? <button className="btn sm" onClick={() => send(it, true)} title="You can approve: publish straight away">Publish</button> : null}<button className="btn icon sm ghost" title="Send for approval" aria-label="Send for approval" onClick={() => send(it, false)}><Icon n="send" s={15} /></button></>}</>}
        <button className="btn icon sm ghost" title="History" onClick={() => setHist(it)}><Icon n="clock" s={15} /></button>
        {edit && <button className="btn icon sm ghost danger" title="Delete" onClick={async () => { if (confirm(`Delete “${it.name}”? It also disappears from the client view.`)) { await act(() => del(`/api/client-items/${it.id}`), 'Deleted'); done(); } }}><Icon n="trash" s={15} /></button>}</td></tr>; };
  const head = <thead><tr><th>Name</th><th>Status</th><th>Client %</th><th>Original commitment</th><th>Current agreed</th><th>Actual</th><th>Client view</th><th /></tr></thead>;
  return <div className="col gap-l">
    <div className="row wrap"><div className="small muted" style={{ maxWidth: 720 }}>Milestones and deliverables are what the client sees — never the tasks behind them. Every date can be edited at any time and each change is kept in its history. Changes reach the client only when an update is approved and published.</div>
      {edit && <div className="row right"><button className="btn primary" onClick={() => setEd({ kind: 'milestone' })}><Icon n="plus" s={15} /> Milestone</button><button className="btn" onClick={() => setEd({ kind: 'deliverable' })}><Icon n="plus" s={15} /> Deliverable</button><button className="btn" onClick={() => setEd({ kind: 'request' })}><Icon n="plus" s={15} /> Client action</button></div>}</div>
    <div className="card scroll-x"><div className="card-h"><h2>Milestones &amp; deliverables</h2><span className="small muted">{ms.length} milestones · {dl.length} deliverables</span></div>
      <table className="t">{head}<tbody>{ms.map((m) => [<Row key={m.id} it={m} />, ...dl.filter((x) => x.milestone_id === m.id).map((x) => <Row key={x.id} it={x} sub />)])}{dl.filter((x) => !ms.some((m) => m.id === x.milestone_id)).map((x) => <Row key={x.id} it={x} />)}</tbody></table>
      {d.data && !ms.length && !dl.length && <Empty>No milestones yet. {edit ? 'Add the key milestones and deliverables you committed to the client, then link the internal tasks behind each one.' : ''}</Empty>}</div>
    <div className="card scroll-x"><div className="card-h"><h2>Actions needed from the client</h2><span className="small muted">Information, content or approvals you are waiting for</span></div>
      <table className="t"><thead><tr><th>Request</th><th>Status</th><th /><th>Asked on</th><th>Needed by</th><th>Received</th><th>Client view</th><th /></tr></thead><tbody>{rq.map((x) => <Row key={x.id} it={x} />)}</tbody></table>
      {d.data && !rq.length && <Empty>No open requests to the client.</Empty>}</div>
    {ed && <ItemForm p={p} it={ed} items={items} onClose={() => setEd(null)} onSaved={done} />}
    {hist && <History it={hist} onClose={() => setHist(null)} />}
  </div>;
}
function ItemForm({ p, it, items, onClose, onSaved }) {
  const { departments } = useApp(); const isNew = !it.id; const kind = it.kind;
  const [f, setF] = useState({ name: it.name || '', description: it.description || '', milestone_id: it.milestone_id || '', phase_id: it.phase_id || '', department_id: it.department_id || '', status: it.status || STATUSES[kind][0], progress: it.progress ?? 0,
    committed_date: it.committed_date || '', agreed_date: it.agreed_date || '', actual_date: it.actual_date || '', reason: '', agreed_by: '', links: (it.links || []).map((l) => ({ task_id: l.task_id, counts: l.counts })) });
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value }); const dateChanged = !isNew && ['committed_date', 'agreed_date', 'actual_date'].some((k) => (f[k] || '') !== (it[k] || ''));
  const save = async () => { const body = { ...f, kind, progress: Number(f.progress), milestone_id: f.milestone_id || null, phase_id: f.phase_id || null, department_id: f.department_id || null, links: f.links, task_ids: isNew ? f.links.map((l) => l.task_id) : undefined };
    const r = await act(() => (isNew ? post(`/api/projects/${p.project.id}/client-items`, body) : patch(`/api/client-items/${it.id}`, body)), 'Saved'); if (r) { onSaved(); onClose(); } };
  const linked = new Set(f.links.map((l) => l.task_id)); const internal = (() => { const ts = f.links.filter((l) => l.counts).map((l) => p.tasks.find((t) => t.id === l.task_id)).filter(Boolean); return ts.length ? ts.reduce((s0, t) => s0 + t.actual_progress, 0) / ts.length : null; })();
  const L = kind === 'request' ? { c: 'Asked on', a: 'Needed by', x: 'Received on' } : { c: 'Original commitment', a: 'Current agreed date', x: 'Actual completion' };
  return <Modal wide title={`${isNew ? 'New' : 'Edit'} ${KIND[kind].toLowerCase()}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.name.trim()}>Save</button></>}>
    <div className="grid g3"><div style={{ gridColumn: 'span 2' }}><Field label="Name (as the client will see it)"><input type="text" value={f.name} onChange={s('name')} autoFocus placeholder={kind === 'request' ? 'e.g. Final logo files and brand guide' : 'e.g. Website design'} /></Field></div>
      <Field label="Status"><select value={f.status} onChange={s('status')}>{STATUSES[kind].map((x) => <option key={x} value={x}>{ITEM_STATUS[x][0]}</option>)}</select></Field>
      {kind === 'deliverable' && <Field label="Part of milestone"><select value={f.milestone_id} onChange={s('milestone_id')}><option value="">—</option>{items.filter((x) => x.kind === 'milestone').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      <Field label="Phase" hint="Optional"><select value={f.phase_id} onChange={s('phase_id')}><option value="">—</option>{p.phases.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Department (client sees the team, not the person)"><select value={f.department_id} onChange={s('department_id')}><option value="">—</option>{departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      {kind !== 'request' && <Field label="Client progress (%)" hint={internal != null ? `Internal reference: ${pct(internal)} from linked tasks` : 'Set by you — never calculated automatically'}><div className="row"><input type="number" min="0" max="100" value={Math.round(f.progress * 100)} onChange={(e) => setF({ ...f, progress: Math.max(0, Math.min(100, Number(e.target.value))) / 100 })} />{internal != null && <button type="button" className="btn sm" onClick={() => setF({ ...f, progress: Math.round(internal * 100) / 100 })}>Use {pct(internal)}</button>}</div></Field>}
      <Field label={L.c}><input type="date" value={f.committed_date} onChange={s('committed_date')} /></Field><Field label={L.a} hint={isNew ? 'Defaults to the original' : undefined}><input type="date" value={f.agreed_date} onChange={s('agreed_date')} /></Field><Field label={L.x}><input type="date" value={f.actual_date} onChange={s('actual_date')} /></Field>
      {dateChanged && <><div style={{ gridColumn: 'span 2' }}><Field label="Reason for the date change" hint="Kept in the history"><input type="text" value={f.reason} onChange={s('reason')} placeholder="e.g. Client asked for an extra review round" /></Field></div><Field label="Agreed by" hint="Optional"><input type="text" value={f.agreed_by} onChange={s('agreed_by')} placeholder="e.g. Ahmed (client), by email" /></Field></>}
    </div>
    <div style={{ marginTop: 12 }}><Field label="Description (client-facing)"><textarea value={f.description} onChange={s('description')} /></Field></div>
    {kind !== 'request' && <div style={{ marginTop: 14 }}><h3 style={{ marginBottom: 6 }}>Internal tasks behind it <span className="small muted" style={{ fontWeight: 400 }}>· never shown to the client</span></h3>
      <div className="col gap-s" style={{ maxHeight: 260, overflowY: 'auto' }}>{p.phases.map((ph) => { const ts = p.tasks.filter((t) => t.phase_id === ph.id && !t.parent_id); if (!ts.length) return null;
        return <div key={ph.id}><div className="small muted" style={{ fontWeight: 700, margin: '4px 0' }}>{ph.name}</div>{ts.map((t) => { const l = f.links.find((x) => x.task_id === t.id);
          return <div key={t.id} className="row small" style={{ padding: '2px 0' }}><label className="check"><input type="checkbox" checked={linked.has(t.id)} onChange={(e) => setF({ ...f, links: e.target.checked ? [...f.links, { task_id: t.id, counts: true }] : f.links.filter((x) => x.task_id !== t.id) })} />{t.name}</label>
            <span className="muted mono right">{pct(t.actual_progress)}</span>{l && <label className="check small muted"><input type="checkbox" checked={l.counts} onChange={(e) => setF({ ...f, links: f.links.map((x) => (x.task_id === t.id ? { ...x, counts: e.target.checked } : x)) })} /> counts toward %</label>}</div>; })}</div>; })}</div></div>}
  </Modal>;
}
function History({ it, onClose }) {
  const d = useLoad(() => get(`/api/client-items/${it.id}/history`), [it.id]); const F = { committed_date: 'Original commitment', agreed_date: 'Current agreed date', actual_date: 'Actual completion' };
  return <Modal wide title={`History · ${it.name}`} onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Close</button>}>
    <h3 style={{ marginTop: 0 }}>Date changes</h3><table className="t compact"><thead><tr><th>When</th><th>Date</th><th>From</th><th>To</th><th>Reason</th><th>Agreed by</th><th>By</th></tr></thead><tbody>
      {(d.data?.dates || []).map((h) => <tr key={h.id}><td className="small nowrap">{fmtDT(h.created_at)}</td><td className="small">{F[h.field]}</td><td className="small">{fmt(h.old_value)}</td><td className="small"><b>{fmt(h.new_value)}</b></td><td className="small">{h.reason || ''}</td><td className="small">{h.agreed_by || ''}</td><td className="small">{h.user_name}</td></tr>)}</tbody></table>
    {d.data && !d.data.dates.length && <Empty>No date changes yet.</Empty>}
    <h3>Client updates</h3><div className="mini-list">{(d.data?.updates || []).map((u) => <div key={u.id}><span style={{ flex: 1 }} className="small">{u.title}</span><UpdateState s={u.state} /><span className="small muted">{fmtDT(u.published_at || u.created_at)}</span></div>)}{d.data && !d.data.updates.length && <div className="small muted">None yet.</div>}</div>
  </Modal>;
}

// ---------------- Client updates: prepare → approve → publish ----------------
const FIELD_LABEL = { name: 'Name', status: 'Status', progress: 'Progress', committed_date: 'Original commitment', agreed_date: 'Agreed date', actual_date: 'Actual completion', description: 'Description', department: 'Department' };
const show = (k, v) => (v == null || v === '' ? '—' : k === 'status' ? ITEM_STATUS[v]?.[0] || v : k === 'progress' ? pct(v) : /date/.test(k) ? fmt(v) : String(v));
function Diff({ u }) {
  if (u.kind === 'item') { const b = u.before || {}; const a = u.payload.fields || {}; const keys = Object.keys(FIELD_LABEL).filter((k) => a[k] != null || b[k] != null);
    return <div className="diff"><span className="k" /><span className="small muted">Client sees now</span><span className="small muted">After publishing</span>{keys.map((k) => [<span key={k + 'k'} className="k">{FIELD_LABEL[k]}</span>, <span key={k + 'b'}>{u.before ? show(k, b[k]) : <i className="muted">not shown yet</i>}</span>, <span key={k + 'a'} className={String(a[k] ?? '') !== String(b[k] ?? '') ? 'new chg' : ''}>{show(k, a[k])}</span>])}</div>; }
  if (u.kind === 'progress') return <div className="diff"><span className="k">Overall progress</span><span>{u.before?.progress != null ? pct(u.before.progress) : '—'}</span><span className="new chg">{pct(u.payload.progress)}</span></div>;
  if (u.kind === 'note') return <div className="panel card-b small" style={{ whiteSpace: 'pre-wrap' }}>{u.payload.body}</div>;
  return <div className="small soft">{u.kind === 'file' ? `File “${u.payload.name}” becomes downloadable for the client.` : u.kind === 'minutes' ? `Minutes “${u.payload.title}” (the finalized version) are shown to the client.` : u.kind === 'approval' ? `The approval record “${u.payload.title}” is shown to the client.` : ''}</div>;
}
export function ClientUpdatesTab({ p, reload, query = {} }) {
  const { user } = useApp(); const pid = p.project.id; const d = useLoad(() => get(`/api/projects/${pid}/client-updates`), [pid]); const [prev, setPrev] = useState(null); const [prog, setProg] = useState(null); const [dec, setDec] = useState(null);
  const items = useLoad(() => get(`/api/projects/${pid}/client-items`), [pid]);
  const data = d.data; const can = data?.can_approve; const ups = data?.updates || [];
  const run = async (fn, ok) => { const r = await act(fn, ok); if (r !== undefined) { d.reload(); items.reload(); reload?.(); } return r; };
  useEffect(() => { if (data) setProg(data.progress.draft != null ? Math.round(data.progress.draft * 100) : Math.round((data.progress.internal || 0) * 100)); }, [!!data]); // eslint-disable-line
  useEffect(() => { if (query.update && data) setTimeout(() => document.getElementById(`cu-${query.update}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60); }, [query.update, !!data]); // eslint-disable-line
  const changed = (items.data || []).filter((i) => i.unpublished_changes && !i.open_update);
  const groups = [['pending', 'Waiting for approval'], ['approved', 'Approved — scheduled'], ['draft', 'Drafts'], ['rejected', 'Changes requested'], ['published', 'Published'], ['archived', 'Replaced by a newer version']];
  const Card = ({ u }) => <div id={`cu-${u.id}`} className={'panel card-b col gap-s' + (Number(query.update) === u.id ? ' focus' : '')} style={Number(query.update) === u.id ? { outline: '2px solid var(--accent)' } : undefined}>
    <div className="row wrap"><b>{u.title}</b><UpdateState s={u.state} /><span className="small muted right">{u.created_by_name} · {fmtDT(u.created_at)}</span></div>
    <Diff u={u} />{u.note && <div className="small"><span className="muted">Note:</span> {u.note}</div>}
    {u.decision_note && <div className="small" style={{ color: u.state === 'rejected' ? 'var(--red)' : undefined }}><span className="muted">{u.decided_by_name}:</span> {u.decision_note}</div>}
    {u.state === 'approved' && u.publish_at && <div className="small">Publishes {fmtDT(u.publish_at)}</div>}{u.state === 'published' && <div className="small muted">Published {fmtDT(u.published_at)}{u.published_by_name ? ` by ${u.published_by_name}` : ' automatically'}{u.decided_by_name ? ` · approved by ${u.decided_by_name}` : ''}</div>}
    <div className="row wrap">
      {(u.state === 'draft' || u.state === 'rejected') && <><button className="btn sm primary" onClick={() => run(() => post(`/api/client-updates/${u.id}/submit`), 'Sent for approval')}>Send for approval</button>{can && <button className="btn sm" onClick={() => run(() => post(`/api/client-updates/${u.id}/approve`, { publish: 'now' }), 'Published to the client')}>Approve &amp; publish now</button>}
        <button className="btn sm ghost" onClick={() => run(() => post(`/api/client-updates/${u.id}/refresh`), 'Refreshed with the current values')}>Refresh values</button><button className="btn sm ghost danger" onClick={() => confirm('Delete this draft?') && run(() => del(`/api/client-updates/${u.id}`), 'Draft deleted')}>Delete</button></>}
      {u.state === 'pending' && can && <><button className="btn sm primary" onClick={() => run(() => post(`/api/client-updates/${u.id}/approve`, { publish: 'now' }), 'Approved and published')}>Approve &amp; publish</button><button className="btn sm" onClick={() => setDec({ u, mode: 'schedule' })}>Approve &amp; schedule…</button><button className="btn sm danger" onClick={() => setDec({ u, mode: 'reject' })}>Request changes…</button></>}
      {u.state === 'pending' && !can && <span className="small muted">Waiting for an approver{u.created_by === user.id ? ' — you can withdraw it to make changes' : ''}.</span>}
      {u.state === 'approved' && can && <button className="btn sm primary" onClick={() => run(() => post(`/api/client-updates/${u.id}/publish`), 'Published')}>Publish now</button>}
      {(u.state === 'pending' || u.state === 'approved') && <button className="btn sm ghost" onClick={() => run(() => post(`/api/client-updates/${u.id}/withdraw`), 'Moved back to drafts')}>Withdraw</button>}
    </div></div>;
  if (!data) return <div className="muted small">Loading…</div>;
  return <div className="grid g-side">
    <div className="col gap-l">
      {changed.length > 0 && <div className="alert row wrap"><span><b>{changed.length}</b> milestone/deliverable change{changed.length > 1 ? 's are' : ' is'} not published: {changed.slice(0, 4).map((i) => i.name).join(', ')}{changed.length > 4 ? '…' : ''}</span>
        <button className="btn sm right" onClick={async () => { for (const i of changed) await post(`/api/projects/${pid}/client-updates`, { kind: 'item', item_id: i.id, submit: !can, publish_now: false }).catch((e) => toast(e.message, true)); toast(can ? 'Drafts prepared — review and publish them below' : 'Sent for approval'); d.reload(); items.reload(); }}>Prepare updates for all</button></div>}
      {groups.map(([k, l]) => { const list = ups.filter((u) => u.state === k); if (!list.length) return null; return <div key={k} className="card"><div className="card-h"><h2>{l}</h2><span className="subcount">{list.length}</span></div><div className="card-b col">{(k === 'archived' ? list.slice(0, 10) : list).map((u) => <Card key={u.id} u={u} />)}</div></div>; })}
      {!ups.length && <div className="card card-b"><Empty>No client updates yet. Change a milestone, deliverable or the client progress, then send it for approval. Sharing a file, written update, approval record or meeting minutes also creates an update here.</Empty></div>}
    </div>
    <div className="col gap-l">
      <div className="card card-b col"><h3 style={{ margin: 0 }}>Overall progress the client sees</h3>
        <div className="grid g3" style={{ gap: 8 }}><div><div className="small muted">Internal</div><div className="stat-n" style={{ fontSize: 22 }}>{pct(data.progress.internal)}</div></div><div><div className="small muted">Published</div><div className="stat-n" style={{ fontSize: 22 }}>{data.progress.published != null ? pct(data.progress.published) : '—'}</div></div>
          <div><div className="small muted">New value</div><div className="row"><input type="number" min="0" max="100" value={prog ?? ''} onChange={(e) => setProg(e.target.value)} style={{ width: 70 }} aria-label="New client progress %" />%</div></div></div>
        <div className="small muted">Internal progress never changes what the client sees. Set the value you want to show, then send it for approval.</div>
        <div className="row wrap"><button className="btn primary sm" disabled={prog === '' || prog == null} onClick={async () => { await put(`/api/projects/${pid}/client-progress`, { progress: Number(prog) / 100 }).catch(() => {}); await run(() => post(`/api/projects/${pid}/client-updates`, { kind: 'progress', progress: Number(prog) / 100, submit: true }), 'Progress sent for approval'); }}>Send for approval</button>
          {can && <button className="btn sm" disabled={prog === '' || prog == null} onClick={async () => { await put(`/api/projects/${pid}/client-progress`, { progress: Number(prog) / 100 }).catch(() => {}); await run(() => post(`/api/projects/${pid}/client-updates`, { kind: 'progress', progress: Number(prog) / 100, publish_now: true }), 'Progress published'); }}>Publish now</button>}</div></div>
      <div className="card card-b col"><h3 style={{ margin: 0 }}>How it works</h3><ol className="small soft" style={{ margin: 0, paddingLeft: 18 }}><li>Change a milestone, deliverable, date or progress — or share a file, update or minutes.</li><li>Send it for approval. Approvers get a notification.</li><li>An approver approves and publishes it now or at a set time{can ? ' — you are an approver, so you can publish your own changes' : ''}.</li><li>Until then the client keeps seeing the last published version.</li></ol>
        <button className="btn sm" onClick={async () => { const r = await act(() => get(`/api/projects/${pid}/client-preview`)); if (r) setPrev(r); }}><Icon n="eye" s={14} /> See what the client sees now</button></div>
    </div>
    {dec && <Modal title={dec.mode === 'reject' ? 'Request changes' : 'Approve and schedule'} onClose={() => setDec(null)} footer={<><button className="btn" onClick={() => setDec(null)}>Cancel</button><button className={'btn ' + (dec.mode === 'reject' ? 'danger' : 'primary')} onClick={async () => {
      const r = dec.mode === 'reject' ? await run(() => post(`/api/client-updates/${dec.u.id}/reject`, { note: dec.note }), 'Sent back with your note') : await run(() => post(`/api/client-updates/${dec.u.id}/approve`, { publish: 'schedule', publish_at: new Date(dec.at).toISOString(), note: dec.note }), 'Approved and scheduled');
      if (r !== undefined) setDec(null); }} disabled={dec.mode === 'schedule' && !dec.at}>{dec.mode === 'reject' ? 'Send back' : 'Approve & schedule'}</button></>}>
      <div className="col">{dec.mode === 'schedule' && <Field label="Publish at (your local time)"><input type="datetime-local" value={dec.at || ''} onChange={(e) => setDec({ ...dec, at: e.target.value })} /></Field>}
        <Field label={dec.mode === 'reject' ? 'What should change?' : 'Note (optional)'}><textarea value={dec.note || ''} onChange={(e) => setDec({ ...dec, note: e.target.value })} /></Field></div></Modal>}
    {prev && <div className="drawer-scrim" onMouseDown={(e) => e.target === e.currentTarget && setPrev(null)}><div className="drawer" style={{ width: 'min(1180px, 100%)' }}><div className="modal-h"><h2>What the client sees now</h2><button className="btn icon ghost right" onClick={() => setPrev(null)} aria-label="Close"><Icon n="x" /></button></div><div className="modal-b" style={{ padding: 0 }}><PortalView v={prev} preview /></div></div></div>}
  </div>;
}
