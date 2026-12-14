// Meeting minutes → Word / PDF. The user's own .docx template is filled in place (header, footer, styles, branding untouched);
// {{placeholders}} are replaced and {{minutes}} is expanded into the formatted rich text.
import JSZip from 'jszip';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// ---------- sanitizer / parser ----------
const ALLOWED = new Set(['p', 'br', 'h1', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'div', 'span', 'hr', 'a']);
const VOID = new Set(['br', 'hr']);
export function parseHtml(html) {
  const root = { children: [] }; const stack = [root];
  html = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) { top.children.push({ text: decode(m[4]) }); continue; }
    const tag = m[2].toLowerCase();
    if (!ALLOWED.has(tag)) continue;
    if (m[1]) { const i = stack.map((n) => n.tag).lastIndexOf(tag); if (i > 0) stack.length = i; continue; }
    const style = /style\s*=\s*"[^"]*text-align\s*:\s*(left|right|center|justify)/i.exec(m[3]) || /align\s*=\s*"?(left|right|center|justify)/i.exec(m[3]);
    const node = { tag, align: style?.[1]?.toLowerCase(), children: [] }; top.children.push(node);
    if (tag === 'ul' && /data-checklist/i.test(m[3])) node.checklist = true;
    if (tag === 'li' && /data-checked\s*=\s*"?(true|false)/i.test(m[3])) node.checked = /data-checked\s*=\s*"?true/i.test(m[3]);
    if (tag === 'a') { const h = /href\s*=\s*"([^"]*)"/i.exec(m[3])?.[1]; const u = h && decode(h).trim(); if (u && /^(https?:|mailto:)/i.test(u)) node.href = u; }
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) stack.push(node);
  }
  return root.children;
}
export function toSafeHtml(nodes) {
  return nodes.map((n) => {
    if (n.text !== undefined) return esc(n.text);
    let a = n.align ? ` style="text-align:${n.align}"` : '';
    if (n.checklist) a += ' data-checklist="true"';
    if (n.checked !== undefined) a += ` data-checked="${n.checked}"`;
    if (n.tag === 'a') a += n.href ? ` href="${esc(n.href)}" target="_blank" rel="noopener noreferrer"` : '';
    return VOID.has(n.tag) ? `<${n.tag}>` : `<${n.tag}${a}>${toSafeHtml(n.children)}</${n.tag}>`;
  }).join('');
}
export const sanitizeHtml = (html) => toSafeHtml(parseHtml(html));
export const htmlToText = (html) => decode(String(html || '').replace(/<\/(p|div|h\d|li|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\n\s*/g, '\n').trim();

// ---------- HTML → WordprocessingML ----------
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'table', 'blockquote', 'hr', 'li']);
const JC = { left: 'left', right: 'right', center: 'center', justify: 'both' };
const HEAD = { h1: ['Heading1', 32], h2: ['Heading2', 28], h3: ['Heading3', 24], h4: ['Heading4', 22] };
function runs(nodes, f = {}) {
  return nodes.map((n) => {
    if (n.text !== undefined) {
      if (!n.text) return '';
      const rpr = `${f.b ? '<w:b/>' : ''}${f.i ? '<w:i/>' : ''}${f.u ? '<w:u w:val="single"/>' : ''}${f.s ? '<w:strike/>' : ''}${f.sz ? `<w:sz w:val="${f.sz}"/>` : ''}`;
      return `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(n.text)}</w:t></w:r>`;
    }
    if (n.tag === 'br') return '<w:r><w:br/></w:r>';
    const nf = { ...f, ...(n.tag === 'strong' || n.tag === 'b' ? { b: 1 } : {}), ...(n.tag === 'em' || n.tag === 'i' ? { i: 1 } : {}), ...(n.tag === 'u' ? { u: 1 } : {}), ...(n.tag === 's' ? { s: 1 } : {}) };
    return runs(n.children, nf);
  }).join('');
}
const para = (inner, { style, align, ind, f } = {}) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${ind ? `<w:ind w:left="${ind.left}" w:hanging="${ind.hanging}"/>` : ''}${align ? `<w:jc w:val="${JC[align]}"/>` : ''}</w:pPr>${inner}</w:p>`;
export function htmlToOoxml(html, { hasHeadingStyles = false } = {}) {
  const out = [];
  const blocks = (nodes, ctx = {}) => {
    let pending = [];
    const flush = (align) => { if (pending.some((n) => n.text === undefined || n.text.trim())) out.push(para(runs(pending, ctx.f), { align, ind: ctx.ind })); pending = []; };
    for (const n of nodes) {
      if (n.text !== undefined || !BLOCK.has(n.tag)) { pending.push(n); continue; }
      flush();
      if (n.tag === 'p' || n.tag === 'div') out.push(para(runs(n.children, ctx.f), { align: n.align, ind: ctx.ind })) ;
      else if (n.tag === 'blockquote') out.push(para(runs(n.children, { ...ctx.f, i: 1 }), { ind: { left: 720, hanging: 0 } }));
      else if (HEAD[n.tag]) { const [st, sz] = HEAD[n.tag]; out.push(para(runs(n.children, hasHeadingStyles ? {} : { b: 1, sz }), { style: hasHeadingStyles ? st : undefined, align: n.align })); }
      else if (n.tag === 'hr') out.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>');
      else if (n.tag === 'ul' || n.tag === 'ol') list(n, 0);
      else if (n.tag === 'table') out.push(table(n));
      else if (n.tag === 'li') out.push(para(runs(n.children, ctx.f), { ind: { left: 720, hanging: 360 } }));
    }
    flush();
  };
  const list = (ul, level) => {
    let i = 0;
    for (const li of ul.children.filter((c) => c.tag === 'li')) {
      i++; const bullet = ul.checklist ? (li.checked ? '☑' : '☐') : ul.tag === 'ul' ? (level >= 2 ? '◦' : '•') : `${i}.`;
      const inline = li.children.filter((c) => c.text !== undefined || !['ul', 'ol'].includes(c.tag));
      out.push(para(`<w:r><w:t xml:space="preserve">${bullet}</w:t></w:r><w:r><w:tab/></w:r>${runs(inline)}`, { ind: { left: 720 + level * 360, hanging: 360 }, align: li.align }));
      li.children.filter((c) => ['ul', 'ol'].includes(c.tag)).forEach((c) => list(c, level + 1));
    }
  };
  const table = (t) => {
    const rows = []; const walk = (ns) => ns.forEach((c) => (c.tag === 'tr' ? rows.push(c) : c.children && walk(c.children))); walk(t.children);
    const ncols = Math.max(1, ...rows.map((r) => r.children.filter((c) => c.tag === 'td' || c.tag === 'th').length));
    const bd = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="8C96A3"/>`).join('');
    const sub = (cell) => { const save = out.length; blocks(cell.children, {}); const x = out.splice(save).join(''); return x || '<w:p/>'; };
    return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${bd}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${Array.from({ length: ncols }, () => `<w:gridCol w:w="${Math.floor(9000 / ncols)}"/>`).join('')}</w:tblGrid>` +
      rows.map((r) => `<w:tr>${r.children.filter((c) => c.tag === 'td' || c.tag === 'th').map((c) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(5000 / ncols)}" w:type="pct"/>${c.tag === 'th' ? '<w:shd w:val="clear" w:color="auto" w:fill="E7EBF0"/>' : ''}</w:tcPr>${c.tag === 'th' ? sub({ children: [{ tag: 'p', children: [{ tag: 'strong', children: c.children }] }] }) : sub(c)}</w:tc>`).join('')}</w:tr>`).join('') + '</w:tbl><w:p/>';
  };
  blocks(parseHtml(html));
  return out.join('');
}
const textBlock = (t) => String(t || '').split('\n').filter((l) => l.trim()).map((l) => para(`<w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r>`)).join('');
// Action items table: a column appears only if at least one item fills it (an empty "Due" or "Responsible" column is left out entirely).
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : d || '');
function actionTable(items) {
  items = (items || []).filter((a) => String(a?.text || '').trim()); if (!items.length) return '<w:p/>';
  const cols = [{ key: 'text', head: 'Action', w: 4500 }, { key: 'responsible', head: 'Responsible', w: 2700 }, { key: 'due', head: 'Due', w: 1800, fmt: niceDate }]
    .filter((c) => c.key === 'text' || items.some((a) => String(a[c.key] || '').trim()));
  const total = cols.reduce((s, c) => s + c.w, 0);
  const bd = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="8C96A3"/>`).join('');
  const cell = (t, w, h) => `<w:tc><w:tcPr><w:tcW w:w="${Math.round((w / total) * 5000)}" w:type="pct"/>${h ? '<w:shd w:val="clear" w:color="auto" w:fill="E7EBF0"/>' : ''}</w:tcPr>${para(`<w:r>${h ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`)}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${bd}</w:tblBorders></w:tblPr><w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${Math.round((c.w / total) * 9000)}"/>`).join('')}</w:tblGrid>` +
    `<w:tr>${cols.map((c) => cell(c.head, c.w, true)).join('')}</w:tr>` + items.map((a) => `<w:tr>${cols.map((c) => cell((c.fmt ? c.fmt(a[c.key]) : a[c.key]) || '', c.w)).join('')}</w:tr>`).join('') + '</w:tbl><w:p/>';
}

