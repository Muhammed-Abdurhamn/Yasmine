// Pure scheduling logic. Dates are ISO strings (YYYY-MM-DD). Weekend = array of JS weekdays (0=Sun … 6=Sat).
export const DEFAULT_WEEKEND = [5, 6]; // Friday + Saturday
const MS = 864e5;
export const parseISO = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(new Date(s + 'T00:00:00Z')) ? s : null);
const d = (iso) => new Date(iso + 'T00:00:00Z');
const iso = (dt) => dt.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(d(s).getTime() + n * MS));
export const diffDays = (a, b) => Math.round((d(b) - d(a)) / MS);
export const toSerial = (s) => Math.round((d(s) - Date.UTC(1899, 11, 30)) / MS);
export const fromSerial = (n) => iso(new Date(Date.UTC(1899, 11, 30) + Math.round(n) * MS));
export const today = () => new Date().toISOString().slice(0, 10);

// WORKDAY.INTL weekend string is Monday→Sunday, "1" = non-working.
export const maskFromWeekend = (w = DEFAULT_WEEKEND) => [1, 2, 3, 4, 5, 6, 0].map((day) => (w.includes(day) ? '1' : '0')).join('');

export const isWorkday = (s, weekend = DEFAULT_WEEKEND, holidays = []) => !weekend.includes(d(s).getUTCDay()) && !holidays.includes(s);
export function workdayIntl(start, n, weekend = DEFAULT_WEEKEND, holidays = []) {
  let cur = start; const step = n < 0 ? -1 : 1; let left = Math.abs(n);
  while (left > 0) { cur = addDays(cur, step); if (isWorkday(cur, weekend, holidays)) left--; }
  return cur;
}
// Inclusive count of working days in [a, b]
export function networkdays(a, b, weekend = DEFAULT_WEEKEND, holidays = []) {
  if (b < a) return 0; let n = 0;
  for (let c = a; c <= b; c = addDays(c, 1)) if (isWorkday(c, weekend, holidays)) n++;
  return n;
}
// First working day on or after `s`
export const nextWorkday = (s, weekend, holidays) => { let c = s; while (!isWorkday(c, weekend, holidays)) c = addDays(c, 1); return c; };

// Planned progress = share of planned working days that have elapsed by the status date (time-based, never "work done").
export function plannedProgress(t, statusDate, cal = {}) {
  if (!t.planned_start || !t.planned_end) return 0;
  if (statusDate < t.planned_start) return 0;
  if (statusDate >= t.planned_end) return 1;
  const total = networkdays(t.planned_start, t.planned_end, cal.weekend, cal.holidays) || 1;
  return Math.min(1, networkdays(t.planned_start, statusDate, cal.weekend, cal.holidays) / total);
}
// Actual progress is recorded by the PM (0–1). A task flagged complete counts as 1.
export const actualProgress = (t) => (t.actual_end && !t.actual_progress ? 1 : Math.max(0, Math.min(1, Number(t.actual_progress) || 0)));

// Roll-up of actual (work done) and planned (time elapsed) progress, weighted by each task's weight or its working days.
// Cancelled tasks are left out. Undated tasks still count towards actual progress (weight 1), so completing them always moves the bar.
const weight = (t, cal) => Number(t.weight) || (t.planned_start && t.planned_end ? networkdays(t.planned_start, t.planned_end, cal.weekend, cal.holidays) : 0) || 1;
export function rollup(tasks, statusDate, cal = {}) {
  const live = tasks.filter((t) => t.category !== 'cancelled'); const dated = live.filter((t) => t.planned_start && t.planned_end);
  if (!live.length) return { planned: 0, actual: 0, start: null, end: null, aStart: null, aEnd: null };
  const sum = (arr, f) => arr.reduce((s, t) => s + f(t), 0);
  const wAll = sum(live, (t) => weight(t, cal)); const wDated = sum(dated, (t) => weight(t, cal));
  const planned = wDated ? sum(dated, (t) => weight(t, cal) * (t.planned_progress ?? plannedProgress(t, statusDate, cal))) / wDated : 0;
  const actual = sum(live, (t) => weight(t, cal) * actualProgress(t)) / wAll;
  const starts = live.map((t) => t.actual_start).filter(Boolean).sort();
  const allEnded = live.every((t) => t.actual_end);
  return { planned, actual, start: dated.map((t) => t.planned_start).sort()[0] || null, end: dated.map((t) => t.planned_end).sort().pop() || null,
    aStart: starts[0] || null, aEnd: allEnded ? live.map((t) => t.actual_end).sort().pop() : null };
}

