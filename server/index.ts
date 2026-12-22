import { resolve } from 'node:path';
import { openDatabase } from './db.js';
import { seedDemoData } from './seed.js';
import { createApp } from './app.js';
import { APP_CONFIG } from '../shared/config.js';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = resolve(process.env.DATA_DIR || './data');
const DB_PATH = resolve(DATA_DIR, 'pagirvu.db');
const UPLOAD_DIR = resolve(DATA_DIR, 'uploads');

const db = openDatabase(DB_PATH);
if (process.env.SEED_DEMO !== 'false') {
  seedDemoData(db);
}

const app = createApp(db, { uploadDir: UPLOAD_DIR, staticDir: resolve('./dist') });
app.listen(PORT, '0.0.0.0', () => {
  console.log(`${APP_CONFIG.name} (${APP_CONFIG.nameTa}) listening on http://localhost:${PORT}`);
});
