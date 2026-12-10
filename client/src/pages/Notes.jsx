import { useState, useEffect, useRef } from 'react';
import { useLoad, Modal, Field, Empty, Icon, PriorityTag, PRIORITY, act, fmt, fmtDT, toast } from '../ui.jsx';
import { get, post, patch, del, upload, qs } from '../api.js';
import RichEditor from '../Editor.jsx';

// Private workspace. Everything here is visible only to the signed-in user (enforced by the server, no admin override).
const COLORS = ['violet', 'rose', 'amber', 'mint', 'sky', 'peach', 'lime', 'slate'];
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const load = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };

export default function Notes({ query = {} }) {
  const [tab, setTab] = useState(query.tab === 'todos' ? 'todos' : 'notes'); const [view, setView] = useState(() => load('tx-notes-view', 'list'));
  const [f, setF] = useState({ scope: '', project_id: '', priority: '', q: '', sort: 'updated', category: '' });
  const [open, setOpen] = useState(query.open ? Number(query.open) : null);
  const projects = useLoad(() => get('/api/projects'), []);
  const notes = useLoad(() => get('/api/notes' + qs(f)), [JSON.stringify(f)]);
  useEffect(() => { if (query.open) setOpen(Number(query.open)); if (query.tab) setTab(query.tab === 'todos' ? 'todos' : 'notes'); }, [query.open, query.tab]);
  useEffect(() => save('tx-notes-view', view), [view]);
  const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const newNote = async (extra = {}) => { const r = await act(() => post('/api/notes', { title: 'Untitled note', project_id: f.project_id || undefined, ...extra })); if (r) { setOpen(r.id); notes.reload(); } };
  return (
    <div className="page">
      <div className="page-head"><div><h1>Notes &amp; To-Dos</h1><p>Your private workspace for notes and reminders. <span className="muted"><Icon n="key" s={13} /> Only you can see these — not managers, admins or clients.</span></p></div>
        <div className="seg right"><button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>My Notes</button><button className={tab === 'todos' ? 'on' : ''} onClick={() => setTab('todos')}>My To-Dos</button></div></div>
      <div className="filters">
        {[['', 'All'], ['general', 'General'], ['project', 'Project-specific']].map(([k, l]) => <button key={k} className={'pill' + (f.scope === k && !f.project_id ? ' on' : '')} onClick={() => setF({ ...f, scope: k, project_id: '' })}>{l}</button>)}
        <select value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value, scope: '' })} aria-label="Project"><option value="">All projects</option>{(projects.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={f.priority} onChange={s('priority')} aria-label="Priority"><option value="">All priorities</option>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <input type="search" placeholder={tab === 'notes' ? 'Search notes…' : 'Search to-dos…'} value={f.q} onChange={s('q')} aria-label="Search" />
        {tab === 'notes' && <div className="seg right"><button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><Icon n="list" s={15} /> List View</button><button className={view === 'sticky' ? 'on' : ''} onClick={() => setView('sticky')}><Icon n="board" s={15} /> Sticky Notes</button></div>}
      </div>
      {tab === 'notes' ? <div className="grid g-side">
        <NotesPane notes={notes} view={view} f={f} setF={setF} onOpen={setOpen} onNew={() => newNote()} />
        <TodoPanel filters={f} compact onShowAll={() => setTab('todos')} projects={projects.data} />
      </div> : <TodoPanel filters={f} projects={projects.data} />}
      {open && <NoteEditor id={open} projects={projects.data || []} onClose={() => { setOpen(null); notes.reload(); if (query.open) location.hash = '#/notes'; }} />}
    </div>
  );
}

