// Background jobs: a queue in the database + a runner.
//
// What runs here: scheduled publishing of client updates, due-date reminders, the daily digest of overdue work, recurring tasks.
// Who runs it (any of these, they are safe together — each job is claimed once):
//   • the app itself: the notification check every open browser makes once a minute also runs due jobs (no setup needed);
//   • Vercel Cron, calling GET /api/jobs/run with  Authorization: Bearer $CRON_SECRET  (see vercel.json / docs);
//   • on your own server, the Node process runs them every minute (server/index.js) — or point any cron at /api/jobs/run.
import { all, get, run, tx } from './db.js';

const handlers = new Map();
/** Register what a job kind does. Handlers receive the job payload and must be safe to run twice (retries). */
export const onJob = (kind, fn) => handlers.set(kind, fn);
const nowIso = () => new Date().toISOString();

/** Queue a job. `dedupe` makes it unique (a second enqueue with the same key is ignored). */
export async function enqueue(kind, payload = {}, { runAt, dedupe } = {}) {
  const r = await get(`INSERT INTO jobs(kind,payload,run_at,dedupe) VALUES(?,?,?,?) ON CONFLICT(dedupe) DO NOTHING RETURNING id`, kind, JSON.stringify(payload), runAt || nowIso(), dedupe || null);
  return r?.id || null;
}
export async function cancelJobs(dedupe) { await run("UPDATE jobs SET state='cancelled', finished_at=? WHERE dedupe=? AND state='queued'", nowIso(), dedupe); }

/** Run jobs that are due. Returns a short report. */
export async function runDueJobs({ limit = 20 } = {}) {
  const now = nowIso(); const day = now.slice(0, 10);
  await enqueue('daily', { day }, { dedupe: `daily:${day}` }); // one daily pass per UTC day
  await run("UPDATE jobs SET state='queued' WHERE state='running' AND run_at < ?", new Date(Date.now() - 10 * 60e3).toISOString()); // stuck > 10 min → retry
  const claimed = await all(`UPDATE jobs SET state='running', attempts=attempts+1, run_at=? WHERE id IN (SELECT id FROM jobs WHERE state='queued' AND run_at<=? ORDER BY run_at, id LIMIT ?) RETURNING *`, now, now, limit);
  const report = { ran: 0, failed: 0 };
  for (const j of claimed) {
    const fn = handlers.get(j.kind);
    try {
      if (!fn) throw new Error(`No handler for job kind "${j.kind}"`);
      await tx(() => fn(JSON.parse(j.payload || '{}'), j));
      await run("UPDATE jobs SET state='done', finished_at=?, last_error=NULL WHERE id=?", nowIso(), j.id); report.ran++;
    } catch (e) {
      report.failed++; const retry = j.attempts < 5;
      await run('UPDATE jobs SET state=?, last_error=?, run_at=?, finished_at=? WHERE id=?', retry ? 'queued' : 'failed', String(e.message || e).slice(0, 500),
        new Date(Date.now() + 60e3 * 2 ** j.attempts).toISOString(), retry ? null : nowIso(), j.id);
    }
  }
  return report;
}
let lastTick = 0;
/** Cheap heartbeat: runs due jobs at most once a minute per server instance. */
export async function tick() { if (Date.now() - lastTick < 55e3) return null; lastTick = Date.now(); try { return await runDueJobs(); } catch (e) { console.error('jobs', e); return null; } }
export const jobStats = async () => (await all("SELECT state, COUNT(*)::int AS n FROM jobs GROUP BY state")).reduce((o, r) => ({ ...o, [r.state]: r.n }), {});
