// `npm run dev`: starts local PostgreSQL (unless DATABASE_URL is set), the sync server and the
// web app, with each one's output labelled. Ctrl+C stops all three.
//
//   --prod      serve the production build (`npm run build` first) instead of the dev servers;
//               the service worker, and so offline mode, only runs in a production build
//   --fresh-db  a throwaway database, deleted on exit (the end-to-end tests use this)
//
// Ports: WEB_PORT (3100), SYNC_PORT (3101), PG_PORT (54329).
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { startLocalPostgres } from './local-db.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const prod = process.argv.includes('--prod');
const fresh = process.argv.includes('--fresh-db');
const WEB_PORT = process.env.WEB_PORT ?? '3100';
const SYNC_PORT = process.env.SYNC_PORT ?? '3101';
const PG_PORT = Number(process.env.PG_PORT ?? 54329);

let db = null;
let databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  let dataDir = `${root}.local/postgres`;
  // A fresh clone has no .local folder yet (it is git-ignored).
  mkdirSync(`${root}.local`, { recursive: true });
  if (fresh) {
    // Throwaway folders left behind by a run that was killed are cleared first.
    for (const old of readdirSync(`${root}.local`, { withFileTypes: true }).filter((d) => d.name.startsWith('fresh-'))) {
      rmSync(`${root}.local/${old.name}`, { recursive: true, force: true });
    }
    dataDir = `${root}.local/fresh-${randomUUID().slice(0, 8)}`;
  }
  console.log(`[db]   starting local PostgreSQL on port ${PG_PORT}${fresh ? ' (throwaway)' : ' (data in .local/postgres)'}`);
  db = await startLocalPostgres({ dataDir, port: PG_PORT, persistent: !fresh });
  databaseUrl = db.url;
  console.log('[db]   ready');
}

const shared = {
  ...process.env,
  FORCE_COLOR: '1',
  DATABASE_URL: databaseUrl,
  // 127.0.0.1 is a separate origin with its own storage: open the same board on both addresses
  // to try two devices on one machine.
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS ?? `http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT}`,
  NEXT_PUBLIC_SYNC_URL: process.env.NEXT_PUBLIC_SYNC_URL ?? `http://localhost:${SYNC_PORT}`,
};

const children = [];
function run(tag, color, cwd, command, env) {
  // On Windows npm and npx are .cmd files, which only run through a shell; one fixed string is passed.
  const child = spawn(command, { cwd, shell: true, env: { ...shared, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const label = `\x1b[${color}m[${tag}]\x1b[0m `.padEnd(6);
  const forward = (stream, out) => {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) out.write(`${label} ${line}\n`);
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!stopping) {
      console.error(`${label} stopped (exit ${code}); stopping the rest`);
      void stop(code ?? 1);
    }
  });
  children.push(child);
}

run('sync', 36, `${root}apps/sync`, prod ? 'npm run start' : 'npm run dev', { PORT: SYNC_PORT });
run('web', 35, `${root}apps/web`, `npx next ${prod ? 'start' : 'dev'} --port ${WEB_PORT}`, {});
console.log(`\nOpen http://localhost:${WEB_PORT}${prod ? ' (production build)' : ''}\n`);

let stopping = false;
async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // On Windows the child is a shell; kill its whole tree so node and next don't linger.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  if (db) {
    await db.stop().catch(() => {});
    console.log('[db]   stopped');
  }
  process.exit(exitCode);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
