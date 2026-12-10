# Deploy on Vercel

The portal runs on Vercel as a static site (the React app) plus one serverless function for the API (`api/index.js`).
Data and uploaded files are stored in **Postgres (Neon)**. No disk is needed.

## 1. Create the project

1. Push this folder to a GitHub repository (`.env` is excluded by `.gitignore`), or deploy it with the Vercel CLI.
2. In Vercel, choose **Add New → Project** and import the repository.
   - **Root Directory:** the repository root (where `vercel.json` is). Do **not** choose `client` or `server`.
   - **Framework preset:** Other. The build, output and install settings are read from `vercel.json`.

## 2. Add the database

Go to Project → **Storage → Create Database → Neon (Postgres)** and connect it to the project.
This adds the `DATABASE_URL` variable automatically. Tables are created on the first request.

## 3. Environment variables (Project → Settings → Environment Variables, Production)

| Name | Value |
|---|---|
| `SESSION_SECRET` | a random 64-character value, e.g. `1c98cc34090c064eb6b3551acffca94b9bf33c1f903c5c2ce0c963091e0f19ec` |
| `ADMIN_EMAIL` | `y.tawfik@trendlix.com` |
| `ADMIN_PASSWORD` | the first admin password (change it after first login) |
| `ADMIN_NAME` | `Yasmine Tawfik` |
| `PUBLIC_URL` | your address, e.g. `https://projects.trendlix.com` (used in client links) |
| `CONVERTAPI_TOKEN` | *optional* — API token from convertapi.com to enable PDF downloads |

## 4. Deploy

Deploy (or **Redeploy** after adding variables), then open the site and sign in with the admin email and password.
If something is missing, the login screen shows a clear message, e.g. *"Database not configured…"* or *"set the SESSION_SECRET…"*.

## Good to know

- **PDF:** without `CONVERTAPI_TOKEN`, the PDF buttons are hidden and Word and Excel downloads work as normal.
- **Upload size:** files are limited to **4 MB** each, because Vercel caps request size at 4.5 MB.
- **Backups:** Neon keeps point-in-time history (restore to any moment in the retention window). For an extra copy, run `pg_dump "$DATABASE_URL" > backup.sql` from any computer.
- **Running locally:** run `npm install` and `npm install --prefix client`, then `npm --prefix server install && npm --prefix server run dev`, plus `npm --prefix client run dev`. Without `DATABASE_URL`, it uses a built-in local Postgres (PGlite).
