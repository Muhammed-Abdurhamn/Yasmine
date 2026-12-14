# Trendlix Project Portal

Internal project-management and client-reporting web app for Trendlix. It covers multiple clients and projects, phases → milestones/tasks, an interactive Gantt chart, a monitoring dashboard, read-only client portal links, Excel import/export that keeps the original workbook design, Meeting Minutes with draft/final/revision history and Word/PDF output, private Notes & To-Dos, and dark and light themes.

**Stack:** React 19 + Vite (client) · Node.js ≥ 22.13 with no web framework (server) · PostgreSQL (Neon in production; PGlite for local development and tests) · LibreOffice for PDF output.
**Runtime dependencies:** `jszip` (server); `react` and `react-dom` (client).

---

## 1. What's included

| Area | Highlights |
|---|---|
| **Dashboard** | KPI tiles, overall-progress ring, projects by health, upcoming milestones, recent projects, quick access, tasks needing attention, deadlines. Filters by client, project, PM, status and dates. |
| **Clients** | Profiles, projects per client, meeting history, archive/restore. |
| **Projects** | Create, edit, archive, duplicate (independent copy, dates shifted to a new kick-off), reusable templates, Excel import wizard with column mapping. |
| **Phases & tasks** | Folders → phases → tasks and subtasks: reorder, move between phases, duplicate. Planned dates are calculated from working days, holidays and dependencies (FS/SS/FF + lag). Editing a date pushes dependent tasks later; dependency loops are rejected. Responsible party can be Trendlix, Client, Third party (with name and type) or Joint. |
| **Timeline & Gantt** | Day/week/month views, collapsible phases, planned bar + actual fill + planned-progress tick, milestones, dependency lines (third-party dashed), today line, tooltips, filters, drag to reschedule. |
| **Monitoring** | Status (configurable) and health (calculated: on track / at risk / delayed…) are kept separate. Overdue detection and an alerts bell. |
| **Client portal** | One secret link per project, multiple links allowed. Nothing is shown unless switched on (deny by default). Links can be revoked, regenerated or set to expire. Strictly read-only. Same dark/light theme. |
| **Approvals** | PMs record approvals received outside the system (email, meeting, phone, signed document…). Each record can optionally be shown to the client. |
| **Excel** | Import an existing timeline workbook; export through the original workbook (formulas, conditional-format Gantt, merged cells, hidden *Phase Summary* sheet and chart, logo, print setup preserved). PDF export too. |
| **Meeting Minutes** | Grouped by client or listed by date; rich-text editor (headings, bold/italic/underline/strike, lists, tables, alignment); structured attendees, agenda, decisions, action items and notes; attachments (upload, rename, download, delete); draft autosave; **Finalize**; **Rewrite finalized MoM** vs **Create new revision**; full revision history; Word/PDF download of any revision in the Trendlix house format (logo, date, “‹Client› Minutes of Meeting “N””, Attendees, Key points discussed), with a replaceable Word template. Finalized minutes can never be deleted or overwritten. |
| **Notes & To-Dos** | Private to each user — no role, including Super Admin, can see another user's records (enforced on the server and with DB triggers). Notes have list and sticky-note views, priorities, categories, colours, pinning, links, attachments and **interactive checklists** that save automatically. To-dos have due dates, priorities and pending/completed/overdue/upcoming filters. General or per-project, with a "My notes & to-dos" tab on every project. Never included in portal links, reports or exports. |
| **Client layer (v1.4)** | Milestones, deliverables and client actions with original / agreed / actual dates and full date history; manual published progress; approval workflow (draft → approval → publish now or scheduled); client updates screen with before/after preview; portal shows only published values and the department, never people or tasks; minutes shared with the client only after approval. |
| **Collaboration (v1.4)** | Comments with @mentions, checklists, multiple assignees, task types, recurring tasks, activity history; in-app notifications and Inbox; direct, group and project messages. Roles: Super Admin, Project Manager (optional approver right), Team Member, Internal Viewer, Guest. |
| **Views (v1.4)** | List, Board, Calendar, Gantt, Timeline lanes, Workload, Team, Activity. |
| **Reports** | Delivery commitments report (original vs agreed vs actual, Excel). Portfolio report with filters (client, PM, status, health, dates) → Excel or PDF; per-project Excel/PDF in the original design. |
| **Admin** | Users and roles; statuses per scope (name, colour, category, order, default); working calendars with holidays; health thresholds; Excel and Word template management. |
| **UX** | Global search (Ctrl/⌘ K), dark mode (brand palette, default) and light mode, responsive layout down to phone width. |

## 2. Run it locally

