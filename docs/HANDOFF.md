# Trendlix Project Portal — Handoff notes (v1.5)

## v1.5 — My Tasks, per-project access, invitations (14 Dec 2026)

- **My Tasks** (sidebar): everything assigned to the signed-in person across all projects. Open / Overdue / Due this week / Completed, grouped by due date or by project, opens the task drawer in place. Super Admins and PMs can switch to any person's list (`/api/my-tasks?user_id=`).
- **Per-project access (ClickUp-style)** — project → **People** tab. Each member gets a level: *Assigned tasks only* · *View* · *Comment* · *Edit* · *Full*. The role caps the level (internal viewers: View; guests: up to Edit; team members and PMs: up to Full). A team member who is not added but has a task assigned gets *Assigned tasks only* automatically.
  - Assigned-only people receive only their tasks (and subtasks) from the server — never other tasks, members, activity, meetings, exports or client data — and can update their own tasks, add subtasks to them and comment.
  - Defaults when added: team member Edit, guest Comment, internal viewer View (same behaviour as v1.4 for existing members).
- **Invitations by link** — User Management → *Invite user*, or project → People → *Invite by e-mail*. You get a one-time link (copy, open in e-mail, or WhatsApp); the person chooses their name and password and is signed in. Links expire after 7 days; *New link* replaces the old one; for active users the same button makes a password-reset link. PMs can invite team members and guests into projects they manage; only Super Admins can set passwords for others. Only a hash of each link is stored. Automatic invitation e-mails can be added later — the API already returns the link to send.

Schema v5 migrates automatically. **38/38 API tests pass** (2 new: invitations; all five access levels including caps, search/dashboard/My Tasks filtering). Browser-checked: invite → accept → My Tasks → task drawer, assigned-only project view, People tab.


## v1.4 — client layer, collaboration and work views (14 Dec 2026)

Built from the architecture proposal (Claude Doc *Trendlix Project Portal – architecture proposal*) and Hazem's decisions on it. One database, two environments: everything clients see is published deliberately and never calculated live from internal data.

**Client layer (what the client sees)**
- **Milestones, deliverables and client actions** — project tab *Milestones & deliverables*. The client sees the department (UI/UX Design, Backend…), never the person or the tasks. Internal tasks are linked to each item (with "counts toward %"), which gives an internal reference %, a forecast date and warnings — never shown to the client.
- **Client dates** — original commitment, current agreed date, actual completion. Any date can be edited at any time; every change is kept in its history with the reason and who agreed it.
- **Published progress** — the overall % the client sees is set manually and published; internal progress never changes it. Phases in the portal no longer show live progress or health.
- **Approval workflow** — Draft → Waiting for approval → Approved (publish now or at a set time) → Published; or Changes requested; older published versions are archived. Approvers: Super Admins and PMs given *Can approve* (User Management); approvers can approve their own updates. Until an update is published the client keeps seeing the last published version.
- **Client updates screen** — project tab *Client updates*: before → after preview, approve / schedule / request changes / withdraw, "prepare updates for all" unpublished changes, *See what the client sees now*.
- **Sharing goes through approval** — written updates, files, approval records and meeting minutes marked for the client create a client update; minutes are **off by default** and appear only after *Share with client* is approved (Meetings → Share with client / hide).
- **Portal** — published milestones with their deliverables, *Needed from you* (client actions), approved minutes, published progress with its date.
- **Commitments report** — Reports → *Delivery commitments*: original vs agreed vs actual per milestone/deliverable, Early / On time / Late / Overdue / Open, on-time rate, Excel export. PMs and Super Admins only.

**Collaboration (in-app only — no e-mail, no live chat, no calls)**
- Task comments with replies, @mentions (type @ to pick a person) and edit/delete; checklists; activity history per task and per project.
- **Notifications** (bell + *Inbox* page): mentions, assignments, comments on your tasks, approval requests and decisions, due tomorrow / overdue, to-dos due today, client dates within 3 days.
- **Messages**: direct, group and project threads with unread counts; project threads only include people with access to the project.
- **Multiple assignees**, **task types** (Settings → Task types), **recurring tasks** (daily / weekly / monthly; completing one creates the next with shifted dates, assignees and a fresh checklist).

**Views** (project → Tasks): List · Board (by status or phase, drag to change) · Calendar (due dates or spans, client milestones ◆, drag to reschedule) · Gantt · Timeline (lanes by person / department / phase) · Workload (8 weeks, capacity per week) · Team · Activity. Filters: text, phase, person, type, subtasks.

**Roles**: Super Admin · Project Manager (+ optional approver right) · **Team Member** (works on tasks in projects they belong to or are assigned in; cannot edit the project, delete tasks or see the client layer) · Internal Viewer (read-only) · **Guest** (sees projects they are added to and can comment; never edits).

