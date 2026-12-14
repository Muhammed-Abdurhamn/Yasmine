import { useState, useEffect, useRef, useMemo } from 'react';
import { useApp, useLoad, Modal, Field, Empty, Icon, act, go, fmt, fmtDT, toast } from '../ui.jsx';
import { get, post, put, patch, del, upload, qs } from '../api.js';
import RichEditor from '../Editor.jsx';

const STATUS = { draft: ['Draft', 'var(--amber)'], revising: ['Revising', 'var(--purple)'], final: ['Final', 'var(--green)'] };
const StateChip = ({ s }) => <span className="chip" style={{ '--c': STATUS[s]?.[1] }}>{STATUS[s]?.[0] || s}</span>;
const REV_STATE = { draft: ['Draft', 'var(--amber)'], final: ['Final', 'var(--green)'], superseded: ['Superseded', 'var(--grey)'] };
const KIND = { initial: 'Original', rewrite: 'Rewrite', revision: 'New revision' };
const localDT = (iso) => (iso ? String(iso).slice(0, 16) : '');

// ---------------- list ----------------
export function Meetings({ query = {} }) {
  const { isPM } = useApp(); const [f, setF] = useState({ q: '', client_id: query.client || '', project_id: '', status: '', from: '', to: '' }); const [group, setGroup] = useState(true); const [nm, setNm] = useState(false);
  const d = useLoad(() => get('/api/meetings' + qs(f)), [JSON.stringify(f)]); const clients = useLoad(() => get('/api/clients'), []); const projects = useLoad(() => get('/api/projects'), []);
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const groups = useMemo(() => { const m = new Map(); (d.data || []).forEach((x) => { if (!m.has(x.client_id)) m.set(x.client_id, { name: x.client_name, items: [] }); m.get(x.client_id).items.push(x); }); return [...m.values()].sort((a, b) => a.name.localeCompare(b.name)); }, [d.data]);
  const Row = ({ m }) => <tr className="hover" onClick={() => go(`/meetings/${m.id}`)}><td><b>{m.title}</b>{m.location && <div className="small muted">{m.location}</div>}</td>{!group && <td>{m.client_name}</td>}<td className="soft">{m.project_name || <span className="muted">Client-level</span>}</td>
    <td className="nowrap">{fmtDT(m.meeting_at)}</td><td><StateChip s={m.status} /></td><td className="small mono">{m.official_rev ? `Rev ${m.official_rev}` : '—'}{m.latest_rev > (m.official_rev || 0) && m.official_rev ? <span className="muted"> · draft rev {m.latest_rev}</span> : ''}</td><td className="small muted">{m.attachment_count ? <><Icon n="paperclip" s={13} /> {m.attachment_count}</> : ''}</td></tr>;
  const head = <thead><tr><th>Meeting</th>{!group && <th>Client</th>}<th>Project</th><th>Date &amp; time</th><th>Status</th><th>Official</th><th /></tr></thead>;
  return (
    <div className="page">
      <div className="page-head"><div><h1>Meeting Minutes</h1><p>Minutes organised by client and meeting — drafts, finalized records and full revision history.</p></div>
        {isPM && <button className="btn primary right" onClick={() => setNm(true)}><Icon n="plus" s={16} /> New meeting</button>}</div>
      <div className="filters">
        <input type="search" placeholder="Search titles, minutes, attendees, decisions…" value={f.q} onChange={s('q')} aria-label="Search meetings" />
        <select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, project_id: '' })} aria-label="Client"><option value="">All clients</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={f.project_id} onChange={s('project_id')} aria-label="Project"><option value="">All projects</option>{(projects.data || []).filter((p) => !f.client_id || p.client_id === Number(f.client_id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={f.status} onChange={s('status')} aria-label="Status"><option value="">Any status</option><option value="draft">Has an open draft</option><option value="final">Finalized</option></select>
        <label className="row small muted">From <input type="date" value={f.from} onChange={s('from')} style={{ width: 150 }} /></label><label className="row small muted">To <input type="date" value={f.to} onChange={s('to')} style={{ width: 150 }} /></label>
        <div className="seg right"><button className={group ? 'on' : ''} onClick={() => setGroup(true)}>By client</button><button className={!group ? 'on' : ''} onClick={() => setGroup(false)}>Chronological</button></div>
      </div>
      {group ? <div className="col gap-l">{groups.map((g) => <div key={g.name} className="card"><div className="card-h"><span className="ic"><Icon n="clients" s={16} /></span><h2>{g.name}</h2><span className="small muted">{g.items.length} meeting{g.items.length > 1 ? 's' : ''}</span></div>
        <div className="scroll-x"><table className="t">{head}<tbody>{g.items.map((m) => <Row key={m.id} m={m} />)}</tbody></table></div></div>)}{d.data && !d.data.length && <div className="card"><Empty>No meetings found.</Empty></div>}</div>
        : <div className="card scroll-x"><table className="t">{head}<tbody>{(d.data || []).map((m) => <Row key={m.id} m={m} />)}</tbody></table>{d.data && !d.data.length && <Empty>No meetings found.</Empty>}</div>}
      {nm && <NewMeeting onClose={() => setNm(false)} clientId={f.client_id} />}
    </div>
  );
}
function NewMeeting({ onClose, clientId }) {
  const clients = useLoad(() => get('/api/clients'), []); const projects = useLoad(() => get('/api/projects'), []);
  const now = new Date(); now.setMinutes(0, 0, 0); const pad = (n) => String(n).padStart(2, '0');
  const [f, setF] = useState({ client_id: clientId || '', project_id: '', title: '', meeting_at: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`, location: '' }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { const r = await act(() => post('/api/meetings', { ...f, project_id: f.project_id || null }), 'Meeting created'); if (r) { onClose(); go(`/meetings/${r.id}`); } };
  return <Modal title="New meeting" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!f.client_id || !f.title || !f.meeting_at}>Create &amp; start minutes</button></>}>
    <div className="grid g2"><Field label="Client"><select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, project_id: '' })}><option value="">Select…</option>{(clients.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Project" hint="Optional — leave empty for a client-level meeting"><select value={f.project_id} onChange={s('project_id')} disabled={!f.client_id}><option value="">—</option>{(projects.data || []).filter((p) => p.client_id === Number(f.client_id) && p.can_edit).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Meeting title"><input type="text" value={f.title} onChange={s('title')} autoFocus placeholder="e.g. Sprint review – week 6" /></Field></div>
      <Field label="Date & time"><input type="datetime-local" value={f.meeting_at} onChange={s('meeting_at')} /></Field><Field label="Location"><input type="text" value={f.location} onChange={s('location')} placeholder="Office, Zoom, Teams…" /></Field></div></Modal>;
}

// ---------------- single meeting ----------------
export function MeetingView({ id }) {
  const { config } = useApp();
  const d = useLoad(() => get(`/api/meetings/${id}`), [id]); const [revNo, setRevNo] = useState(null); const [reopen, setReopen] = useState(false);
  useEffect(() => setRevNo(null), [id]);
  if (d.error) return <div className="page"><div className="alert err">{d.error.message}</div></div>; const m = d.data; if (!m) return <div className="page" />;
  const editing = m.draft && m.can_edit && revNo == null;
  const shownRev = revNo != null ? revNo : (m.draft && m.can_edit ? m.draft.rev_no : m.official?.rev_no);
  return (
    <div className="page">
      <div className="crumbs"><a href="#/meetings">Meeting Minutes</a> / <a href={`#/clients/${m.client.id}`}>{m.client.name}</a>{m.project && <> / <a href={`#/projects/${m.project.id}`}>{m.project.name}</a></>}</div>
      <div className="page-head"><div><h1>{m.title}</h1><div className="row wrap" style={{ marginTop: 8 }}><StateChip s={m.status} />{m.official && <span className="small muted">Official: Rev {m.official.rev_no} · finalized {fmtDT(m.official.finalized_at)} by {m.official.finalized_by_name}</span>}</div></div>
        <div className="row right wrap">
          {shownRev != null && <><a className="btn" href={`/api/meetings/${m.id}/download?rev=${shownRev}&format=docx`}><Icon n="dl" s={15} /> Word</a>{config?.pdf && <a className="btn" href={`/api/meetings/${m.id}/download?rev=${shownRev}&format=pdf`}><Icon n="dl" s={15} /> PDF</a>}</>}
          {m.can_edit && m.official && m.project_id && (m.client_visible ? <button className="btn" title="The client can read these minutes in the project link" onClick={async () => { if ((await act(() => post(`/api/meetings/${m.id}/hide-from-client`), 'Hidden from the client')) !== undefined) d.reload(); }}><Icon n="eye" s={15} /> Shown to client · hide</button>
            : <button className="btn" title="Minutes are never shown to the client unless you share them and the update is approved" onClick={async () => { const r = await act(() => post(`/api/meetings/${m.id}/share-with-client`)); if (r) toast('Sent for approval — the client sees these minutes once the update is published'); }}><Icon n="share" s={15} /> Share with client…</button>)}
          {m.can_edit && !m.draft && m.official && <button className="btn primary" onClick={() => setReopen(true)}><Icon n="edit" s={15} /> Edit finalized minutes…</button>}
        </div></div>
      {revNo != null && <div className="alert" style={{ marginBottom: 14 }}>You are viewing <b>Rev {revNo}</b> (read-only). <a href="#" onClick={(e) => { e.preventDefault(); setRevNo(null); }}>Back to the {m.draft && m.can_edit ? 'open draft' : 'official version'}</a></div>}
      {m.status === 'revising' && revNo == null && m.can_edit && <div className="alert warn" style={{ marginBottom: 14 }}>A <b>{KIND[m.draft.kind].toLowerCase()}</b> (Rev {m.draft.rev_no}) is in progress. The official Rev {m.official.rev_no} stays unchanged until you finalize this draft.
        {m.draft.kind === 'rewrite' ? ' On finalize it replaces the official text; the old version is kept as “superseded” history.' : ' On finalize it becomes the current version; the previous finalized version also stays a finalized record.'}</div>}
      {editing ? <DraftEditor m={m} reload={d.reload} /> : <ReadView m={m} revNo={shownRev} />}
      <div className="grid g2" style={{ marginTop: 16 }}>
        <Attachments m={m} reload={d.reload} />
        <div className="card"><div className="card-h"><span className="ic"><Icon n="clock" s={16} /></span><h2>Revision history</h2><span className="small muted right">Finalized versions can never be deleted</span></div><div className="card-b rev-list" style={{ padding: 8 }}>
          {m.revisions.map((r) => <a key={r.id} href="#" className={shownRev === r.rev_no ? 'on' : ''} onClick={(e) => { e.preventDefault(); setRevNo(m.draft && m.can_edit && r.state === 'draft' ? null : r.rev_no); }}>
            <b className="mono" style={{ width: 52 }}>Rev {r.rev_no}</b><span className="chip" style={{ '--c': REV_STATE[r.state][1] }}>{REV_STATE[r.state][0]}</span><span className="small soft">{KIND[r.kind]}</span>
            <span className="small muted right nowrap">{r.finalized_at ? `finalized ${fmtDT(r.finalized_at)}` : `started ${fmtDT(r.created_at)}`}</span>
            {r.id === m.official_rev_id && <span className="chip plain" style={{ '--c': 'var(--accent)' }}>Official</span>}</a>)}</div></div>
      </div>
      {reopen && <ReopenDialog m={m} onClose={() => setReopen(false)} onDone={() => { setReopen(false); d.reload(); }} />}
    </div>
  );
}

function ReopenDialog({ m, onClose, onDone }) {
  const [mode, setMode] = useState('rewrite');
  const go2 = async () => { if (await act(() => post(`/api/meetings/${m.id}/reopen`, { mode }), mode === 'rewrite' ? 'Rewrite draft opened' : 'New revision opened')) onDone(); };
  const Opt = ({ k, title, children }) => <label className="panel card-b" style={{ display: 'flex', gap: 12, cursor: 'pointer', borderColor: mode === k ? 'var(--accent)' : undefined }}><input type="radio" name="mode" checked={mode === k} onChange={() => setMode(k)} style={{ marginTop: 3 }} /><div><b>{title}</b><div className="small soft" style={{ marginTop: 4 }}>{children}</div></div></label>;
  return <Modal title="How should the correction be handled?" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go2}>Continue</button></>}>
    <div className="col"><p className="soft" style={{ margin: 0 }}>Rev {m.official.rev_no} is the official record. Either way it stays untouched while you edit, and it is never deleted.</p>
      <Opt k="rewrite" title="Rewrite finalized MoM">Edit a copy of the minutes. When you finalize, the updated text becomes the <b>current official version</b> and Rev {m.official.rev_no} moves to revision history as <i>superseded</i>. Use this for corrections — typos, wrong names, missing points.</Opt>
      <Opt k="revision" title="Create new revision">Start a separate editable revision. Rev {m.official.rev_no} remains a <b>finalized record exactly as it is</b>; when you finalize, the new revision becomes the current version alongside it. Use this when the minutes are formally amended after review.</Opt></div></Modal>;
}

