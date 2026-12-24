import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { inject } from 'vitest';
import type pg from 'pg';

import { createPool, migrate } from '../src/db';
import { createSyncServer, type SyncServer, type SyncServerOptions } from '../src/server';

export const WEB = 'http://localhost:3100';

export interface TestServer {
  server: SyncServer;
  pool: pg.Pool;
  http: string;
  ws: string;
  close: () => Promise<void>;
}

export async function startServer(options: Partial<SyncServerOptions> = {}): Promise<TestServer> {
  const pool = createPool(inject('databaseUrl'), 6);
  await migrate(pool);
  const server = createSyncServer({ pool, allowedOrigins: [WEB], authSecret: randomBytes(32), log: () => {}, limits: { signupsPerAddress: 1000 }, ...options });
  server.listen(0);
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    pool,
    http: `http://127.0.0.1:${port}`,
    ws: `ws://127.0.0.1:${port}/sync`,
    close: async () => {
      await server.shutdown();
      await pool.end();
    },
  };
}

interface ApiResult {
  status: number;
  // The tests read whatever the endpoint returns.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
}

/** A person using the web app: calls the API the way the browser does, keeping the cookie. */
export class Person {
  cookie = '';
  id = '';
  readonly email: string;
  readonly password = 'correct horse battery';

  constructor(
    private readonly base: string,
    readonly name: string,
  ) {
    this.email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
  }

  static async signUp(base: string, name: string) {
    const person = new Person(base, name);
    const res = await person.api('POST', '/api/auth/signup', { name, email: person.email, password: person.password });
    if (res.status !== 200) throw new Error(`Sign-up failed: ${JSON.stringify(res.body)}`);
    person.id = res.body.user.id;
    return person;
  }

  async api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:3100',
        ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0]!;
      this.cookie = pair.endsWith('=') ? '' : pair;
    }
    return { status: res.status, body: await res.json(), headers: res.headers };
  }

  /** A ticket for this board's WebSocket, as the web app gets one. */
  async ticket(boardId: string): Promise<string> {
    const res = await this.api('GET', `/api/boards/${boardId}/access`);
    if (!res.body.ticket) throw new Error(`No access to ${boardId}: ${JSON.stringify(res.body)}`);
    return res.body.ticket as string;
  }
}

export async function until(check: () => boolean | Promise<boolean>, what: string, timeout = 4000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
