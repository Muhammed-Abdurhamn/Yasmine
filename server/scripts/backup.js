// Consistent online backup: SQLite snapshot (VACUUM INTO — safe while the app is running) + a copy of the uploads folder.
// Usage: BACKUP_DIR=/backups KEEP_DAYS=30 node scripts/backup.js     (run from the server folder, same DATA_DIR/DB_FILE as the app)
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'trendlix.db');
const OUT = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups');
const KEEP_DAYS = Number(process.env.KEEP_DAYS || 30);
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const dest = path.join(OUT, `trendlix-${stamp}`);
fs.mkdirSync(dest, { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec(`VACUUM INTO '${path.join(dest, 'trendlix.db').replace(/'/g, "''")}'`); db.close();
const up = path.join(DATA_DIR, 'uploads'); if (fs.existsSync(up)) fs.cpSync(up, path.join(dest, 'uploads'), { recursive: true });
fs.writeFileSync(path.join(dest, 'README.txt'), `Trendlix Project Portal backup ${stamp}\nRestore: stop the app, copy trendlix.db and uploads/ into DATA_DIR, start the app.\n`);

for (const d of fs.readdirSync(OUT)) { // retention
  const full = path.join(OUT, d); if (!d.startsWith('trendlix-') || full === dest) continue;
  if (Date.now() - fs.statSync(full).mtimeMs > KEEP_DAYS * 864e5) fs.rmSync(full, { recursive: true, force: true });
}
console.log(`Backup written to ${dest}`);