export const DEFAULT_THRESHOLDS = { atRisk: 0.1, delayed: 0.25 };
// Health is computed, separate from the PM-set configurable status.
//   completed → on_hold → delayed (overdue, or far behind plan) → at_risk (behind plan / late start) → on_track / not_started
export function health({ planned, actual, start, end, aStart, category }, statusDate, th = DEFAULT_THRESHOLDS) {
  if (category === 'done' || actual >= 1) return 'completed';
  if (category === 'on_hold') return 'on_hold';
  if (category === 'cancelled') return 'cancelled';
  if (!end) return 'not_started';
  if (statusDate > end) return 'delayed';
  const gap = planned - actual;
  if (gap >= th.delayed) return 'delayed';
  if (gap >= th.atRisk || (!aStart && start && statusDate > start)) return 'at_risk';
  if (!aStart && actual === 0) return statusDate < start ? 'not_started' : 'on_track';
  return 'on_track';
}

// Push successors later when a predecessor finishes later than they allow. Never pulls dates earlier.
// tasks: [{id, planned_start, planned_end, duration}], deps: [{predecessor_id, successor_id, type, lag}]
export function cascade(tasks, deps, cal = {}) {
  const byId = new Map(tasks.map((t) => [t.id, t])); const changed = new Set();
  const succ = new Map(); deps.forEach((e) => { if (!succ.has(e.predecessor_id)) succ.set(e.predecessor_id, []); succ.get(e.predecessor_id).push(e); });
  const indeg = new Map(tasks.map((t) => [t.id, 0])); deps.forEach((e) => indeg.set(e.successor_id, (indeg.get(e.successor_id) || 0) + 1));
  const q = [...indeg].filter(([, n]) => n === 0).map(([id]) => id); let seen = 0;
  while (q.length) {
    const id = q.shift(); seen++; const p = byId.get(id);
    for (const e of succ.get(id) || []) {
      const s = byId.get(e.successor_id); if (!s || !p.planned_end) continue;
      const lag = Number(e.lag) || 0; const type = e.type || 'FS';
      let minStart = type === 'SS' ? workdayIntl(p.planned_start, lag, cal.weekend, cal.holidays)
        : type === 'FF' ? workdayIntl(workdayIntl(p.planned_end, lag, cal.weekend, cal.holidays), -(s.duration - 1), cal.weekend, cal.holidays)
        : workdayIntl(p.planned_end, 1 + lag, cal.weekend, cal.holidays);
      if (s.planned_start < minStart) {
        s.planned_start = minStart; s.planned_end = workdayIntl(minStart, Math.max(0, s.duration - 1), cal.weekend, cal.holidays); changed.add(s.id);
      }
      indeg.set(e.successor_id, indeg.get(e.successor_id) - 1); if (indeg.get(e.successor_id) === 0) q.push(e.successor_id);
    }
  }
  return { changed: [...changed], cyclic: seen < tasks.length };
}
// Would adding pred→succ create a cycle?
export function wouldCycle(deps, pred, succ) {
  if (pred === succ) return true; const adj = new Map();
  deps.forEach((e) => { if (!adj.has(e.predecessor_id)) adj.set(e.predecessor_id, []); adj.get(e.predecessor_id).push(e.successor_id); });
  const stack = [succ]; const seen = new Set();
  while (stack.length) { const x = stack.pop(); if (x === pred) return true; if (seen.has(x)) continue; seen.add(x); (adj.get(x) || []).forEach((y) => stack.push(y)); }
  return false;
}
