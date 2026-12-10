import path from 'node:path';
import fs from 'node:fs';
import { createServer } from './lib/http.js';
import { init, serializable } from './lib/db.js';
import { authenticate } from './routes/core.js';
import { CONFIG_ERROR } from './lib/auth.js';
import './routes/projects.js';
import './routes/meetings.js';
import './routes/notes.js';

await init();
const staticDir = path.resolve(process.env.CLIENT_DIST || '../client/dist');
const server = createServer({ authenticate, ready: init, atomic: serializable, configError: CONFIG_ERROR, staticDir: fs.existsSync(staticDir) ? staticDir : null, allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean) });
const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`Trendlix Project Portal API on :${port}`));
export { server };