**Prepared for later**
- **Background jobs** — `jobs` table queue with retries and de-duplication. Runs every minute in the Node process (`JOBS_DISABLED=1` to turn off), opportunistically from the app's notification check, and from Vercel Cron (`/api/jobs/run`, daily in `vercel.json`; protect with `CRON_SECRET`). Settings → *Jobs & storage* shows the queue.
- **Storage adapter** — `STORAGE_DRIVER=db` (default, current behaviour) | `disk` (`STORAGE_DIR`) | `s3` (`S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, optional `S3_ENDPOINT` for R2 / MinIO / Spaces). Existing files keep working after switching. `POST /api/uploads/presign` gives direct browser uploads once S3 is configured.

**Dashboard** per the reference: KPI cards, progress donut, health bars, Upcoming Milestones, Recent Projects, Quick Access, *Waiting for your approval* (approvers), My To-Dos with All / Pending / Completed, My Notes as sticky cards.

Schema v4 migrates automatically (existing task owners become assignees, Super Admins become approvers, new client-view switches default on except tasks). Sample data now also loads milestones, deliverables, a client action, a date change with its reason, one published milestone, published progress, task types, a checklist and a comment. **36/36 API tests pass** (8 new: roles, mentions/notifications, assignees/types/recurrence, the full approval → scheduled publish → portal path, minutes sharing, commitments report, messages, jobs/storage). Browser-checked: all new tabs and views, drawer tabs, mention picker, team-member inbox, client portal, reports, settings.

**Next releases (agreed roadmap):** R4 — docs and whiteboards/mind maps; R5 — forms, automations, goals, time tracking. Not started.


## v1.3 — round-1 testing feedback (13 Dec 2026)

| # | Comment | What changed |
|---|---|---|
| 1 | Timeline / Gantt links did not open | Root cause: a task saved with a start date but no duration had no end date, which crashed the Gantt (“Invalid time value”) and blanked the app. Fixed at the source (a start date alone = a 1-day task; existing rows repaired on upgrade), the Gantt now tolerates missing dates, and every screen has an error boundary. The search result link to tasks (`/plan`) was also broken — fixed. All 94 in-app links crawled with no errors. |
| 2 | Contact email / phone validation | Inline validation on the client form and a new **Client contact person** on projects (prefilled from the client). Same rules enforced by the API (`server/lib/validate.js`): email name@domain.tld; phone 7–15 digits, optional +, spaces, dashes, brackets. |
| 3 | Custom fields + everything clickable | ClickUp-style custom fields (14 types: text, long text, number, money, %, date, dropdown, labels, checkbox, email, phone, link, people, rating), workspace-wide (Settings) or per project, shown as columns, edited in the task drawer, optional client visibility. Every task / phase / folder / project / client name now links to its page; tasks open in a side drawer (`#/projects/:id/structure?task=:id`). |
| 4 | Drag to reorder | Drag-and-drop by a grip handle: tasks (before another task, into a task as a subtask, onto a phase), phases (reorder, into/out of folders), folders. |
| 5 | View-only links not working | Links are now built from the address the PM is using (the old code used PUBLIC_URL or `http://host`, which breaks when PUBLIC_URL points to a domain that is not connected). Links can be copied again any time (token stored AES-GCM encrypted). Per-link visibility was deny-by-default, so new links looked empty — now the client view is set once per project with sensible defaults. |
| 6 | Tasks only + folders | Milestone type removed (existing milestones converted to tasks on upgrade). Subtasks (nested) and folders that group phases. |
| 7 | Owner vs department; client view per project | Departments (Settings → Departments, with an optional client-facing name). Owner is internal only; clients see the department. Client view tab: set once, edit any time, **Preview as client**. |
| 8 | MoM export | Empty fields are left out of the Word file (an action-item column appears only if filled; empty sections removed). Title = project name (client name for client-level meetings), numbered per project; file name follows. |
| 9 | Dashboard notes and to-dos | My To-Dos (quick add, tick off) and My Notes widgets. The original screenshot reference was not available — layout to be matched when it is re-shared. |
| 10 | Progress not updating + test data | Same root cause as #1: undated tasks were excluded from progress. Progress now counts every task, rolls subtasks into parents, excludes cancelled tasks. **Settings → Sample data** loads the Elite Home workbook with folders, subtasks, departments, custom fields, a meeting and to-dos. |

Schema v3 migrates automatically on the first request after deploy. 28/28 API tests pass. The architecture proposal for the brief (two environments, approval workflow, ClickUp roadmap) is a separate document for review — nothing from it is built yet.


To continue in a new chat, attach this repository zip, the brief (*Project_Management_Platform.docx*) and *Elite_Home_Project_updated_timeline.xlsx*, then say: "Continue the Trendlix Project Portal — read docs/HANDOFF.md first."

## Status

- **Built and tested.** The backend has 20/20 end-to-end tests passing. The frontend has been bundled and checked in Chrome, page by page, in dark and light mode and at phone width (390 px). The interactive flows tested in the browser were: search palette, note with checklist (autosave, list ↔ sticky sync), blank-note discard, to-dos, reopen → new revision → finalize, Word/PDF of a past revision, Gantt drag, approvals tab, and Internal-Viewer restrictions. No console errors or failed requests.
- **Stage 5:** Dockerfile, docker-compose, Render blueprint, `.env.example`, deployment/backup guide, backup script and health endpoint are in place. A clean-room production install and start was verified. **The Docker image itself was not built here** (no Docker daemon in the build sandbox), so build it once on the target host or in Render.

## Decisions and assumptions (confirm or change)

| # | Topic | What is implemented |
|---|---|---|
| 1 | Client links | One link per project; several links per project allowed. No client-hub link yet. |
| 2 | Status vs health | Configurable **status** (manual; admin sets name, colour, order and category) is separate from calculated **health**. Defaults: at risk when ≥ 10 points behind plan; delayed when ≥ 25 points behind or past the planned end. Thresholds are editable in Settings → Health rules. |
| 3 | Dependencies | FS/SS/FF + lag. Changing dates pushes successors later automatically, never earlier. Dependency loops are rejected. |
| 4 | Progress | Planned = elapsed working days ÷ planned working days. Actual = recorded by the PM; a "Done"-category status counts as 100%. Roll-ups are weighted by working days. |
| 5 | Imported status date | **Changed in v1.1:** an imported project measures progress as of *today* by default. The import wizard can opt in to the workbook's own status date. |
| 6 | MoM corrections | *Rewrite* = edit a copy; on finalize it becomes official and the old version is kept as "superseded". *New revision* = new draft; on finalize it becomes current and the old version stays "final". One open draft per meeting; finalized versions can never be deleted. |
| 7 | MoM template | **v1.1.1:** the built-in template reproduces Trendlix's own minutes format (from *AMF Minutes of Meeting 1*): logo top-left, date top-right as “November, 20, 2024”, centred bold “‹client code› Minutes of Meeting “N””, where N is the meeting's number for that client in date order. Then *Attendees:* bullets, *Key points Discussed:* (the rich-text minutes), and the optional Agenda, Decisions, Action Items and Additional Notes, which appear only when filled. Double page border, Calibri 11. Drafts, superseded and later revisions get a small note under the date. A replacement .docx can still be uploaded in Settings → Templates; `{{?key}}` makes a line conditional. |
| 8 | Notes privacy | Owner-only for every role, including Super Admin. There is no admin override, no sharing, and nothing in the portal, reports, exports or other users' search. Owner columns are protected by DB triggers. |
| 9 | Approvals | Recorded by PMs only; clients never approve in-app. Optionally shown in the portal: title, approver, date and method only. A link's "Approvals received" switch is off by default. |
| 10 | Theme | **Dark (default) + light**, chosen per user per browser. The dark palette follows the brief, with one deliberate deviation: **cards are `#141414`, not `#2e2929`**. `#2e2929` is a warm grey that is lighter than the brief's own hover (`#252525`) and secondary panel (`#1C1C1C`) colours, and it does not match the screenshot. To use the literal value, change `--card` in `client/src/styles.css`. |
| 11 | Database | SQLite (`node:sqlite`, WAL) on a persistent disk; single instance. The schema is portable to PostgreSQL. |
| 12 | Excel status column | Left as the template's own 4-label formula; custom status names are not written into it. |
| 13 | Arabic / RTL | Not implemented. Arabic *text* displays and exports fine (the PDF fonts include Noto); only right-to-left layout is missing. |

## Open questions for Trendlix

1. Is a **client hub link** needed (one link listing several projects for a client)?
2. Are the health thresholds (10 / 25 points) and automatic successor push right?
3. ~~Word MoM template~~ — done: the house format from the AMF minutes is now built in. Uses the client **code** (e.g. AMF) in the title, so set codes on client profiles.
4. Is **Arabic / RTL** layout needed for staff or the client portal?
5. Should **custom status names** appear in the Excel status column?
6. Is **SQLite on a persistent disk** acceptable, or is PostgreSQL/Supabase required?
7. Cards: keep `#141414` (matches the screenshot) or use the literal `#2e2929`?

## Known limits

- Parallel or manually started tasks are written to Excel as fixed dates rather than formulas; the export check lists them.
- Exported workbooks recalculate when opened; previewers that do not recalculate (some mobile viewers) may show blank formula cells.
- A heavily restructured client workbook needs its own template mapping (the default mapping matches the reference layout).
- The rich-text editor uses the browser's built-in editing engine (no dependency). For heavier editing needs, swap in TipTap later.

## Future enhancements (out of current scope)

Client hub link · Arabic/RTL layout · e-mail notifications/digests (web notifications only for now) · SSO (Google/Microsoft) · mind maps, whiteboards and shared docs (R4) · forms, automations, time tracking (R5) · cached values in exported formulas · TipTap editor. Excluded by the brief: system-wide activity history and project/report snapshots. Meeting Minutes keep their own revision history.