function NotesPane({ notes, view, f, setF, onOpen, onNew }) {
  const rows = notes.data || [];
  const pin = async (n) => { await act(() => patch(`/api/notes/${n.id}`, { pinned: !n.pinned })); notes.reload(); };
  const remove = async (n) => { if (confirm(`Delete “${n.title}”? This cannot be undone.`) && (await act(() => del(`/api/notes/${n.id}`), 'Note deleted'))) notes.reload(); };
  return <div className="card"><div className="card-h"><span className="ic"><Icon n="notes" s={16} /></span><h2>My Notes ({view === 'list' ? 'List View' : 'Sticky Notes View'})</h2><span className="small muted">{rows.length}</span>
    {view === 'list' && <select value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} style={{ width: 170 }} className="right" aria-label="Sort notes"><option value="updated">Last updated</option><option value="created">Date created</option><option value="priority">Priority</option><option value="title">Title</option></select>}
    <button className={'btn sm primary' + (view === 'list' ? '' : ' right')} onClick={onNew}><Icon n="plus" s={14} /> New Note</button></div>
    {view === 'list' ? <div className="scroll-x"><table className="t compact"><thead><tr><th>Title</th><th>Priority</th><th>Category</th><th>Project</th><th>Created</th><th>Updated</th><th /></tr></thead><tbody>
      {rows.map((n) => <tr key={n.id} className="hover" onClick={() => onOpen(n.id)}><td style={{ maxWidth: 340 }}><div className="row gap-s">{n.pinned && <span style={{ color: 'var(--accent-2)' }} title="Pinned"><Icon n="pin" s={13} /></span>}<b className="ellipsis">{n.title}</b></div>
        <div className="small muted ellipsis">{n.preview || 'No content'}</div>{n.checklist.total > 0 && <div className="small soft"><Icon n="checkSquare" s={12} /> {n.checklist.done}/{n.checklist.total} done</div>}</td>
        <td><PriorityTag p={n.priority} /></td><td className="small">{n.category || '—'}</td><td className="small soft">{n.project_name || '—'}</td><td className="small nowrap">{fmt(n.created_at)}</td><td className="small nowrap">{fmt(n.updated_at)}</td>
        <td className="nowrap" onClick={(e) => e.stopPropagation()}><button className="btn icon sm ghost" onClick={() => pin(n)} aria-label={n.pinned ? 'Unpin' : 'Pin'} title={n.pinned ? 'Unpin' : 'Pin'} style={n.pinned ? { color: 'var(--accent-2)' } : undefined}><Icon n="pin" s={15} /></button><button className="btn icon sm ghost danger" onClick={() => remove(n)} aria-label="Delete"><Icon n="trash" s={15} /></button></td></tr>)}
    </tbody></table>{notes.data && !rows.length && <Empty>No notes yet — create your first one.</Empty>}</div>
      : <div className="card-b"><div className="sticky-board">
        {rows.map((n) => <button key={n.id} className={`sticky n-${n.color}`} onClick={() => onOpen(n.id)}>
          {n.pinned && <span className="pin" title="Pinned"><Icon n="pin" s={15} /></span>}<b style={{ paddingRight: n.pinned ? 20 : 0 }}>{n.title}</b><p>{n.preview || ' '}</p>
          {n.checklist.total > 0 && <div className="small" style={{ color: '#333' }}><Icon n="checkSquare" s={12} /> {n.checklist.done}/{n.checklist.total}</div>}
          <div className="foot"><PriorityTag p={n.priority} />{n.project_name && <span className="ellipsis" style={{ flex: 1 }}>{n.project_name}</span>}<span className="right nowrap"><Icon n="calendar" s={12} /> {fmt(n.updated_at).slice(0, 6)}</span></div></button>)}
        <button className="sticky add" onClick={onNew}><Icon n="plus" s={22} /><span className="small">Add a note</span></button></div></div>}</div>;
}

