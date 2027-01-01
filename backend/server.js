import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addSamples, createApp, openStore } from './app.js';

const { PORT = 5000, DB_PATH, ADMIN_USERNAME, ADMIN_PASSWORD, SESSION_SECRET, CORS_ORIGIN = 'http://localhost:5173', SAMPLE_DATA } = process.env;
const path = DB_PATH || fileURLToPath(new URL('./data/pharma.db', import.meta.url));
mkdirSync(dirname(path), { recursive: true });

const store = openStore(path);
if (ADMIN_USERNAME && ADMIN_PASSWORD) {
  if (ADMIN_PASSWORD.length < 10) throw new Error('ADMIN_PASSWORD needs at least 10 characters.');
  store.setPerson(ADMIN_USERNAME, ADMIN_PASSWORD);
} else console.warn('Set ADMIN_USERNAME and ADMIN_PASSWORD, or nobody new can sign in.');
if (SAMPLE_DATA === 'true') addSamples(store);

createApp({ store, secret: SESSION_SECRET || undefined, origins: CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean) })
  .listen(PORT, () => console.log(`Pharma Chain is running at http://localhost:${PORT}`));