```bash
# 1) API  (terminal 1)
cd server
npm install
SESSION_SECRET=dev-only-secret ADMIN_EMAIL=you@trendlix.com ADMIN_PASSWORD='ChangeMe!2026' npm run dev     # http://localhost:3000

# 2) Client with hot reload (terminal 2) — proxies /api to :3000
cd client
npm install
npm run dev                                                                                               # http://localhost:5173
```
Or build the client once (`cd client && npm run build`): the server then serves the built app at **http://localhost:3000** on its own.

If `ADMIN_EMAIL`/`ADMIN_PASSWORD` are not set, the first account is `admin@trendlix.local` / `ChangeMe!2026`. **Change it on first login** (user menu → Change password).

## 3. Tests

```bash
cd server && npm test          # 21 end-to-end tests over real HTTP (PDF assertions need LibreOffice `soffice` on PATH)
```
They cover: auth, roles and permission boundaries, Excel import/export fidelity, planned vs actual progress, dependency cascade and cycle rejection, duplication independence, statuses, portal deny-by-default and allow-list, link revoke/regenerate/expiry, meeting-minutes draft → finalize → rewrite/revision history, Word/PDF output with a custom template, dashboard/report filters, portfolio export, approvals visibility, global search permissions, Notes & To-Dos privacy (including against Super Admin, the portal, reports and search), concurrent writes (including a double-finalize race), and a 300-task project for speed.

## 4. Configuration

| Variable | Required | Purpose |
|---|---|---|
| `SESSION_SECRET` | **yes in production** | ≥ 32 random characters (`openssl rand -hex 32`). The app refuses to start in production without it. Changing it signs everyone out. |
| `NODE_ENV` | recommended | `production` turns on HTTPS-only cookies and the secret check. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | first start | Creates the first Super Admin, only when the database is empty. |
| `PUBLIC_URL` | recommended | Public address used to build client links, e.g. `https://projects.trendlix.com`. |
| `DATA_DIR` | recommended | Where the database and uploads live. **Must be on persistent storage.** Default `./data`. |
| `DB_FILE` | optional | Database path (default `$DATA_DIR/trendlix.db`). |
| `ALLOWED_ORIGINS` | optional | Extra origins allowed to make changes (CSRF origin check). Usually empty. |
| `SOFFICE_BIN` | optional | LibreOffice binary for PDF output (default `soffice`). |
| `CLIENT_DIST` | optional | Folder of the built client (default `../client/dist`). |
| `PORT` | optional | Default `3000`. |
| `COOKIE_SECURE` | optional | `false` only for testing over plain HTTP on a local network. |
| `STORAGE_DRIVER` | optional | `db` (default: files in the database), `disk` (+ `STORAGE_DIR`) or `s3` (+ `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, optional `S3_ENDPOINT` for R2/MinIO/Spaces). Existing files keep working after a switch. |
| `CRON_SECRET` | recommended on Vercel | Protects `/api/jobs/run` (Vercel Cron sends it as a Bearer token). |
| `JOBS_DISABLED` | optional | `1` stops the once-a-minute background job loop in the Node process. |

## 5. Deploy

**Vercel (current setup): see [docs/VERCEL.md](docs/VERCEL.md).** Postgres on Neon, PDF via ConvertAPI.

Other hosts:

See **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**. Short version: one Docker container (`Dockerfile`) with a persistent disk mounted at `/data`, behind HTTPS. A Render blueprint (`render.yaml`) and `docker-compose.yml` are included.

## 6. Project layout

```
Dockerfile · docker-compose.yml · render.yaml · .env.example
docs/DEPLOYMENT.md        hosting, HTTPS, backups/restore, upgrades
docs/HANDOFF.md           decisions, assumptions, open questions, roadmap
server/
  index.js                entry; serves client/dist
  lib/  db.js auth.js http.js schedule.js service.js xlsxTemplate.js mom.js reportXlsx.js
  routes/ core.js projects.js meetings.js notes.js
  scripts/backup.js       consistent online backup (DB snapshot + uploads, with retention)
  data/default-template.xlsx   the reference workbook = default Excel export template
  test/api.test.js
client/
  src/ App.jsx ui.jsx api.js Gantt.jsx Editor.jsx styles.css (design tokens: dark + light)
  src/pages/ Dashboard Clients Projects ProjectDetail GanttPage Meetings Notes Reports Admin Portal
```

## 7. Theming

All colours are CSS variables at the top of `client/src/styles.css`: one block for dark mode (brand palette) and one for light mode. Changing a token there changes it on every screen, including the client portal. Each user's theme choice is remembered per browser; dark is the default.
