import { useState, useEffect, useRef } from 'react';
import { useApp, useLoad, Icon, Empty, Modal, Field, Avatar, MentionInput, MentionText, act, fmtDT, go, usePoll } from '../ui.jsx';
import { get, post } from '../api.js';

// Messages between team members: direct messages, group threads and project threads. Not live chat — an open thread refreshes every 5 seconds.
export default function Messages({ id, query = {} }) {
  const { user, users, refreshCounts } = useApp(); const list = useLoad(() => get('/api/conversations'), []); const [nw, setNw] = useState(query.new ? { kind: query.project ? 'project' : 'direct', project_id: query.project } : null);
  usePoll(() => list.reload(), 20e3, []);
  const convs = list.data || []; const cur = id ? convs.find((c) => c.id === Number(id)) : null;
  const name = (c) => (c.kind === 'direct' ? c.members.find((m) => m.id !== user.id)?.name || 'Direct message' : c.title);
  return <div className="page">
    <div className="page-head"><div><h1>Messages</h1><p>Direct messages, group and project threads for the team. Clients never see these.</p></div>
      <div className="row right"><button className="btn primary" onClick={() => setNw({ kind: 'direct' })}><Icon n="plus" s={15} /> New message</button></div></div>
    <div className="msg-layout">
      <div className="msg-list">{convs.map((c) => <a key={c.id} href={`#/messages/${c.id}`} className={cur?.id === c.id ? 'on' : ''}>
        <Avatar name={c.kind === 'direct' ? name(c) : c.kind === 'project' ? 'P' : '#'} size={34} />
        <span style={{ flex: 1, minWidth: 0 }}><div className="row" style={{ gap: 6 }}><b className="ellipsis small" style={{ flex: 1 }}>{name(c)}</b>{c.unread > 0 && <span className="badge-n">{c.unread}</span>}</div>
          <div className="small muted ellipsis">{c.kind === 'project' ? `Project · ${c.project_name}` : c.kind === 'group' ? `${c.members.length} people` : ''}</div>
          <div className="small soft ellipsis">{c.last_body ? `${c.last_author ? c.last_author.split(' ')[0] + ': ' : ''}${c.last_body.replace(/@\[([^\]]+)\]\(user:\d+\)/g, '@$1')}` : 'No messages yet'}</div></span></a>)}
        {list.data && !convs.length && <Empty>No conversations yet. Start one with “New message”.</Empty>}</div>
      {cur ? <Thread key={cur.id} c={cur} title={name(cur)} onChange={() => { list.reload(); refreshCounts(); }} /> : <div className="msg-thread" style={{ display: 'grid', placeItems: 'center' }}><div className="muted">Choose a conversation{convs.length ? '' : ' or start a new one'}.</div></div>}
    </div>
    {nw && <NewConversation init={nw} onClose={() => setNw(null)} onDone={(cid) => { setNw(null); list.reload(); go(`/messages/${cid}`); }} />}
  </div>;
}
function Thread({ c, title, onChange }) {
  const { user, users } = useApp(); const [msgs, setMsgs] = useState([]); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const box = useRef(null); const last = useRef(0);
  const load = async (reset) => { const r = await get(`/api/conversations/${c.id}/messages?after=${reset ? 0 : last.current}`).catch(() => null); if (!r) return; if (r.messages.length || reset) { setMsgs((m) => (reset ? r.messages : [...m, ...r.messages])); last.current = (r.messages.at(-1)?.id) || last.current; onChange(); } };
  useEffect(() => { last.current = 0; load(true); }, [c.id]); // eslint-disable-line
  usePoll(() => load(false), 5e3, [c.id]);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [msgs.length]);
  const send = async () => { if (!text.trim() || busy) return; setBusy(true); const r = await act(() => post(`/api/conversations/${c.id}/messages`, { body: text.trim() })); setBusy(false); if (r) { setText(''); load(false); } };
  const memberUsers = users.filter((u) => c.members.some((m) => m.id === u.id) && u.id !== user.id);
  return <div className="msg-thread">
    <div className="row" style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)' }}><b>{title}</b><span className="small muted">{c.members.map((m) => m.name).join(', ')}</span>
      {c.project_id && <a className="small right" href={`#/projects/${c.project_id}`}>Open project →</a>}</div>
    <div className="msg-scroll" ref={box}>{msgs.map((m, i) => { const me = m.user_id === user.id; const showName = !me && msgs[i - 1]?.user_id !== m.user_id;
      return <div key={m.id} className={'msg-bub' + (me ? ' me' : '')}>{showName && <div className="small" style={{ fontWeight: 700, marginBottom: 2 }}>{m.user_name}</div>}<MentionText text={m.body} /><div className="small muted" style={{ marginTop: 3, textAlign: me ? 'right' : 'left' }}>{fmtDT(m.created_at)}{m.edited_at ? ' · edited' : ''}</div></div>; })}
      {!msgs.length && <div className="muted small" style={{ margin: 'auto' }}>No messages yet — say hello.</div>}</div>
    <div className="msg-compose"><MentionInput value={text} onChange={setText} users={memberUsers} placeholder="Write a message…" onSend={send} rows={2} autoFocus /><button className="btn primary" onClick={send} disabled={!text.trim() || busy} aria-label="Send"><Icon n="send" s={16} /></button></div>
  </div>;
}
function NewConversation({ init, onClose, onDone }) {
  const { user, users } = useApp(); const projects = useLoad(() => get('/api/projects'), []); const [f, setF] = useState({ kind: init.kind || 'direct', project_id: init.project_id || '', title: '', user_ids: [] });
  const others = users.filter((u) => u.id !== user.id); const tog = (id) => setF({ ...f, user_ids: f.kind === 'direct' ? [id] : f.user_ids.includes(id) ? f.user_ids.filter((x) => x !== id) : [...f.user_ids, id] });
  const ok = f.kind === 'direct' ? f.user_ids.length === 1 : f.kind === 'project' ? !!f.project_id : f.user_ids.length > 0 && f.title.trim();
  const save = async () => { const r = await act(() => post('/api/conversations', f)); if (r) onDone(r.id); };
  return <Modal title="New conversation" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!ok}>Start</button></>}>
    <div className="col"><div className="seg-s" style={{ alignSelf: 'flex-start' }}>{[['direct', 'Direct message'], ['group', 'Group'], ['project', 'Project thread']].map(([k, l]) => <button key={k} className={f.kind === k ? 'on' : ''} onClick={() => setF({ ...f, kind: k, user_ids: [] })}>{l}</button>)}</div>
      {f.kind === 'project' && <Field label="Project"><select value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}><option value="">Choose…</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
      {f.kind !== 'direct' && <Field label="Thread title" hint={f.kind === 'project' ? 'Optional — defaults to the project name' : undefined}><input type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>}
      <div><div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{f.kind === 'direct' ? 'Send to' : 'People'}</div><div className="col gap-s" style={{ maxHeight: 260, overflowY: 'auto' }}>{others.map((u) => <label key={u.id} className="check"><input type={f.kind === 'direct' ? 'radio' : 'checkbox'} name="who" checked={f.user_ids.includes(u.id)} onChange={() => tog(u.id)} /><Avatar name={u.name} size={22} />{u.name}</label>)}</div></div>
      {f.kind === 'project' && <div className="small muted">Only people with access to the project can join its thread.</div>}</div></Modal>;
}
