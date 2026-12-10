// Template-preserving Excel engine.
// The uploaded workbook is never rebuilt: its XML is patched in place so styles, theme, logo,
// widths, merges, conditional formatting (incl. data bars), chart and hidden sheets survive byte-for-byte.
import JSZip from 'jszip';
import { addDays, toSerial, fromSerial, workdayIntl, maskFromWeekend, parseISO } from './schedule.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// ---------- A1 helpers ----------
export const colNum = (L) => [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
export const colLetter = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// Shift relative references of a formula by (dr, dc). Quoted strings are left alone; $-anchored parts stay.
export function shiftFormula(f, dr, dc = 0) {
  return f.split(/("(?:[^"]|"")*")/).map((part, i) => {
    if (i % 2) return part;
    return part.replace(/(^|[^A-Za-z0-9_.!'])((?:'[^']+'|[A-Za-z_][\w.]*)!)?(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g,
      (m, pre, sheet, ca, col, ra, row) => {
        const c = ca ? col : colLetter(colNum(col) + dc);
        const r = ra ? row : String(Number(row) + dr);
        return `${pre}${sheet || ''}${ca}${c}${ra}${r}`;
      }).replace(/((?:'[^']+'|[A-Za-z_][\w.]*)!)(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g, (m, sheet, ca, col, ra, row) =>
        `${sheet}${ca}${ca ? col : colLetter(colNum(col) + dc)}${ra}${ra ? row : String(Number(row) + dr)}`);
  }).join('');
}

// ---------- minimal sheet model ----------
function parseSheet(xml) {
  const a = xml.indexOf('<sheetData>'), b = xml.indexOf('</sheetData>');
  const head = xml.slice(0, a), tail = xml.slice(b + '</sheetData>'.length);
  const body = xml.slice(a + '<sheetData>'.length, b);
  const rows = new Map();
  for (const m of body.matchAll(/<row ([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const attrs = m[1]; const r = Number(/r="(\d+)"/.exec(attrs)[1]);
    const cells = [];
    for (const c of (m[2] || '').matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const inner = c[4] || '';
      const fm = /<f([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner);
      cells.push({ col: c[1], attrs: c[3].replace(/\s*t="[^"]*"/, ''), t: (/t="([^"]*)"/.exec(c[3]) || [])[1],
        f: fm ? { attrs: fm[1], text: fm[2] === undefined ? null : unesc(fm[2]) } : null,
        v: (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1], is: /<is>/.test(inner) ? inner : null });
    }
    rows.set(r, { attrs: attrs.replace(/\s*r="\d+"/, ''), cells });
  }
  return { head, tail, rows };
}

// Expand shared formulas into explicit ones so rows can be cloned/moved safely.
function unshare(sheet) {
  const masters = new Map();
  for (const [r, row] of sheet.rows) for (const c of row.cells)
    if (c.f && /t="shared"/.test(c.f.attrs) && c.f.text != null) masters.set(/si="(\d+)"/.exec(c.f.attrs)[1], { text: c.f.text, r, col: colNum(c.col) });
  for (const [r, row] of sheet.rows) for (const c of row.cells) {
    if (!c.f || !/t="shared"/.test(c.f.attrs)) continue;
    const m = masters.get(/si="(\d+)"/.exec(c.f.attrs)[1]);
    c.f = { attrs: '', text: shiftFormula(m.text, r - m.r, colNum(c.col) - m.col) };
  }
}

const cellXml = (r, c) => {
  const a = `<c r="${c.col}${r}"${c.attrs}`;
  if (c.is) return `${a} t="inlineStr">${c.is}</c>`;
  const t = c.t ? ` t="${c.t}"` : '';
  const f = c.f ? `<f>${esc(c.f.text)}</f>` : '';
  const v = c.v !== undefined && c.v !== '' && !c.f ? `<v>${c.v}</v>` : '';
  return !f && !v ? `${a}${c.t && c.t !== 's' ? t : ''}/>` : `${a}${f ? '' : t}>${f}${v}</c>`;
};
function serialize(sheet) {
  const body = [...sheet.rows.entries()].sort((x, y) => x[0] - y[0]).map(([r, row]) => {
    const cells = row.cells.sort((x, y) => colNum(x.col) - colNum(y.col)).map((c) => cellXml(r, c)).join('');
    return `<row r="${r}" ${row.attrs.trim()}>${cells}</row>`;
  }).join('');
  return `${sheet.head}<sheetData>${body}</sheetData>${sheet.tail}`;
}
const getCell = (row, col) => row.cells.find((c) => c.col === col);
function setCell(row, col, val, { formula } = {}) {
  let c = getCell(row, col);
  if (!c) { c = { col, attrs: '', f: null }; row.cells.push(c); }
  c.f = null; c.is = null; c.v = undefined; c.t = undefined;
  if (formula) { c.f = { attrs: '', text: formula }; return; }
  if (val === null || val === undefined || val === '') return;
  if (typeof val === 'number') c.v = String(val);
  else { c.is = `<is><t xml:space="preserve">${esc(val)}</t></is>`; }
}
const cloneRow = (row) => ({ attrs: row.attrs, cells: row.cells.map((c) => ({ ...c, f: c.f ? { ...c.f } : null })) });
function moveRow(row, dr) { // formulas shift as if the row were copy-pasted
  row.cells.forEach((c) => { if (c.f) c.f.text = shiftFormula(c.f.text, dr, 0); });
  return row;
}
const setHeight = (row, ht) => { row.attrs = row.attrs.replace(/\s*ht="[^"]*"/, '').replace(/\s*customHeight="[^"]*"/, '') + ` ht="${ht}" customHeight="1"`; };

// ---------- default manifest (describes the reference "Elite Home" layout) ----------
export const DEFAULT_MANIFEST = {
  version: 1,
  sheet: 'GANTT Chart', summarySheet: 'Phase Summary',
  header: { projectName: 'C3', kickoff: 'C4', statusDate: 'C5' },
  task: { firstRow: 7, protoRow: 8, lastRow: 18, totalRow: 20, noteCol: 'G' },
  columns: { phase: 'B', name: 'C', days: 'F', note: 'G', pStart: 'H', pEnd: 'I', pDur: 'J', aStart: 'K', aEnd: 'L', aDur: 'M', progress: 'N', status: 'O' },
  grid: { firstCol: 'S', lastCol: 'EN', weekCols: 7, headerRows: [3, 4, 5, 6] },
  summary: { firstRow: 6, protoRow: 7, lastRow: 8, overallRow: 9, noteRow: 11 },
  weekendMask: '0000110',
};

// ---------- EXPORT ----------
// data: { project:{name,kickoff,statusDate,note,weekend:[5,6]}, phases:[{name,subtitle,tasks:[{name,days,pStart,pEnd,aStart,aEnd,progress,pred(bool chained)}]}] }
export async function exportWithTemplate(templateBuf, data, manifest = DEFAULT_MANIFEST) {
  const zip = await JSZip.loadAsync(templateBuf);
  const wbXml = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const sheetPath = (name) => {
    const rid = new RegExp(`<sheet [^>]*name="${name}"[^>]*r:id="([^"]+)"`).exec(wbXml)?.[1];
    const tgt = new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*Target="([^"]+)"|<Relationship [^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels);
    return 'xl/' + (tgt[1] || tgt[2]).replace(/^\//, '').replace(/^xl\//, '');
  };
  const gPath = sheetPath(manifest.sheet);
  const S = parseSheet(await zip.file(gPath).async('string'));
  unshare(S);
  const M = manifest, T = M.task, C = M.columns;
  const mask = maskFromWeekend(data.project.weekend);
  const warnings = [];

  // header inputs
  const setSerial = (ref, iso) => { const [, col, r] = /([A-Z]+)(\d+)/.exec(ref); setCell(S.rows.get(Number(r)), col, iso ? toSerial(iso) : null); };
  const setText = (ref, t) => { const [, col, r] = /([A-Z]+)(\d+)/.exec(ref); setCell(S.rows.get(Number(r)), col, t); };
  setText(M.header.projectName, data.project.name);
  setSerial(M.header.kickoff, data.project.kickoff);
  setSerial(M.header.statusDate, data.project.statusDate);

  // flatten tasks
  const flat = []; const phaseSpans = [];
  data.phases.forEach((ph) => { const start = flat.length; ph.tasks.forEach((t) => flat.push({ ...t, phase: ph })); phaseSpans.push({ ph, a: T.firstRow + start, b: T.firstRow + flat.length - 1 }); });
  const n = flat.length;
  if (!n) throw new Error('Project has no tasks to export');
  const proto = S.rows.get(T.protoRow); const total = S.rows.get(T.totalRow);
  const kick = data.project.kickoff;
  const new1 = T.firstRow, newLast = T.firstRow + n - 1, newTotal = newLast + (T.totalRow - T.lastRow);

  // drop old task rows + total row
  for (let r = T.firstRow; r <= T.totalRow; r++) S.rows.delete(r);
  flat.forEach((t, i) => {
    const r = new1 + i;
    const row = moveRow(cloneRow(proto), r - T.protoRow);
    row.cells.forEach((c) => { if (c.col === 'B') { c.is = null; c.v = undefined; c.t = undefined; } });
    setCell(row, C.name, t.name);
    setCell(row, C.days, t.days);
    const prev = flat[i - 1];
    // planned dates: keep the template's chained formulas when the schedule really is sequential, else write fixed dates
    const chained = i === 0 ? t.pStart === kick : prev && t.pStart === workdayIntl(prev.pEnd, 1, data.project.weekend);
    if (i === 0 && chained) setCell(row, C.pStart, null, { formula: `$${M.header.kickoff[0]}$${M.header.kickoff.slice(1)}` });
    else if (chained) setCell(row, C.pStart, null, { formula: `WORKDAY.INTL(${C.pEnd}${r - 1},1,"${mask}")` });
    else { setCell(row, C.pStart, toSerial(t.pStart)); warnings.push(`Row ${r} "${t.name}": parallel/manual start written as a fixed date`); }
    const endOk = t.pEnd === workdayIntl(t.pStart, t.days - 1, data.project.weekend);
    if (endOk) setCell(row, C.pEnd, null, { formula: `WORKDAY.INTL(${C.pStart}${r},${C.days}${r}-1,"${mask}")` });
    else { setCell(row, C.pEnd, toSerial(t.pEnd)); warnings.push(`Row ${r} "${t.name}": end date differs from duration; written as fixed date`); }
    setCell(row, C.aStart, t.aStart ? toSerial(t.aStart) : null);
    setCell(row, C.aEnd, t.aEnd ? toSerial(t.aEnd) : null);
    setCell(row, C.progress, t.progress ? Number(t.progress) : null);
    // other formulas keep the template's text with the weekend mask replaced
    row.cells.forEach((c) => { if (c.f) c.f.text = c.f.text.replace(/"0000110"/g, `"${mask}"`); });
    const lines = Math.ceil((t.name || '').length / 62);
    setHeight(row, Math.max(31.5, lines * 15 + 3));
    S.rows.set(r, row);
  });
  // phase label + note cells
  phaseSpans.forEach(({ ph, a }) => {
    const label = ph.subtitle ? `${ph.name}\n${ph.subtitle}` : ph.name;
    setCell(S.rows.get(a), C.phase, label);
  });
  setCell(S.rows.get(new1), C.note, data.project.note || '');
  // total row
  const trow = moveRow(cloneRow(total), 0);
  trow.cells.forEach((c) => { if (c.f) c.f.text = c.f.text.replace(new RegExp(`([A-Z]+)${T.firstRow}:([A-Z]+)${T.lastRow}\\b`, 'g'), `$1${new1}:$2${newLast}`); });
  trow.cells.forEach((c) => { if (c.f) c.f.text = c.f.text.replace(new RegExp(`\\b([A-Z]+)${T.totalRow}\\b`, 'g'), `$1${newTotal}`); });
  S.rows.set(newTotal, trow);

  // merges
  const dropMerge = (ref) => { const [a, b] = ref.split(':'); const ra = Number(/\d+/.exec(a)[0]);
    return ra >= T.firstRow && ra <= T.totalRow && !(colNum(/[A-Z]+/.exec(a)[0]) > colNum(C.status)); };
  let merges = [...S.tail.matchAll(/<mergeCell ref="([^"]+)"\/>/g)].map((m) => m[1]).filter((r) => !dropMerge(r));
  for (let r = new1; r <= newLast; r++) merges.push(`C${r}:E${r}`);
  phaseSpans.forEach(({ a, b }) => { if (b > a) merges.push(`B${a}:B${b}`); });
  if (newLast > new1) merges.push(`G${new1}:G${newLast}`);
  merges.push(`B${newTotal}:E${newTotal}`);
  let tail = S.tail.replace(/<mergeCells[\s\S]*?<\/mergeCells>/, `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`);
  // conditional formatting ranges + x14 extension ranges
  tail = tail.replace(new RegExp(`(sqref="[A-Z]+)${T.firstRow}(:[A-Z]+)${T.lastRow}"`, 'g'), `$1${new1}$2${newLast}"`)
    .replace(new RegExp(`<xm:sqref>([A-Z]+)${T.firstRow}:([A-Z]+)${T.lastRow}</xm:sqref>`, 'g'), `<xm:sqref>$1${new1}:$2${newLast}</xm:sqref>`);
  // project calendar: Gantt bar CF assumes Sun–Thu; rewrite the weekday test from the weekend list
  const workTest = `OR(${[0, 1, 2, 3, 4, 5, 6].filter((d) => !data.project.weekend.includes(d)).map((d) => `WEEKDAY(S$5,1)=${d + 1}`).join(',')})`;
  tail = tail.replace(/WEEKDAY\(S\$5,1\)&lt;=5/g, workTest.replace(/</g, '&lt;'));
  S.tail = tail;

  // extend the day grid when the project is longer than the template's weeks
  const gridStart = colNum(M.grid.firstCol); let gridEnd = colNum(M.grid.lastCol);
  const projEnd = flat.reduce((m, t) => (t.pEnd > m ? t.pEnd : m), kick);
  const lastRealEnd = flat.reduce((m, t) => ((t.aEnd || '') > m ? t.aEnd : m), projEnd);
  const calStart = addDays(kick, -((new Date(kick + 'T00:00:00Z').getUTCDay())));
  const weeksNeeded = Math.ceil((Math.round((new Date(lastRealEnd) - new Date(calStart)) / 864e5) + 1) / 7);
  const weeksHave = (gridEnd - gridStart + 1) / M.grid.weekCols;
  let extended = 0;
  if (weeksNeeded > weeksHave) {
    const add = weeksNeeded - weeksHave; extended = add;
    S.tail = S.tail; const lastWeekFirst = gridEnd - M.grid.weekCols + 1;
    for (let w = 1; w <= add; w++) {
      const dc = w * M.grid.weekCols;
      for (const [r, row] of S.rows) {
        const src = row.cells.filter((c) => colNum(c.col) >= lastWeekFirst && colNum(c.col) <= gridEnd);
        src.forEach((c) => row.cells.push({ ...c, col: colLetter(colNum(c.col) + dc), f: c.f ? { attrs: '', text: shiftFormula(c.f.text, 0, dc) } : null }));
      }
      for (const hr of [3, 4]) merges.push(`${colLetter(lastWeekFirst + dc)}${hr}:${colLetter(lastWeekFirst + dc + M.grid.weekCols - 1)}${hr}`);
    }
    gridEnd += add * M.grid.weekCols;
    const endL = colLetter(gridEnd);
    S.tail = S.tail.replace(/<mergeCells[\s\S]*?<\/mergeCells>/, `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`)
      .replace(new RegExp(`${M.grid.firstCol}(\\d+):${M.grid.lastCol}(\\d+)`, 'g'), `${M.grid.firstCol}$1:${endL}$2`);
    S.head = S.head.replace(/<col min="19" max="\d+"/, `<col min="19" max="${gridEnd}"`)
      .replace(/<dimension ref="[^"]*"/, `<dimension ref="B2:${endL}${newTotal}"`);
  } else S.head = S.head.replace(/<dimension ref="[^"]*"/, (m) => m.replace(/[A-Z]+\d+"$/, `${M.grid.lastCol}${newTotal}"`));
  S.head = S.head.replace(/spans="2:\d+"/g, '');
  S.rows.forEach((row) => { row.attrs = row.attrs.replace(/\s*spans="[^"]*"/, ''); });
  zip.file(gPath, serialize(S));

  // ---- Phase Summary sheet + its chart ----
  if (M.summarySheet && wbXml.includes(`name="${M.summarySheet}"`)) {
    const sPath = sheetPath(M.summarySheet);
    const P = parseSheet(await zip.file(sPath).async('string'));
    unshare(P);
    const Z = M.summary; const pr = P.rows.get(Z.protoRow); const overall = P.rows.get(Z.overallRow); const note = P.rows.get(Z.noteRow);
    for (let r = Z.firstRow; r <= Z.noteRow; r++) P.rows.delete(r);
    const q = `'${M.sheet}'!`;
    phaseSpans.forEach(({ ph, a, b }, i) => {
      const r = Z.firstRow + i; const row = moveRow(cloneRow(pr), r - Z.protoRow);
      row.cells.forEach((c) => { if (c.f) c.f.text = c.f.text.replace(/'GANTT Chart'!([A-Z]+)\d+:\1\d+/g, (m, col) => `${q}${col}${a}:${col}${b}`); });
      setCell(row, 'B', ph.subtitle ? `${ph.name} – ${ph.subtitle}` : ph.name);
      row.cells.forEach((c) => { if (c.f) c.f.text = c.f.text.replace(/"0000110"/g, `"${mask}"`); });
      P.rows.set(r, row);
    });
    const lastPhase = Z.firstRow + phaseSpans.length - 1; const newOverall = lastPhase + (Z.overallRow - Z.lastRow);
    const orow = moveRow(cloneRow(overall), newOverall - Z.overallRow);
    orow.cells.forEach((c) => { if (c.f) { c.f.text = c.f.text.replace(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[A-Z]+)${T.totalRow}\\b`, 'g'), `$1${newTotal}`).replace(/"0000110"/g, `"${mask}"`); } });
    P.rows.set(newOverall, orow);
    P.rows.set(newOverall + (Z.noteRow - Z.overallRow), moveRow(cloneRow(note), newOverall - Z.overallRow));
    P.tail = P.tail.replace(new RegExp(`sqref="([A-Z]+)${Z.firstRow}:([A-Z]+)${Z.overallRow}"`, 'g'), `sqref="$1${Z.firstRow}:$2${newOverall}"`);
    P.head = P.head.replace(/<dimension ref="[^"]*"/, `<dimension ref="B2:K${newOverall + 2}"`);
    P.rows.forEach((row) => { row.attrs = row.attrs.replace(/\s*spans="[^"]*"/, ''); });
    zip.file(sPath, serialize(P));
    const chartPath = Object.keys(zip.files).find((p) => /xl\/charts\/chart\d+\.xml$/.test(p));
    if (chartPath) {
      let cx = await zip.file(chartPath).async('string');
      cx = cx.replace(new RegExp(`(\\$[A-Z]\\$${Z.firstRow}:\\$[A-Z]\\$)${Z.lastRow}`, 'g'), `$1${lastPhase}`);
      cx = cx.replace(/<c:ptCount val="\d+"\/>/g, `<c:ptCount val="${phaseSpans.length}"/>`);
      zip.file(chartPath, cx);
    }
  }

  // cached values are stale: drop calcChain and force full recalculation when opened
  zip.remove('xl/calcChain.xml');
  const ct = await zip.file('[Content_Types].xml').async('string');
  zip.file('[Content_Types].xml', ct.replace(/<Override [^>]*calcChain[^>]*\/>/, ''));
  zip.file('xl/_rels/workbook.xml.rels', rels.replace(/<Relationship [^>]*calcChain[^>]*\/>/, ''));
  zip.file('xl/workbook.xml', wbXml.replace(/<calcPr[^>]*\/>/, '<calcPr calcId="191029" fullCalcOnLoad="1"/>'));
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer: buf, warnings, extendedWeeks: extended };
}

// ---------- IMPORT ----------
async function readWorkbook(buf) {
  const zip = await JSZip.loadAsync(buf);
  const wbXml = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const ssXml = zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '';
  const strings = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unesc([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const sheets = [...wbXml.matchAll(/<sheet ([^>]*?)\/>/g)].map((m) => {
    const name = unesc(/name="([^"]*)"/.exec(m[1])[1]); const rid = /r:id="([^"]*)"/.exec(m[1])[1];
    const t = new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*Target="([^"]+)"|<Relationship [^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels);
    return { name, hidden: /state="hidden"/.test(m[1]), path: 'xl/' + (t[1] || t[2]).replace(/^\//, '').replace(/^xl\//, '') };
  });
  return { zip, strings, sheets };
}
async function sheetCells(wb, sheet) {
  const S = parseSheet(await wb.zip.file(sheet.path).async('string'));
  const cells = {}; const merges = [...S.tail.matchAll(/<mergeCell ref="([^"]+)"\/>/g)].map((m) => m[1]);
  for (const [r, row] of S.rows) for (const c of row.cells) {
    let v = c.v;
    if (c.is) v = unesc([...c.is.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
    else if (c.t === 's') v = wb.strings[Number(v)];
    else if (c.t === 'str') v = unesc(v || '');
    else if (v !== undefined && v !== '') v = Number(v);
    if (v !== undefined && v !== '') cells[`${c.col}${r}`] = v;
  }
  return { cells, merges, maxRow: Math.max(...S.rows.keys()) };
}
export async function listSheets(buf) { const wb = await readWorkbook(buf); return wb.sheets.map((s) => ({ name: s.name, hidden: s.hidden })); }

// Guess which column holds which field from the header row text.
export function autoMap(cells, headerRow) {
  const pats = { name: /milestone|task|activit/i, days: /working days|^timeline/i, pStart: /planned\s*start/i, pEnd: /planned\s*end/i,
    aStart: /actual\s*start/i, aEnd: /actual\s*end/i, progress: /progress/i, status: /status/i, note: /^note/i, phase: /^phase/i };
  const map = {};
  for (const [ref, v] of Object.entries(cells)) {
    const [, col, r] = /([A-Z]+)(\d+)/.exec(ref); if (Number(r) !== headerRow || typeof v !== 'string') continue;
    for (const [k, re] of Object.entries(pats)) if (!map[k] && re.test(v.replace(/\n/g, ' ').trim())) map[k] = col;
  }
  return map;
}
export const FIELDS = ['phase', 'name', 'days', 'pStart', 'pEnd', 'aStart', 'aEnd', 'progress', 'status', 'note'];

export async function previewImport(buf, { sheet, headerRow, firstRow, map } = {}) {
  const wb = await readWorkbook(buf);
  const sh = wb.sheets.find((s) => s.name === sheet) || wb.sheets.find((s) => !s.hidden) || wb.sheets[0];
  const { cells, merges, maxRow } = await sheetCells(wb, sh);
  // header row detection: first row containing "START" and "END" labels
  let hr = headerRow;
  if (!hr) for (let r = 1; r <= 30 && !hr; r++) { const t = Object.entries(cells).filter(([k]) => k.endsWith(String(r)) && /^[A-Z]+\d+$/.test(k) && Number(/\d+/.exec(k)[0]) === r).map(([, v]) => String(v)).join(' '); if (/planned\s*start/i.test(t.replace(/\n/g, ' '))) hr = r; }
  hr = hr || 6;
  const m = map && Object.keys(map).length ? map : autoMap(cells, hr);
  const fr = firstRow || hr + 1;
  const issues = []; const rows = [];
  const get = (col, r) => (col ? cells[`${col}${r}`] : undefined);
  const dateOf = (v) => (typeof v === 'number' ? fromSerial(v) : v ? (parseISO(String(v)) || null) : null);
  let phase = null; let lastDataRow = fr - 1;
  const projectName = cells['C3'] && typeof cells['C3'] === 'string' ? cells['C3'] : null;
  for (let r = fr; r <= maxRow; r++) {
    const name = get(m.name, r); const label = get(m.phase, r);
    if (typeof name !== 'string' || !name.trim()) { if (label && String(label).startsWith('OVERALL')) break; continue; }
    if (/^OVERALL/i.test(String(label || ''))) break;
    if (label && typeof label === 'string') { const [n1, ...rest] = label.split('\n'); phase = { name: n1.trim(), subtitle: rest.join(' ').trim() }; }
    const days = Number(get(m.days, r) || 0);
    const row = { row: r, phase: phase ? { ...phase } : { name: 'Phase 1', subtitle: '' }, name: name.trim(), days: days || null,
      pStart: dateOf(get(m.pStart, r)), pEnd: dateOf(get(m.pEnd, r)), aStart: dateOf(get(m.aStart, r)), aEnd: dateOf(get(m.aEnd, r)),
      progress: Number(get(m.progress, r) || 0), status: get(m.status, r) || null, issues: [] };
    if (!row.days && row.pStart && row.pEnd) row.issues.push('Duration missing: will be derived from dates');
    if (!row.days && !(row.pStart && row.pEnd)) row.issues.push('Missing duration and planned dates');
    if (row.pStart && row.pEnd && row.pEnd < row.pStart) row.issues.push('Planned end is before planned start');
    if (row.aStart && row.aEnd && row.aEnd < row.aStart) row.issues.push('Actual end is before actual start');
    if (row.progress < 0 || row.progress > 1) row.issues.push('Progress must be between 0 and 1');
    row.issues.forEach((i) => issues.push({ row: r, message: i }));
    rows.push(row); lastDataRow = r;
  }
  const noteRef = m.note ? `${m.note}${fr}` : null;
  const kickoff = dateOf(cells['C4']); const statusDate = dateOf(cells['C5']);
  return { sheets: wb.sheets.map((s) => ({ name: s.name, hidden: s.hidden })), sheet: sh.name, headerRow: hr, firstRow: fr, lastRow: lastDataRow, map: m,
    projectName, kickoff, statusDate, note: noteRef && typeof cells[noteRef] === 'string' ? cells[noteRef] : '', rows, issues };
}
