import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { WebSocket } from 'ws';

import { loadConfig } from '../src/config';
import { migrate } from '../src/db';

import { Person, startServer, WEB, type TestServer } from './helpers';

const BOARD = '3f1c2a9e-5b7d-4c61-9a0e-2d8f4b6c1e07';

let t: TestServer;
let pool: pg.Pool;
let base: string;

beforeAll(async () => {
  t = await startServer();
  pool = t.pool;
  base = t.http.replace('http://', '');
});

afterAll(() => t.close());

function connect(path: string, origin = WEB) {
  return new WebSocket(`ws://${base}${path}`, { origin });
}

describe('migrations', () => {
  it('apply once and are skipped the second time', async () => {
    expect(await migrate(pool)).toEqual([]);
    const tables = await pool.query("SELECT 1 FROM information_schema.tables WHERE table_name = 'boards'");
    expect(tables.rowCount).toBe(1);
  });
});

describe('health', () => {
  it('reports the database as up and lets the web app read it', async () => {
    const res = await fetch(`http://${base}/health`, { headers: { Origin: WEB } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(WEB);
    expect(await res.json()).toMatchObject({ status: 'ok', database: 'up', schemaVersion: 1 });
  });

  it('gives other sites no permission to read it', async () => {
    const res = await fetch(`http://${base}/health`, { headers: { Origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('who may open a board', () => {
  it('refuses another site', async () => {
    const ws = connect(`/sync/${BOARD}`, 'https://evil.example');
    const [, res] = await once(ws, 'unexpected-response');
    expect(res.statusCode).toBe(403);
  });

  it('refuses an address that is not a board', async () => {
    const ws = connect('/sync/../../etc/passwd');
    const [, res] = await once(ws, 'unexpected-response');
    expect(res.statusCode).toBe(404);
  });

  it('lets the web app in, and programs that send no Origin, when they bring a ticket', async () => {
    const person = await Person.signUp(t.http, 'Aanya');
    const ticket = await person.ticket(BOARD);
    const fromApp = connect(`/sync/${BOARD}?ticket=${ticket}`);
    const fromScript = new WebSocket(`ws://${base}/sync/${BOARD}?ticket=${ticket}`);
    // The room's first message (sync step 1) means the socket was let into the board.
    await Promise.all([once(fromApp, 'message'), once(fromScript, 'message')]);
    fromApp.close();
    fromScript.close();
  });

  it('closes a socket with no ticket, or a forged, expired or wrong-board one, asking for a new one', async () => {
    const person = await Person.signUp(t.http, 'Kabir');
    const board = randomUUID();
    const good = await person.ticket(board);
    const forged = good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA');
    const expired = t.server.tickets.issue(person.id, board, Date.now() - 10 * 60_000);
    const otherBoard = t.server.tickets.issue(person.id, '7d1c2a9e-5b7d-4c61-9a0e-2d8f4b6c1e07');
    for (const query of ['', `?ticket=${forged}`, `?ticket=${expired}`, `?ticket=${otherBoard}`]) {
      const ws = connect(`/sync/${board}${query}`);
      const [code] = (await once(ws, 'close')) as [number];
      expect(code, query).toBe(4401);
    }
  });
});

describe('config', () => {
  it('explains how to get a database when none is set', () => {
    expect(() => loadConfig({})).toThrow(/npm run dev/);
  });

  it('insists on a real AUTH_SECRET in production, and secure cookies there', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production' })).toThrow(/AUTH_SECRET/);
    expect(() => loadConfig({ DATABASE_URL: 'x', AUTH_SECRET: 'short' })).toThrow(/32/);
    expect(loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production', AUTH_SECRET: 'k'.repeat(40) }).secureCookies).toBe(true);
    expect(loadConfig({ DATABASE_URL: 'x' }).secureCookies).toBe(false);
  });

  it('reads the allowed web addresses', () => {
    expect(loadConfig({ DATABASE_URL: 'x', ALLOWED_ORIGINS: 'https://a.app, https://b.app' }).allowedOrigins).toEqual([
      'https://a.app',
      'https://b.app',
    ]);
  });
});
