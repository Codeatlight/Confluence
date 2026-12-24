import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { BOARD_SCHEMA_VERSION } from '@confluence/board';
import type pg from 'pg';
import { WebSocket, WebSocketServer } from 'ws';

import { Accounts } from './accounts';
import { createApi, sendJson, type Limits } from './api';
import { Tickets } from './auth';
import { databaseIsUp } from './db';
import { CLOSE_NEEDS_TICKET, CLOSE_NO_ACCESS, Rooms, type Room, type RoomOptions } from './rooms';
import { BoardStore } from './storage';

export interface SyncServerOptions extends RoomOptions {
  pool: pg.Pool;
  allowedOrigins: string[];
  /** How often idle sockets are pinged; one that misses a ping is closed. */
  heartbeatMs?: number;
  /** Signs WebSocket tickets. Every copy of the server must share it. */
  authSecret: Buffer;
  secureCookies?: boolean;
  trustProxy?: boolean;
  limits?: Partial<Limits>;
}

export type SyncServer = Server & {
  rooms: Rooms;
  store: BoardStore;
  accounts: Accounts;
  tickets: Tickets;
  shutdown: () => Promise<void>;
};

/** Board ids are UUIDs; anything else in the address is refused before a socket opens. */
const SYNC_PATH = /^\/sync\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function createSyncServer({
  pool,
  allowedOrigins,
  heartbeatMs = 30_000,
  authSecret,
  secureCookies = false,
  trustProxy = false,
  limits,
  ...roomOptions
}: SyncServerOptions): SyncServer {
  const isAllowed = (origin: string | undefined) => origin !== undefined && allowedOrigins.includes(origin);
  const store = new BoardStore(pool);
  const rooms = new Rooms(store, roomOptions);
  const accounts = new Accounts(pool);
  const tickets = new Tickets(authSecret);
  const api = createApi({
    accounts,
    tickets,
    allowedOrigins,
    secureCookies,
    trustProxy,
    limits,
    onAccessChanged: (boardId, userId, role) => rooms.setAccess(boardId, userId, role),
    versions: {
      list: (boardId) => store.versions(boardId),
      get: (boardId, versionId) => store.version(boardId, versionId),
      save: (boardId, name, by) => rooms.use(boardId, (room) => room.saveVersion('named', { name, by })),
      restore: (boardId, versionId, by) => rooms.use(boardId, (room) => room.restore(versionId, by)),
    },
  });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    if (isAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin!);
      res.setHeader('Vary', 'Origin');
    }
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;

    if (req.method === 'GET' && path === '/health') {
      const db = await databaseIsUp(pool);
      sendJson(res, db ? 200 : 503, {
        status: db ? 'ok' : 'degraded',
        database: db ? 'up' : 'down',
        schemaVersion: BOARD_SCHEMA_VERSION,
        rooms: rooms.size,
        connections: rooms.connections,
      });
      return;
    }
    if (path.startsWith('/api/')) {
      await api(req, res, path);
      return;
    }
    sendJson(res, 404, { error: 'Not found' });
  }) as SyncServer;

  const alive = new WeakSet<WebSocket>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const match = SYNC_PATH.exec(new URL(req.url ?? '/', 'http://localhost').pathname);
    // A browser always says which site opened the socket. Refusing other sites stops any page
    // you visit from opening a board in your name. Apps and tests without a browser send no
    // Origin; they cannot ride on a visitor's browser, so they are let through.
    const origin = req.headers.origin;
    const originOk = origin === undefined || isAllowed(origin);
    if (!match || !originOk) {
      socket.write(`HTTP/1.1 ${match ? '403 Forbidden' : '404 Not Found'}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      return;
    }
    const boardId = match[1]!.toLowerCase();
    const ticket = new URL(req.url ?? '/', 'http://localhost').searchParams.get('ticket');
    wss.handleUpgrade(req, socket, head, (ws) => {
      alive.add(ws);
      ws.binaryType = 'nodebuffer';
      ws.on('pong', () => alive.add(ws));

      let room: Room | null = null;
      // Messages can arrive while access is checked and the board loads; hold them till then.
      const early: Buffer[] = [];
      let ready = false;
      const onMessage = (data: Buffer) => {
        if (!ready) {
          if (early.length >= 64) ws.close(1013, 'Too many messages before the board loaded');
          else early.push(data);
          return;
        }
        try {
          room!.handle(ws, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        } catch {
          ws.close(1003, 'Malformed message');
        }
      };
      ws.on('message', (data: Buffer, isBinary: boolean) => {
        if (!isBinary) {
          ws.close(1003, 'Binary messages only');
          return;
        }
        onMessage(data);
      });
      ws.on('close', () => room?.leave(ws));
      ws.on('error', () => ws.terminate());

      void (async () => {
        // Who is connecting: a ticket from the API, signed by this server, for this board.
        // The socket is accepted first and closed with a code the app understands, because a
        // refused upgrade reaches the browser only as a nameless error.
        const userId = ticket ? tickets.verify(ticket, boardId) : null;
        if (!userId) {
          // Let reverse proxies finish the 101 upgrade before sending the close frame.
          await new Promise((r) => setTimeout(r, 50));
          if (ws.readyState === ws.OPEN) ws.close(CLOSE_NEEDS_TICKET, 'Sign in to sync this board');
          return;
        }
        // What they may do, decided now and kept up to date by the API while they stay.
        const role = await accounts.access(boardId, userId);
        if (!role) return ws.close(CLOSE_NO_ACCESS, 'You do not have access to this board');
        const name = (await accounts.userName(userId)) ?? 'Someone';
        if (ws.readyState !== ws.OPEN) return;
        room = rooms.get(boardId);
        await room.loaded;
        // Someone who left while the board loaded is not joined: their close has already been
        // handled, so a closed socket in the room would keep it from ever emptying. The room
        // may have been loaded for them alone, so it gets the chance to unload.
        if (ws.readyState !== ws.OPEN) return room.unloadIfEmpty();
        // Nothing is awaited from here to the join, so the socket can't close in between.
        room.join(ws, { id: userId, name }, role);
        ready = true;
        for (const data of early.splice(0)) onMessage(data);
      })().catch((err: Error) => {
        roomOptions.log?.(`Opening board ${boardId} failed: ${err.message}`);
        ws.close(1011, 'Could not load the board');
      });
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  server.rooms = rooms;
  server.store = store;
  server.accounts = accounts;
  server.tickets = tickets;
  /** Stops taking connections and saves every open board before resolving. */
  server.shutdown = async () => {
    clearInterval(heartbeat);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await rooms.closeAll();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  };

  return server;
}
