import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.js';
import { DEFAULT_MAX_SIZE_MB, openStore } from './db.js';

const { ADMIN_PASSWORD, PORT = '3000', DATA_DIR = 'data' } = process.env;
const maxSizeMb = Number(process.env.MAX_DB_SIZE_MB || DEFAULT_MAX_SIZE_MB);

if (!ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD environment variable must be set.');
  process.exit(1);
}

if (!Number.isSafeInteger(maxSizeMb) || maxSizeMb < 1) {
  console.error('MAX_DB_SIZE_MB must be a whole number of at least 1.');
  process.exit(1);
}

mkdirSync(DATA_DIR, { recursive: true });
const store = openStore(join(DATA_DIR, 'votes.db'), { maxSizeMb });
const server = createApp({ adminPassword: ADMIN_PASSWORD, store }).listen(Number(PORT), (error) => {
  if (error) throw error;
  console.log(`Listening on port ${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
    server.closeAllConnections();
  });
}
