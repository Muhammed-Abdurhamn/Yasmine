import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';

// Dependency-free rich-text editor (contentEditable). Output is plain semantic HTML that the server sanitises again.
// Checklists are stored as <ul data-checklist="true"><li data-checked="true|false"> and render as real checkboxes.
const ALLOWED = new Set(['P', 'BR', 'H1', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'BLOCKQUOTE', 'DIV', 'SPAN', 'HR', 'A']);
function cleanNode(node, doc) {
  const out = doc.createDocumentFragment();
  node.childNodes.forEach((c) => {
    if (c.nodeType === 3) { out.appendChild(doc.createTextNode(c.textContent)); return; }
    if (c.nodeType !== 1) return;
    const tag = c.tagName === 'B' ? 'STRONG' : c.tagName === 'I' ? 'EM' : c.tagName === 'STRIKE' ? 'S' : c.tagName;
    if (!ALLOWED.has(c.tagName)) { out.appendChild(cleanNode(c, doc)); return; }
    const el = doc.createElement(tag); const align = c.style?.textAlign || c.getAttribute('align');
    if (align && /^(left|right|center|justify)$/.test(align)) el.style.textAlign = align;
    if (tag === 'A') { const h = c.getAttribute('href') || ''; if (/^(https?:|mailto:)/i.test(h)) { el.setAttribute('href', h); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); } }
    if (tag === 'UL' && c.hasAttribute('data-checklist')) el.setAttribute('data-checklist', 'true');
    if (tag === 'LI' && c.hasAttribute('data-checked')) el.setAttribute('data-checked', c.getAttribute('data-checked') === 'true' ? 'true' : 'false');
    el.appendChild(cleanNode(c, doc)); out.appendChild(el);
  });
  return out;
}
export function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html'); const box = doc.body.firstChild;
  const tmp = doc.createElement('div'); tmp.appendChild(cleanNode(box, doc)); return tmp.innerHTML;
}
const closest = (sel) => { const n = window.getSelection()?.anchorNode; return (n?.nodeType === 1 ? n : n?.parentElement)?.closest(sel) || null; };
// Normalise checklist items after edits: new items start unchecked.
function fixChecklists(root) {
  root.querySelectorAll('ul[data-checklist] > li').forEach((li) => { if (!li.hasAttribute('data-checked') || (!li.textContent.trim() && li.getAttribute('data-checked') === 'true')) li.setAttribute('data-checked', 'false'); });
  root.querySelectorAll('li[data-checked]').forEach((li) => { if (!li.parentElement?.hasAttribute('data-checklist')) li.removeAttribute('data-checked'); });
}

