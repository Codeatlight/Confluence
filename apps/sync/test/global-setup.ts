import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TestProject } from 'vitest/node';

// @ts-expect-error -- plain JavaScript helper shared with the dev script
import { freePort, startLocalPostgres } from '../../../scripts/local-db.mjs';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/** One throwaway PostgreSQL for the whole test run, deleted afterwards. */
export default async function setup(project: TestProject) {
  const folder = await mkdtemp(join(tmpdir(), 'confluence-test-'));
  const db = await startLocalPostgres({ dataDir: join(folder, 'pg'), port: await freePort(), persistent: false });
  project.provide('databaseUrl', db.url);
  return async () => {
    await db.stop();
    // Stopping deletes only the data folder, so remove the folder made for it too.
    await rm(folder, { recursive: true, force: true });
  };
}