// ---- note editor (shared by list + sticky views): autosaves, checklist toggles save automatically ----
function NoteEditor({ id, projects, onClose }) {
  const d = useLoad(() => get(`/api/notes/${id}`), [id]); const cats = useLoad(() => get('/api/notes/categories'), []);
  const [n, setN] = useState(null); const [state, setState] = useState('saved'); const latest = useRef(null); const timer = useRef(null); const dirty = useRef(false); const touched = useRef(false);
  useEffect(() => { if (d.data) { setN(d.data); latest.current = d.data; } }, [d.data]);
  const flush = async () => { clearTimeout(timer.current); if (!dirty.current) return true; const v = latest.current; dirty.current = false; setState('saving');
    try { await patch(`/api/notes/${id}`, { title: v.title || 'Untitled note', content_html: v.content_html, category: v.category, priority: v.priority, project_id: v.project_id || null, color: v.color, pinned: v.pinned }); if (!dirty.current) setState('saved'); return true; }
    catch (e) { dirty.current = true; setState('error'); toast(e.message, true); return false; } };
  const change = (p) => { const v = { ...latest.current, ...p }; latest.current = v; setN(v); dirty.current = true; touched.current = true; setState('dirty'); clearTimeout(timer.current); timer.current = setTimeout(flush, 900); };
  const close = async () => { await flush(); const v = latest.current;
    if (v && !touched.current && v.title === 'Untitled note' && !v.content_html && !v.files?.length) await del(`/api/notes/${id}`).catch(() => {}); // discard an untouched blank note
    onClose(); };
  const remove = async () => { if (!confirm('Delete this note and its attachments? This cannot be undone.')) return; clearTimeout(timer.current); dirty.current = false; if (await act(() => del(`/api/notes/${id}`), 'Note deleted')) onClose(); };
  const up = async (files) => { await flush(); for (const file of files) await act(() => upload(`/api/notes/${id}/files?name=${encodeURIComponent(file.name)}`, file)); touched.current = true; d.reload(); };
  const rename = async (fl) => { const nm = prompt('Rename attachment', fl.name); if (nm && nm !== fl.name && (await act(() => patch(`/api/notes/${id}/files/${fl.id}`, { name: nm })))) d.reload(); };
  useEffect(() => { const h = (e) => { if (dirty.current) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', h); return () => { window.removeEventListener('beforeunload', h); }; }, []);
  if (!n) return <Modal title="Note" onClose={onClose}><Empty>{d.error ? d.error.message : 'Loading…'}</Empty></Modal>;
  return <Modal title="Private note" wide onClose={close}
    footer={<><button className="btn ghost danger" onClick={remove} style={{ marginRight: 'auto' }}><Icon n="trash" s={15} /> Delete</button><span className={'save-state ' + (state === 'saved' ? 'saved' : state === 'dirty' ? 'dirty' : '')} aria-live="polite">{{ saved: 'Saved', dirty: 'Unsaved…', saving: 'Saving…', error: 'Save failed' }[state]}</span><button className="btn primary" onClick={close}>Done</button></>}>
    <div className="col">
      <input type="text" value={n.title} onChange={(e) => change({ title: e.target.value })} onFocus={(e) => n.title === 'Untitled note' && e.target.select()} aria-label="Note title" style={{ fontSize: 20, fontWeight: 600, padding: '10px 12px' }} autoFocus={n.title === 'Untitled note'} />
      <div className="row wrap" style={{ gap: 14 }}>
        <Field label="Priority"><div className="seg">{Object.entries(PRIORITY).map(([k, v]) => <button key={k} className={n.priority === k ? 'on' : ''} onClick={() => change({ priority: k })}>{v.label}</button>)}</div></Field>
        <Field label="Category"><input type="text" list="note-cats" value={n.category || ''} onChange={(e) => change({ category: e.target.value })} placeholder="e.g. Client, Technical" style={{ width: 180 }} /><datalist id="note-cats">{(cats.data || []).map((c) => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Project"><select value={n.project_id || ''} onChange={(e) => change({ project_id: e.target.value ? Number(e.target.value) : null })} style={{ width: 220 }}><option value="">General (no project)</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Colour"><div className="row gap-s">{COLORS.map((c) => <button key={c} className={`swatch n-${c}` + (n.color === c ? ' on' : '')} onClick={() => change({ color: c })} aria-label={`Colour ${c}`} />)}</div></Field>
        <Field label="Pinned"><button className={'toggle' + (n.pinned ? ' on' : '')} onClick={() => change({ pinned: !n.pinned })} aria-pressed={n.pinned} aria-label="Pin note" /></Field>
      </div>
      <RichEditor html={n.content_html} docKey={id} checklist links minHeight={260} onChange={(h) => change({ content_html: h })} placeholder="Write anything — use ☑ in the toolbar to add a checklist." />
      <div className="row wrap small"><Icon n="paperclip" s={14} /><b>Attachments</b>{(n.files || []).map((fl) => <span key={fl.id} className="tag"><a href={`/api/notes/${id}/files/${fl.id}`}>{fl.name}</a><button onClick={() => rename(fl)} aria-label={`Rename ${fl.name}`}><Icon n="edit" s={12} /></button><button aria-label={`Remove ${fl.name}`} onClick={async () => { if (confirm(`Remove ${fl.name}?`)) { await act(() => del(`/api/notes/${id}/files/${fl.id}`)); d.reload(); } }}><Icon n="x" s={12} /></button></span>)}
        <label className="btn sm"><input type="file" multiple hidden onChange={(e) => e.target.files.length && up([...e.target.files])} /><Icon n="upload" s={13} /> Attach</label>
        <span className="right muted">Created {fmtDT(n.created_at)} · Updated {fmtDT(n.updated_at)}</span></div>
    </div></Modal>;
}

// ---- to-dos ----
const TFILTERS = [['', 'All'], ['pending', 'Pending'], ['completed', 'Completed'], ['overdue', 'Overdue'], ['upcoming', 'Upcoming']];
function TodoPanel({ filters, compact, onShowAll, projects = [], projectId }) {
  const [tf, setTf] = useState(compact ? 'pending' : ''); const [m, setM] = useState(null);
  const base = { scope: projectId ? '' : filters?.scope, project_id: projectId || filters?.project_id, priority: filters?.priority, q: filters?.q };
  const l = useLoad(() => get('/api/todos' + qs({ ...base, filter: tf })), [JSON.stringify(base), tf]);
  const counts = useLoad(() => get('/api/todos' + qs(base)), [JSON.stringify(base), l.data]);
  const all = counts.data || []; const pending = all.filter((t) => !t.done).length, completed = all.filter((t) => t.done).length, overdue = all.filter((t) => t.overdue).length;
  const toggle = async (t) => { await act(() => patch(`/api/todos/${t.id}`, { done: !t.done }), t.done ? 'Marked as pending' : 'Completed ✓'); l.reload(); };
  const remove = async (t) => { if (confirm(`Delete “${t.title}”?`) && (await act(() => del(`/api/todos/${t.id}`), 'Deleted'))) l.reload(); };
  const rows = l.data || [];
  return <div className="card"><div className="card-h"><span className="ic" style={{ background: 'color-mix(in srgb, var(--green) 16%, transparent)', color: 'var(--green)' }}><Icon n="check" s={16} sw={2.4} /></span><h2>My To-Dos</h2>
    <button className="btn sm primary right" onClick={() => setM({ project_id: projectId || filters?.project_id || '' })}><Icon n="plus" s={14} /> New To-Do</button></div>
    <div className="card-b" style={{ paddingTop: 12 }}>
      <div className="row wrap gap-s" style={{ marginBottom: 6 }}>{TFILTERS.filter(([k]) => !compact || ['', 'pending', 'completed', 'overdue'].includes(k)).map(([k, lab]) => <button key={k} className={'pill' + (tf === k ? ' on' : '')} onClick={() => setTf(k)} style={{ padding: '3px 11px', fontSize: 12 }}>{lab}{k === 'pending' ? ` (${pending})` : k === 'completed' ? ` (${completed})` : k === 'overdue' && overdue ? ` (${overdue})` : ''}</button>)}</div>
      {rows.map((t) => <div key={t.id} className={'todo' + (t.done ? ' done' : '')}>
        <button className={'round-check' + (t.done ? ' on' : '')} onClick={() => toggle(t)} aria-label={t.done ? `Mark “${t.title}” as pending` : `Complete “${t.title}”`} aria-pressed={t.done}>{t.done && <Icon n="check" s={12} sw={3} />}</button>
        <div style={{ flex: 1, minWidth: 0 }}><div className="row gap-s wrap"><b>{t.title}</b>{!t.done && <PriorityTag p={t.priority} />}</div>
          {!compact && t.description && <div className="small soft" style={{ whiteSpace: 'pre-wrap' }}>{t.description}</div>}
          <div className="small muted"><Icon n="folder" s={12} /> {t.project_name ? `Project: ${t.project_name}` : 'General'}</div>
          <div className="small" style={{ color: t.overdue ? 'var(--red)' : 'var(--muted)' }}><Icon n="calendar" s={12} /> {t.done ? `Completed: ${fmt(t.completed_at)}` : t.due_date ? `${t.overdue ? 'Overdue — was due' : 'Due'}: ${fmt(t.due_date)}` : 'No due date'}</div></div>
        <div className="row gap-s"><button className="btn icon sm ghost" onClick={() => setM(t)} aria-label="Edit to-do"><Icon n="edit" s={15} /></button><button className="btn icon sm ghost danger" onClick={() => remove(t)} aria-label="Delete to-do"><Icon n="trash" s={15} /></button></div></div>)}
      {l.data && !rows.length && <Empty>{tf === 'completed' ? 'Nothing completed yet.' : tf === 'overdue' ? 'Nothing overdue.' : 'No to-dos here.'}</Empty>}
      {completed > 0 && <div className="todo-foot" style={{ marginTop: 10 }}><span style={{ color: 'var(--green)' }}><Icon n="approve" s={18} /></span>{completed} task{completed > 1 ? 's' : ''} completed{compact && <a className="right small" href="#" onClick={(e) => { e.preventDefault(); onShowAll?.(); }}>Open to-dos →</a>}</div>}
    </div>
    {m && <TodoForm todo={m} projects={projects} lockProject={!!projectId} onClose={() => setM(null)} onSaved={l.reload} />}</div>;
}
function TodoForm({ todo, projects, onClose, onSaved, lockProject }) {
  const [f, setF] = useState({ title: '', priority: 'medium', ...todo, project_id: todo.project_id || '', description: todo.description || '', due_date: todo.due_date || '' }); const s = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const saveIt = async () => { const body = { title: f.title, description: f.description, due_date: f.due_date || null, priority: f.priority, project_id: f.project_id ? Number(f.project_id) : null }; const r = await act(() => (todo.id ? patch(`/api/todos/${todo.id}`, body) : post('/api/todos', body)), 'Saved'); if (r) { onSaved(); onClose(); } };
  return <Modal title={todo.id ? 'Edit to-do' : 'New to-do'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.title.trim()} onClick={saveIt}>Save</button></>}>
    <div className="grid g2"><div style={{ gridColumn: '1 / -1' }}><Field label="Title"><input type="text" value={f.title} onChange={s('title')} autoFocus onKeyDown={(e) => e.key === 'Enter' && f.title.trim() && saveIt()} /></Field></div>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Description"><textarea value={f.description} onChange={s('description')} rows={3} /></Field></div>
      <Field label="Due date"><input type="date" value={f.due_date} onChange={s('due_date')} /></Field>
      <Field label="Priority"><div className="seg">{Object.entries(PRIORITY).map(([k, v]) => <button key={k} type="button" className={f.priority === k ? 'on' : ''} onClick={() => setF({ ...f, priority: k })}>{v.label}</button>)}</div></Field>
      <div style={{ gridColumn: '1 / -1' }}><Field label="Project"><select value={f.project_id} onChange={s('project_id')} disabled={lockProject}><option value="">General (no project)</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field></div></div></Modal>;
}

// ---- project page tab: only the current user's notes & to-dos for this project ----
export function ProjectNotes({ projectId, projectName }) {
  const [view, setView] = useState(() => load('tx-notes-view', 'list')); const [f, setF] = useState({ project_id: String(projectId), sort: 'updated', q: '', priority: '' }); const [open, setOpen] = useState(null);
  const notes = useLoad(() => get('/api/notes' + qs(f)), [JSON.stringify(f)]);
  const newNote = async () => { const r = await act(() => post('/api/notes', { title: 'Untitled note', project_id: projectId })); if (r) { setOpen(r.id); notes.reload(); } };
  return <div className="col gap-l"><div className="alert"><Icon n="key" s={14} /> Private to you. Your notes and to-dos for <b>{projectName}</b> — nobody else on the project (including admins) and no client can see them. They are never included in reports, exports or client links.</div>
    <div className="filters" style={{ marginBottom: 0 }}><input type="search" placeholder="Search…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search notes" /><select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} aria-label="Priority"><option value="">All priorities</option>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
      <div className="seg right"><button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><Icon n="list" s={15} /> List</button><button className={view === 'sticky' ? 'on' : ''} onClick={() => setView('sticky')}><Icon n="board" s={15} /> Sticky</button></div></div>
    <div className="grid g-side"><NotesPane notes={notes} view={view} f={f} setF={setF} onOpen={setOpen} onNew={newNote} /><TodoPanel projectId={projectId} filters={{}} projects={[{ id: projectId, name: projectName }]} /></div>
    {open && <NoteEditor id={open} projects={[{ id: projectId, name: projectName }]} onClose={() => { setOpen(null); notes.reload(); }} />}</div>;
}