export default function RichEditor({ html, docKey, onChange, readOnly, checklist = false, links = false, placeholder = 'Start writing…', minHeight }) {
  const ref = useRef(null); const [, force] = useState(0);
  useEffect(() => { if (ref.current) { ref.current.innerHTML = html || ''; fixChecklists(ref.current); } }, [docKey]); // eslint-disable-line
  const emit = () => { if (!ref.current) return; fixChecklists(ref.current); onChange?.(ref.current.innerHTML); force((n) => n + 1); };
  const cmd = (c, v) => { ref.current.focus(); document.execCommand(c, false, v); emit(); };
  const block = (t) => cmd('formatBlock', t);
  const toggleChecklist = () => {
    ref.current.focus(); let ul = closest('ul');
    if (ul && ul.hasAttribute('data-checklist')) { ul.removeAttribute('data-checklist'); ul.querySelectorAll(':scope > li').forEach((li) => li.removeAttribute('data-checked')); emit(); return; }
    if (!ul) { document.execCommand('insertUnorderedList'); ul = closest('ul'); }
    if (ul) { ul.setAttribute('data-checklist', 'true'); ul.querySelectorAll(':scope > li').forEach((li) => li.setAttribute('data-checked', 'false')); }
    emit();
  };
  const insertTable = () => cmd('insertHTML', '<table><tbody><tr><th>Item</th><th>Owner</th><th>Due</th></tr><tr><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody></table><p><br></p>');
  const addRow = () => { const tr = closest('tr'); if (!tr) return; const n = tr.cloneNode(true); n.querySelectorAll('td,th').forEach((c) => { const td = document.createElement('td'); td.innerHTML = '<br>'; c.replaceWith(td); }); tr.after(n); emit(); };
  const addCol = () => { const td = closest('td,th'); const table = closest('table'); if (!td || !table) return; const i = [...td.parentElement.children].indexOf(td); table.querySelectorAll('tr').forEach((tr) => { const c = document.createElement(tr.children[i]?.tagName === 'TH' ? 'th' : 'td'); c.innerHTML = '<br>'; tr.children[i]?.after(c); }); emit(); };
  const delRow = () => { const tr = closest('tr'); if (tr) { const t = tr.closest('table'); tr.remove(); if (t && !t.querySelector('tr')) t.remove(); emit(); } };
  const link = () => { const url = prompt('Link address (https://…)'); if (!url) return; if (!/^(https?:\/\/|mailto:)/i.test(url)) return alert('Links must start with https://, http:// or mailto:'); cmd('createLink', url); ref.current.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; }); emit(); };
  const onPaste = (e) => { e.preventDefault(); const h = e.clipboardData.getData('text/html'); const t = e.clipboardData.getData('text/plain');
    document.execCommand('insertHTML', false, h ? cleanHtml(h) : t.split(/\r?\n/).map((l) => l.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))).join('<br>')); emit(); };
  const onClick = (e) => { // toggle a checklist item when its box is clicked (works in read-only view too)
    if (readOnly) return; const li = e.target.closest?.('ul[data-checklist] > li'); if (!li) return; const r = li.getBoundingClientRect();
    if (e.clientX - r.left <= 24) { e.preventDefault(); li.setAttribute('data-checked', li.getAttribute('data-checked') === 'true' ? 'false' : 'true'); emit(); }
  };
  const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && links) { e.preventDefault(); e.stopPropagation(); link(); } };
  const inTable = !readOnly && !!closest('table') && ref.current?.contains(closest('table'));
  const B = ({ t, on, onClick: oc, children }) => <button type="button" title={t} aria-label={t} className={on ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={oc}>{children}</button>;
  const state = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
  return (
    <div className="editor-wrap">
      {!readOnly && <div className="toolbar" role="toolbar" aria-label="Formatting">
        <select aria-label="Paragraph style" onMouseDown={(e) => e.stopPropagation()} onChange={(e) => { block(e.target.value); e.target.value = ''; }} value=""><option value="" disabled>Style</option><option value="P">Paragraph</option><option value="H1">Heading 1</option><option value="H2">Heading 2</option><option value="H3">Heading 3</option><option value="BLOCKQUOTE">Quote</option></select>
        <span className="sep" />
        <B t="Bold (Ctrl+B)" on={state('bold')} onClick={() => cmd('bold')}><Icon n="bold" s={16} sw={2.2} /></B><B t="Italic (Ctrl+I)" on={state('italic')} onClick={() => cmd('italic')}><Icon n="italic" s={16} /></B>
        <B t="Underline (Ctrl+U)" on={state('underline')} onClick={() => cmd('underline')}><Icon n="underline" s={16} /></B><B t="Strikethrough" on={state('strikeThrough')} onClick={() => cmd('strikeThrough')}><s style={{ fontSize: 14 }}>S</s></B>
        <span className="sep" />
        <B t="Bulleted list" onClick={() => cmd('insertUnorderedList')}><Icon n="ul" s={16} /></B><B t="Numbered list" onClick={() => cmd('insertOrderedList')}><Icon n="ol" s={16} /></B>
        {checklist && <B t="Checklist" onClick={toggleChecklist}><Icon n="checkSquare" s={16} /></B>}
        <span className="sep" />
        <B t="Align left" onClick={() => cmd('justifyLeft')}><Icon n="alignL" s={16} /></B><B t="Align centre" onClick={() => cmd('justifyCenter')}><Icon n="alignC" s={16} /></B><B t="Align right" onClick={() => cmd('justifyRight')}><Icon n="alignR" s={16} /></B>
        <span className="sep" />
        <B t="Insert table" onClick={insertTable}><Icon n="table" s={16} /></B>
        {inTable && <><B t="Add row below" onClick={addRow}>+Row</B><B t="Add column right" onClick={addCol}>+Col</B><B t="Delete row" onClick={delRow}>−Row</B></>}
        {links && <B t="Insert link (Ctrl+K)" onClick={link}><Icon n="link" s={16} /></B>}
        <B t="Horizontal line" onClick={() => cmd('insertHorizontalRule')}>―</B>
        <span className="sep" /><B t="Undo" onClick={() => cmd('undo')}><Icon n="undo" s={16} /></B><B t="Redo" onClick={() => cmd('redo')}><Icon n="redo" s={16} /></B>
        <B t="Clear formatting" onClick={() => cmd('removeFormat')}><span style={{ fontSize: 12 }}>Tx</span></B>
      </div>}
      <div ref={ref} className="rte" contentEditable={!readOnly} suppressContentEditableWarning data-ph={placeholder} style={minHeight ? { minHeight } : undefined}
        onInput={emit} onPaste={onPaste} onClick={onClick} onKeyUp={() => force((n) => n + 1)} onMouseUp={() => force((n) => n + 1)} onKeyDown={onKey} role="textbox" aria-multiline="true" aria-label="Document content" />
    </div>
  );
}