// ---------- template filling ----------
function normalizeParagraphs(xml) {
  return xml.replace(/<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>/g, (p) => {
    const texts = [...p.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join('');
    if (!texts.includes('{{')) return p;
    const ppr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(p)?.[0] || '';
    const rpr = /<w:r(?: [^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)/.exec(p)?.[1] || '';
    const open = /^<w:p(?: [^>]*)?>/.exec(p)[0];
    return `${open}${ppr}<w:r>${rpr}<w:t xml:space="preserve">${texts}</w:t></w:r></w:p>`;
  });
}
const BLOCK_KEYS = ['minutes', 'action_items', 'agenda', 'decisions', 'notes', 'attendees_list'];
const bulletList = (items) => items.filter(Boolean).map((t) => para(`<w:r><w:t xml:space="preserve">•</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`, { ind: { left: 720, hanging: 360 } })).join('');
const paraText = (p) => [...p.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join('');
/**
 * Placeholders: {{field}} text · {{block}} on its own paragraph → formatted content ·
 * {{?key}} anywhere in a paragraph = "show this paragraph only if key (field or block) has content" (the marker itself is removed).
 */
export async function fillTemplate(templateBuf, { fields, blocks }) {
  const zip = await JSZip.loadAsync(templateBuf);
  const styles = zip.file('word/styles.xml') ? await zip.file('word/styles.xml').async('string') : '';
  const hasHeadingStyles = /w:styleId="Heading1"/.test(styles);
  const blockXml = { minutes: htmlToOoxml(blocks.minutes || '', { hasHeadingStyles }), action_items: actionTable(blocks.action_items), agenda: textBlock(blocks.agenda), decisions: textBlock(blocks.decisions), notes: textBlock(blocks.notes), attendees_list: bulletList(blocks.attendees || []) };
  const hasContent = (k) => (k in fields ? String(fields[k] ?? '').trim() !== '' : k === 'minutes' ? !!htmlToText(blocks.minutes) : k === 'action_items' ? !!(blocks.action_items || []).some((a) => String(a?.text || '').trim()) : k === 'attendees_list' ? !!(blocks.attendees || []).filter(Boolean).length : !!String(blocks[k] || '').trim());
  const parts = Object.keys(zip.files).filter((p) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(p));
  let minutesPlaced = false;
  for (const p of parts) {
    let xml = normalizeParagraphs(await zip.file(p).async('string'));
    xml = xml.replace(/<w:p(?: [^>]*)?>(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/g, (para_) => { // conditional paragraphs
      const keys = [...paraText(para_).matchAll(/\{\{\?(\w+)\}\}/g)].map((m) => m[1]); if (!keys.length) return para_;
      return keys.every(hasContent) ? para_.replace(/\{\{\?\w+\}\}/g, '') : '';
    });
    for (const k of BLOCK_KEYS) {
      xml = xml.replace(new RegExp(`<w:p(?: [^>]*)?>(?:(?!</w:p>)[\\s\\S])*?\\{\\{${k}\\}\\}[\\s\\S]*?</w:p>`, 'g'), () => { if (k === 'minutes') minutesPlaced = true; return blockXml[k] || '<w:p/>'; });
    }
    xml = xml.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in fields ? esc(fields[k]).replace(/\n/g, '</w:t><w:br/><w:t xml:space="preserve">') : ''));
    if (p === 'word/document.xml' && !minutesPlaced) xml = xml.replace(/(<w:sectPr[\s\S]*<\/w:body>)/, `${blockXml.minutes}$1`);
    zip.file(p, xml);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ---------- built-in template: Trendlix house format (logo + date, "<Client> Minutes of Meeting “N”", Attendees, Key points) ----------
const LOGO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'trendlix-logo.png');
export async function buildDefaultTemplate() {
  const zip = new JSZip(); const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const logo = fs.existsSync(LOGO) ? fs.readFileSync(LOGO) : null;
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${logo ? '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/trendlix-logo.png"/>' : ''}</Relationships>`);
  if (logo) zip.file('word/media/trendlix-logo.png', logo);
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`);
  const emu = (inch) => Math.round(inch * 914400); const lw = 1.7, lh = lw * 58 / 340;
  const logoRun = logo ? `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(lw)}" cy="${emu(lh)}"/><wp:docPr id="1" name="Trendlix logo" descr="Trendlix"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="trendlix-logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(lw)}" cy="${emu(lh)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    : '<w:r><w:rPr><w:b/><w:sz w:val="40"/></w:rPr><w:t>Trend</w:t></w:r><w:r><w:rPr><w:b/><w:color w:val="E11D48"/><w:sz w:val="40"/></w:rPr><w:t>LIX.</w:t></w:r>';
  const p = (inner, { jc, after = 0, before = 0 } = {}) => `<w:p><w:pPr><w:spacing w:before="${before}" w:after="${after}"/>${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${inner}</w:p>`;
  const t = (txt, rpr = '') => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${txt}</w:t></w:r>`;
  const none = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((x) => `<w:${x} w:val="nil"/>`).join('');
  const head = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${none}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="5400"/><w:gridCol w:w="3960"/></w:tblGrid><w:tr>`
    + `<w:tc><w:tcPr><w:tcW w:w="5400" w:type="dxa"/></w:tcPr>${p(logoRun)}</w:tc>`
    + `<w:tc><w:tcPr><w:tcW w:w="3960" w:type="dxa"/></w:tcPr>${p(t('{{date_long}}'), { jc: 'right' })}${p(t('{{?status_note}}{{status_note}}', '<w:i/><w:color w:val="7F7F7F"/><w:sz w:val="18"/>'), { jc: 'right' })}</w:tc></w:tr></w:tbl>`;
  const section = (label, block) => p(t(`{{?${block}}}${label}`, '<w:b/>'), { before: 240, after: 120 }) + p(t(`{{?${block}}}{{${block}}}`));
  const body = head
    + p(t('{{title_name}} Minutes of Meeting “{{meeting_no}}”', '<w:b/><w:sz w:val="24"/>'), { jc: 'center', before: 240, after: 0 })
    + p(t('{{?subtitle}}{{subtitle}}', '<w:color w:val="595959"/>'), { jc: 'center' })
    + section('Attendees:', 'attendees_list') + section('Agenda:', 'agenda')
    + section('Key points Discussed:', 'minutes')
    + section('Decisions:', 'decisions') + section('Action Items:', 'action_items') + section('Additional Notes:', 'notes');
  const border = (side) => `<w:${side} w:val="double" w:sz="4" w:space="24" w:color="000000"/>`;
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1440" w:bottom="1080" w:left="1440" w:header="708" w:footer="708"/><w:pgBorders w:offsetFrom="page">${['top', 'left', 'bottom', 'right'].map(border).join('')}</w:pgBorders></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ---------- PDF ----------
// Two engines: LibreOffice on a normal server (exact, free), or ConvertAPI on serverless hosts such as Vercel where LibreOffice cannot run.
// Set CONVERTAPI_TOKEN to enable the hosted engine. PDF_ENGINE=libreoffice|convertapi forces one.
export const pdfAvailable = () => !!(process.env.CONVERTAPI_TOKEN || process.env.CONVERTAPI_SECRET) || (!process.env.VERCEL && process.env.PDF_ENGINE !== 'convertapi');
export async function convertToPdf(buf, ext = 'docx') {
  const token = process.env.CONVERTAPI_TOKEN || process.env.CONVERTAPI_SECRET;
  const engine = process.env.PDF_ENGINE || (process.env.VERCEL || token ? 'convertapi' : 'libreoffice');
  if (engine === 'convertapi') {
    if (!token) throw Object.assign(new Error('PDF export is not set up on this server. Download the Word/Excel file instead, or ask an admin to add a CONVERTAPI_TOKEN.'), { status: 501 });
    const r = await fetch(`https://v2.convertapi.com/convert/${ext}/to/pdf`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ Parameters: [{ Name: 'File', FileValue: { Name: `document.${ext}`, Data: Buffer.from(buf).toString('base64') } }, { Name: 'StoreFile', Value: false }] }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.Files?.[0]?.FileData) { console.error('ConvertAPI error', r.status, JSON.stringify(d).slice(0, 300)); throw Object.assign(new Error('The PDF service could not convert this file. Please try again, or download the Word/Excel file.'), { status: 502 }); }
    return Buffer.from(d.Files[0].FileData, 'base64');
  }
  return libreoffice(buf, ext);
}
let queue = Promise.resolve();
function libreoffice(buf, ext) {  const job = queue.then(() => new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-pdf-')); const src = path.join(dir, `in.${ext}`); fs.writeFileSync(src, buf);
    const bin = process.env.SOFFICE_BIN || 'soffice';
    const child = spawn(bin, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, src], { stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
    child.on('error', (e) => { clearTimeout(timer); reject(new Error('LibreOffice (soffice) is required for PDF output: ' + e.message)); });
    child.on('close', () => { clearTimeout(timer); const out = path.join(dir, 'in.pdf'); try { resolve(fs.readFileSync(out)); } catch { reject(new Error('PDF conversion failed')); } finally { fs.rmSync(dir, { recursive: true, force: true }); } });
  }));
  queue = job.catch(() => {});
  return job;
}
