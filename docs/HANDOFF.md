# Trendlix Project Portal — Handoff notes (v1.1)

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

Client hub link · Arabic/RTL layout · e-mail notifications/digests · SSO (Google/Microsoft) · PostgreSQL migration for multi-instance hosting · per-task comments (internal) · resource/capacity view · cached values in exported formulas · TipTap editor. Excluded by the brief: system-wide activity history and project/report snapshots. Meeting Minutes keep their own revision history.
