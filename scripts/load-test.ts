// `npm run loadtest`: many devices on one board, measuring how long an edit takes to reach
// everyone else through the sync server.
//
// It starts a throwaway PostgreSQL and the sync server as a separate process (so the simulated
// devices don't share its CPU), signs up, makes one board, and opens CLIENTS devices on it.
// WRITERS of them add cards at RATE per second each for SECONDS; every other device records when
// each card arrives. All devices run in this one process, so they share one clock and the
// delay is measured exactly: from just before the edit to the moment another device has it.
// At the end it checks that every device, and a fresh one loading from the database, holds the
// same board.
//
//   npm run loadtest -- --clients 100 --writers 20 --rate 2 --seconds 30
//   npm run loadtest -- --url https://your-sync.onrender.com --origin https://your-app.vercel.app
//
// With --url it uses a running server instead (it creates one account and one board there).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { MESSAGE_ACCESS, MESSAGE_SAVED, addCard, initBoard, readBoard } from '@confluence/board';
import { WebSocket } from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { freePort, startLocalPostgres } from './local-db.mjs';

const { values: args } = parseArgs({
  options: {
    clients: { type: 'string', default: '50' },
    writers: { type: 'string', default: '10' },
    rate: { type: 'string', default: '2' },
    seconds: { type: 'string', default: '30' },
    url: { type: 'string' },
    origin: { type: 'string', default: 'http://loadtest.localhost' },
  },
});
// Each y-websocket provider adds an exit listener; hundreds of devices in one process is the point.
process.setMaxListeners(0);
const CLIENTS = Number(args.clients);
const WRITERS = Math.min(Number(args.writers), CLIENTS);
const RATE = Number(args.rate);
const SECONDS = Number(args.seconds);
const ORIGIN = args.origin!;

const root = fileURLToPath(new URL('..', import.meta.url));
let server: ChildProcess | null = null;
let db: { stop: () => Promise<void> } | null = null;
let dataDir: string | null = null;

async function startStack(): Promise<string> {
  const pgPort = await freePort();
  const syncPort = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), 'confluence-loadtest-'));
  db = await startLocalPostgres({ dataDir: join(dataDir, 'pg'), port: pgPort, persistent: false });
  const url = `postgres://postgres:postgres@127.0.0.1:${pgPort}/confluence`;
  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: `${root}apps/sync`,
    env: { ...process.env, DATABASE_URL: url, PORT: String(syncPort), ALLOWED_ORIGINS: ORIGIN, NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    server!.stdout!.on('data', (chunk: Buffer) => String(chunk).includes('Sync server on') && resolve());
    server!.once('exit', (code) => reject(new Error(`sync server exited (${code})`)));
  });
  return `http://127.0.0.1:${syncPort}`;
}

async function stopStack() {
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise((r) => server!.once('exit', r));
  }
  await db?.stop().catch(() => {});
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}

const base = args.url?.replace(/\/$/, '') ?? (await startStack());
const wsBase = `${base.replace(/^http/, 'ws')}/sync`;
let cookie = '';

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Origin: ORIGIN, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

interface Device {
  doc: Y.Doc;
  provider: WebsocketProvider;
}

async function connect(boardId: string): Promise<Device> {
  const { ticket } = (await call('GET', `/api/boards/${boardId}/access`)) as { ticket: string };
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(wsBase, boardId, doc, {
    disableBc: true,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    params: { ticket },
  });
  provider.messageHandlers[MESSAGE_SAVED] = () => {};
  provider.messageHandlers[MESSAGE_ACCESS] = () => {};
  await new Promise<void>((resolve) => provider.once('sync', () => resolve()));
  return { doc, provider };
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] ?? NaN;
const ms = (n: number) => `${n.toFixed(1)} ms`;