function ReadView({ m, revNo }) {
  const r = useLoad(() => (revNo != null ? get(`/api/meetings/${m.id}/revisions/${revNo}`) : Promise.resolve(null)), [m.id, revNo, m.official_rev_id]);
  const v = r.data; if (!v) return <div className="card"><Empty>{revNo == null ? 'No finalized minutes yet.' : 'Loading…'}</Empty></div>;
  const dd = v.data || {};
  return <div className="grid g-side">
    <div className="card"><div className="card-h"><h2>{v.title}</h2><span className="chip" style={{ '--c': REV_STATE[v.state][1] }}>Rev {v.rev_no} · {REV_STATE[v.state][0]}</span></div>
      <div className="doc" dangerouslySetInnerHTML={{ __html: v.content_html || '<p class="muted">No free-form minutes.</p>' }} /></div>{/* server-sanitised HTML */}
    <div className="col">
      <div className="card card-b col small"><Info l="Date & time" v={fmtDT(v.meeting_at)} /><Info l="Location" v={m.location || '—'} /><Info l="Prepared by" v={v.finalized_by_name || v.created_by_name || '—'} />
        {dd.attendees?.length > 0 && <div><div className="muted">Attendees</div>{dd.attendees.map((a, i) => <div key={i}>{a.name}{a.email && <span className="muted"> · {a.email}</span>}</div>)}</div>}</div>
      {dd.agenda && <Section t="Agenda" v={dd.agenda} />}{dd.decisions && <Section t="Decisions" v={dd.decisions} />}
      {dd.action_items?.length > 0 && <div className="card"><div className="card-h"><h2>Action items</h2></div><table className="t compact"><tbody>{dd.action_items.map((a, i) => <tr key={i}><td>{a.done ? <s className="muted">{a.text}</s> : a.text}</td><td className="small soft">{a.responsible || ''}</td><td className="small nowrap">{a.due ? fmt(a.due) : ''}</td></tr>)}</tbody></table></div>}
      {dd.notes && <Section t="Additional notes" v={dd.notes} />}
    </div></div>;
}
const Info = ({ l, v }) => <div><div className="muted">{l}</div><div>{v}</div></div>;
const Section = ({ t, v }) => <div className="card"><div className="card-h"><h2>{t}</h2></div><div className="card-b small" style={{ whiteSpace: 'pre-wrap' }}>{v}</div></div>;

