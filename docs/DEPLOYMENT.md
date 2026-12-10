# Deployment, backups and operations

The portal is a single Node.js process that serves both the API and the built React app. Data is one SQLite database file plus an `uploads/` folder, both under `DATA_DIR`. Every host therefore needs three things:

1. **Persistent storage** mounted at `DATA_DIR` (default `/data` in the container). Without it, data is lost on every deploy.
2. **HTTPS** in front of the app. Session cookies are HTTPS-only in production.
3. **LibreOffice** for PDF output. It is already included in the Docker image.

Run **one instance** only. SQLite is a single-writer database; one instance comfortably serves an agency-sized team. If you later need several instances, move to PostgreSQL (the schema is plain SQL; see the handoff notes).

---

## Option A — Render (managed, simplest)

1. Push this folder to a Git repository (GitHub/GitLab).
2. In Render: **New → Blueprint**, then pick the repository. `render.yaml` creates:
   - a Docker web service with health check `/api/health`
   - a **5 GB persistent disk** at `/data` (needs a paid instance type)
   - a generated `SESSION_SECRET`
3. Fill in `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `PUBLIC_URL` when prompted, then deploy.
4. Add your domain (e.g. `projects.trendlix.com`) under **Settings → Custom Domains**. Render issues the HTTPS certificate. Update `PUBLIC_URL` to match.
5. Sign in and change the admin password.

Render takes daily snapshots of persistent disks. Also run the app's own backup (below) for off-site copies.

## Option B — Any VPS with Docker (e.g. Hetzner, DigitalOcean, AWS Lightsail)

```bash
git clone <repo> trendlix-portal && cd trendlix-portal
cp .env.example .env && nano .env          # set SESSION_SECRET (openssl rand -hex 32), ADMIN_*, PUBLIC_URL
docker compose up -d --build               # app on 127.0.0.1:3000, data in the named volume "trendlix-data"
```

Put HTTPS in front with Caddy, which gets certificates automatically:

```
# /etc/caddy/Caddyfile
projects.trendlix.com {
    reverse_proxy 127.0.0.1:3000
    request_body { max_size 30MB }
}
```

To keep port 3000 private, change the compose port line to `"127.0.0.1:3000:3000"`.

## Option C — Fly.io / Railway

Both run the Dockerfile as-is. Create a volume and mount it at `/data`, set the same environment variables, and point the health check at `/api/health`. Run a single machine/replica.

## Without Docker

Install Node ≥ 22.13 and LibreOffice (`apt install libreoffice-calc-nogui libreoffice-writer-nogui fonts-crosextra-carlito`), then:

```bash
cd client && npm install && npm run build
cd ../server && npm install --omit=dev
NODE_ENV=production DATA_DIR=/var/lib/trendlix SESSION_SECRET=… PUBLIC_URL=https://… node index.js
```

Run it under systemd or pm2 with `Restart=always`.

---

## Backups

`server/scripts/backup.js` makes a **consistent snapshot while the app is running**. It uses SQLite `VACUUM INTO`, copies `uploads/`, and deletes backups older than `KEEP_DAYS`.

```bash
# inside the container (compose maps ./backups on the host to /backups)
docker compose exec portal sh -c 'BACKUP_DIR=/backups KEEP_DAYS=30 node scripts/backup.js'
```

**Nightly on the VPS** (host crontab, 02:15):

```
15 2 * * * cd /opt/trendlix-portal && docker compose exec -T portal sh -c 'BACKUP_DIR=/backups KEEP_DAYS=30 node scripts/backup.js' >> backups/backup.log 2>&1
```

**Off-site copy.** Sync `./backups` to object storage daily, e.g. `rclone sync backups remote:trendlix-backups`. A backup that lives on the same disk as the data does not protect against losing that disk.

**On Render:** add a Render Cron Job with the same image and disk, running `node scripts/backup.js` with `BACKUP_DIR=/data/backups`, then copy off-site from there. Render's disk snapshots are a second layer.

### Restore

1. Stop the app.
2. Copy `trendlix.db` and the `uploads/` folder from the chosen backup into `DATA_DIR`. Delete any `trendlix.db-wal` / `trendlix.db-shm` files left there.
3. Start the app.

Test a restore on a spare machine once a quarter.

---

## Upgrades

1. Run a backup.
2. `git pull && docker compose up -d --build`, or redeploy on Render.

Schema changes are applied automatically at start-up (`CREATE … IF NOT EXISTS`). The app never deletes data on upgrade.

## Security checklist

- [ ] `SESSION_SECRET` is long and random, and kept out of Git.
- [ ] The admin password was changed after first login. Every staff member has their own account.
- [ ] HTTPS only. The app sends `Secure`, `HttpOnly`, `SameSite=Lax` cookies, a strict Content-Security-Policy, `X-Frame-Options: DENY` and `noindex`.
- [ ] Client links: share only the views you intend. Set expiry dates for temporary access. Revoke links when an engagement ends.
- [ ] Nightly backups with an off-site copy, and a restore has been tested.
- [ ] Former staff are deactivated in User Management. Their sessions stop working immediately.

## Monitoring

- `GET /api/health` returns `{"ok":true}` when the app and database respond.
- Logs go to stdout/stderr (`docker compose logs -f`). Server errors are logged with stack traces. Clients only ever see a generic message.
