// Starts a real PostgreSQL from npm (embedded-postgres), so local mode and the tests need no
// Docker and no database install.
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

import EmbeddedPostgres from 'embedded-postgres';

export const DATABASE_NAME = 'confluence';

/** A port nothing is listening on right now. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * @param {{ dataDir: string, port: number, persistent?: boolean, quiet?: boolean }} options
 *   persistent: keep the data folder after stop (local mode) or delete it (tests)
 * @returns {Promise<{ url: string, stop: () => Promise<void> }>}
 */
export async function startLocalPostgres({ dataDir, port, persistent = true, quiet = true }) {
  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent,
    onLog: quiet ? () => {} : console.log,
    onError: (message) => {
      if (!quiet) console.error(message);
    },
  });

  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    await postgres.initialise();
  }
  await postgres.start();
  try {
    await postgres.createDatabase(DATABASE_NAME);
  } catch (err) {
    if (!/already exists/i.test(String(err?.message ?? err))) throw err;
  }

  return {
    url: `postgres://postgres:postgres@127.0.0.1:${port}/${DATABASE_NAME}`,
    stop: () => postgres.stop(),
  };
}