function DraftEditor({ m, reload }) {
  const dr = m.draft; const projects = useLoad(() => get(`/api/projects?client_id=${m.client.id}`), [m.client.id]);
  const [f, setF] = useState(() => ({ title: dr.title, meeting_at: localDT(dr.meeting_at), location: m.location || '', project_id: m.project?.id || '', content_html: dr.content_html, data: { attendees: [], agenda: '', decisions: '', notes: '', action_items: [], ...dr.data } }));
  const [state, setState] = useState('saved'); const latest = useRef(f); const timer = useRef(null); const dirty = useRef(false);
  const save = async () => { clearTimeout(timer.current); setState('saving'); try { const v = latest.current; dirty.current = false; await put(`/api/meetings/${m.id}/draft`, { ...v, project_id: v.project_id ? Number(v.project_id) : null }); if (!dirty.current) setState('saved'); return true; } catch (e) { dirty.current = true; setState('error'); toast(e.message, true); return false; } };
  const change = (patchObj) => { const n = { ...latest.current, ...patchObj }; latest.current = n; dirty.current = true; setF(n); setState('dirty'); clearTimeout(timer.current); timer.current = setTimeout(save, 1200); };
  const setData = (k, v) => change({ data: { ...latest.current.data, [k]: v } });
  useEffect(() => { const h = (e) => { if (state === 'dirty' || state === 'saving') { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [state]);
  useEffect(() => () => { clearTimeout(timer.current); if (dirty.current) save(); }, []); // eslint-disable-line
  const finalize = async () => { if (!(await save())) return; if (!confirm('Finalize these minutes? The finalized version becomes a permanent record that cannot be edited or deleted — later changes go through a rewrite or a new revision.')) return; if (await act(() => post(`/api/meetings/${m.id}/finalize`), 'Minutes finalized')) reload(); };
  const discard = async () => { if (!confirm('Discard this draft? The official version is not affected.')) return; clearTimeout(timer.current); dirty.current = false; if (await act(() => post(`/api/meetings/${m.id}/discard-draft`), 'Draft discarded')) reload(); };
  const remove = async () => { if (!confirm('Delete this meeting and its draft? This cannot be undone.')) return; clearTimeout(timer.current); dirty.current = false; if (await act(() => del(`/api/meetings/${m.id}`), 'Meeting deleted')) go('/meetings'); };
  const d = f.data; const ai = d.action_items;
  return <div className="grid g-side">
    <div className="col">
      <div className="card card-b"><div className="grid" style={{ gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
        <Field label="Title"><input type="text" value={f.title} onChange={(e) => change({ title: e.target.value })} /></Field>
        <Field label="Date & time"><input type="datetime-local" value={f.meeting_at} onChange={(e) => change({ meeting_at: e.target.value })} /></Field>
        <Field label="Location"><input type="text" value={f.location} onChange={(e) => change({ location: e.target.value })} /></Field></div>
        <div className="row" style={{ marginTop: 12 }}><Field label="Project"><select value={f.project_id} onChange={(e) => change({ project_id: e.target.value })} style={{ width: 280 }}><option value="">Client-level meeting</option>{(projects.data || []).filter((p) => p.can_edit || String(p.id) === String(f.project_id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <div className="row right" style={{ alignSelf: 'flex-end' }}><span className={'save-state ' + (state === 'saved' ? 'saved' : state === 'dirty' ? 'dirty' : '')} aria-live="polite">{{ saved: 'All changes saved', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Save failed — retrying on next edit' }[state]}</span>
            <button className="btn" onClick={save} disabled={state === 'saved'}>Save draft</button>
            {m.official ? <button className="btn danger" onClick={discard}>Discard draft</button> : <button className="btn ghost danger" onClick={remove} title="Delete meeting"><Icon n="trash" s={15} /></button>}
            <button className="btn primary" onClick={finalize}><Icon n="check" s={15} /> Finalize</button></div></div></div>
      <RichEditor html={dr.content_html} docKey={dr.id} onChange={(h) => change({ content_html: h })} placeholder="Write the minutes freely — discussion points, context, anything. Use the toolbar for headings, lists and tables." />
    </div>
    <div className="col">
      <div className="card"><div className="card-h"><h2>Attendees</h2><button className="btn sm right" onClick={() => setData('attendees', [...d.attendees, { name: '', email: '' }])}><Icon n="plus" s={14} /> Add</button></div><div className="card-b col gap-s">
        {d.attendees.map((a, i) => <div key={i} className="row gap-s"><input type="text" placeholder="Name" value={a.name || ''} onChange={(e) => setData('attendees', d.attendees.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Attendee name" />
          <input type="email" placeholder="Email (optional)" value={a.email || ''} onChange={(e) => setData('attendees', d.attendees.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} aria-label="Attendee email" />
          <button className="btn icon ghost" onClick={() => setData('attendees', d.attendees.filter((_, j) => j !== i))} aria-label="Remove attendee"><Icon n="x" s={15} /></button></div>)}
        {!d.attendees.length && <span className="small muted">No attendees listed.</span>}</div></div>
      <div className="card card-b col"><Field label="Agenda"><textarea value={d.agenda} onChange={(e) => setData('agenda', e.target.value)} rows={4} /></Field><Field label="Decisions made"><textarea value={d.decisions} onChange={(e) => setData('decisions', e.target.value)} rows={4} /></Field></div>
      <div className="card"><div className="card-h"><h2>Action items</h2><button className="btn sm right" onClick={() => setData('action_items', [...ai, { text: '', responsible: '', due: '', done: false }])}><Icon n="plus" s={14} /> Add</button></div><div className="card-b col">
        {ai.map((a, i) => { const up = (k, v) => setData('action_items', ai.map((x, j) => (j === i ? { ...x, [k]: v } : x))); return <div key={i} className="panel" style={{ padding: 10 }}><div className="row gap-s"><input type="checkbox" checked={!!a.done} onChange={(e) => up('done', e.target.checked)} aria-label="Done" /><input type="text" placeholder="Action" value={a.text || ''} onChange={(e) => up('text', e.target.value)} aria-label="Action" /><button className="btn icon ghost" onClick={() => setData('action_items', ai.filter((_, j) => j !== i))} aria-label="Remove action"><Icon n="x" s={15} /></button></div>
          <div className="row gap-s" style={{ marginTop: 6, paddingLeft: 24 }}><input type="text" placeholder="Responsible" value={a.responsible || ''} onChange={(e) => up('responsible', e.target.value)} aria-label="Responsible person" /><input type="date" value={a.due || ''} onChange={(e) => up('due', e.target.value)} aria-label="Due date (optional)" title="Due date (optional)" style={{ width: 160 }} /></div></div>; })}
        {!ai.length && <span className="small muted">No action items yet.</span>}</div></div>
      <div className="card card-b"><Field label="Additional notes"><textarea value={d.notes} onChange={(e) => setData('notes', e.target.value)} rows={3} /></Field></div>
    </div></div>;
}

function Attachments({ m, reload }) {
  const [busy, setBusy] = useState(false);
  const up = async (files) => { setBusy(true); for (const file of files) await act(() => upload(`/api/files?owner_type=meeting&owner_id=${m.id}&name=${encodeURIComponent(file.name)}`, file)); setBusy(false); toast(`${files.length} file(s) attached`); reload(); };
  const rename = async (f) => { const n = prompt('Rename attachment', f.name); if (n && n !== f.name && (await act(() => patch(`/api/files/${f.id}`, { name: n }), 'Renamed'))) reload(); };
  return <div className="card"><div className="card-h"><span className="ic"><Icon n="paperclip" s={16} /></span><h2>Attachments</h2>{m.can_edit && <label className="btn sm right"><input type="file" multiple hidden onChange={(e) => e.target.files.length && up([...e.target.files])} /><Icon n="upload" s={14} /> {busy ? 'Uploading…' : 'Attach files'}</label>}</div><div className="card-b col gap-s">
    {m.files.map((f) => <div key={f.id} className="row"><Icon n="paperclip" s={14} /><a href={`/api/files/${f.id}/download`} className="ellipsis">{f.name}</a><span className="small muted nowrap">{f.size > 1e6 ? `${(f.size / 1e6).toFixed(1)} MB` : `${Math.ceil(f.size / 1024)} KB`}</span>
      {m.can_edit && <span className="row right gap-s"><button className="btn icon sm ghost" onClick={() => rename(f)} aria-label={`Rename ${f.name}`}><Icon n="edit" s={14} /></button><button className="btn icon sm ghost danger" aria-label={`Delete ${f.name}`} onClick={async () => { if (confirm(`Delete ${f.name}?`)) { await act(() => del(`/api/files/${f.id}`), 'Attachment deleted'); reload(); } }}><Icon n="trash" s={14} /></button></span>}</div>)}
    {!m.files.length && <span className="small muted">No attachments.</span>}</div></div>;
}