try {
  await call('POST', '/api/auth/signup', { name: 'Load Test', email: `load-${randomUUID().slice(0, 8)}@example.test`, password: 'load test only, not a real account' });
  const boardId = randomUUID();

  // The first device makes the board; the server stores it and the owner becomes this account.
  const devices: Device[] = [await connect(boardId)];
  initBoard(devices[0]!.doc, { title: 'Load test', columns: ['To do', 'Doing', 'Done'] });
  const connecting = performance.now();
  for (let i = 1; i < CLIENTS; i++) devices.push(await connect(boardId));
  console.log(`Connected ${CLIENTS} devices in ${((performance.now() - connecting) / 1000).toFixed(1)} s`);
  console.log(`${CLIENTS} devices on one board, ${WRITERS} writing ${RATE} cards a second each for ${SECONDS} s`);

  // When each card was made, and how long each other device took to get it.
  const sentAt = new Map<string, number>();
  const delays: number[] = [];
  for (const device of devices) {
    device.doc.getMap('cards').observe((event) => {
      if (event.transaction.local) return;
      const now = performance.now();
      for (const [key, change] of event.changes.keys) {
        const at = change.action === 'add' ? sentAt.get(key) : undefined;
        if (at !== undefined) delays.push(now - at);
      }
    });
  }

  const columns = readBoard(devices[0]!.doc).columns.map((c) => c.id);
  const writers = devices.slice(0, WRITERS);
  const started = performance.now();
  let made = 0;
  const progress = setInterval(() => console.log(`  ${((performance.now() - started) / 1000).toFixed(0)} s: ${made} edits, ${delays.length} deliveries`), 5000);
  await Promise.all(
    writers.map(async (writer, w) => {
      // Writers start spread across the first interval, so edits don't arrive in lockstep.
      await new Promise((r) => setTimeout(r, (w * 1000) / RATE / WRITERS));
      const total = Math.round(SECONDS * RATE);
      for (let n = 0; n < total; n++) {
        const due = started + (w * 1000) / RATE / WRITERS + (n * 1000) / RATE;
        await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
        const doc = writer.doc;
        let id = '';
        doc.transact(() => {
          // The id is known only after addCard returns, so the clock starts inside the
          // transaction, before the update is sent.
          const at = performance.now();
          id = addCard(doc, columns[n % columns.length]!, { title: `Card ${w}-${n}` });
          sentAt.set(id, at);
        });
        made++;
      }
    }),
  );
  const elapsed = (performance.now() - started) / 1000;
  clearInterval(progress);

  // Wait for the last cards to arrive everywhere.
  const expected = made * (CLIENTS - 1);
  const until = Date.now() + 20_000;
  while (delays.length < expected && Date.now() < until) await new Promise((r) => setTimeout(r, 50));

  const sorted = [...delays].sort((a, b) => a - b);
  const counts = devices.map((d) => readBoard(d.doc).columns.reduce((n, c) => n + c.cards.length, 0));
  const same = counts.every((c) => c === made);

  // A fresh device loading the board: what the server holds after everyone wrote.
  await new Promise((r) => setTimeout(r, 1000));
  const fresh = await connect(boardId);
  const stored = readBoard(fresh.doc).columns.reduce((n, c) => n + c.cards.length, 0);

  console.log('');
  console.log(`Edits made:          ${made} in ${elapsed.toFixed(1)} s (${(made / elapsed).toFixed(1)} a second)`);
  console.log(`Deliveries:          ${delays.length} of ${expected} (${made} edits x ${CLIENTS - 1} other devices)`);
  console.log(`Delay, edit to other device: p50 ${ms(pct(sorted, 50))}, p95 ${ms(pct(sorted, 95))}, p99 ${ms(pct(sorted, 99))}, max ${ms(sorted.at(-1) ?? NaN)}`);
  console.log(`Every device has all ${made} cards: ${same ? 'yes' : `no (${Math.min(...counts)} to ${Math.max(...counts)})`}`);
  console.log(`A fresh device loading the board gets: ${stored} cards`);

  for (const d of [...devices, fresh]) d.provider.destroy();
  process.exitCode = same && stored === made && delays.length === expected ? 0 : 1;
} finally {
  await stopStack();
  // Sockets and HTTP keep-alive timers would hold the process open for a while; the run is over.
  process.exit();
}
