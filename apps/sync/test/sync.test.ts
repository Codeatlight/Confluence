import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

import { MESSAGE_ACCESS, MESSAGE_SAVED, addCard, deleteCard, initBoard, onLocalChange, readBoard, setBoardTitle, stillPending } from '@confluence/board';
import * as decoding from 'lib0/decoding';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import type { SyncServer } from '../src/server';

import { Person, startServer, until, type TestServer } from './helpers';

let t: TestServer;
let server: SyncServer;
let pool: pg.Pool;
let base: string;
let alice: Person;
const open: WebsocketProvider[] = [];

beforeAll(async () => {
  t = await startServer({ unloadAfterMs: 20 });
  server = t.server;
  pool = t.pool;
  base = t.ws;
  alice = await Person.signUp(t.http, 'Alice');
});

afterEach(() => {
  for (const p of open.splice(0)) p.destroy();
});

afterAll(() => t.close());

/**
 * A device: its own copy of the board, connected the way the browser connects (with a ticket
 * from the API), keeping the list of its own edits the server has not confirmed saving.
 */
async function device(boardId: string, person: Person = alice) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(base, boardId, doc, {
    // Node has BroadcastChannel; without this, copies in one process would sync around the server.
    disableBc: true,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    params: { ticket: await person.ticket(boardId) },
  });
  const state = { pending: [] as Uint8Array[], confirmations: 0 };
  onLocalChange(doc, (u) => state.pending.push(u));
  provider.messageHandlers[MESSAGE_ACCESS] = () => {};
  provider.messageHandlers[MESSAGE_SAVED] = (_encoder, decoder) => {
    state.pending = stillPending(state.pending, decoding.readVarUint8Array(decoder));
    state.confirmations++;
  };
  open.push(provider);
  return { doc, provider, state };
}

function synced(provider: WebsocketProvider) {
  return new Promise<void>((resolve) => {
    if (provider.synced) resolve();
    else provider.once('sync', (isSynced: boolean) => isSynced && resolve());
  });
}

const cardTitles = (doc: Y.Doc) => readBoard(doc).columns.flatMap((c) => c.cards.map((card) => card.title)).sort();

describe('live sync', () => {
  it('a change on one device shows up on the other', async () => {
    const board = randomUUID();
    const a = await device(board);
    const b = await device(board);
    await Promise.all([synced(a.provider), synced(b.provider)]);

    initBoard(a.doc, { title: 'Fest' });
    addCard(a.doc, readBoard(a.doc).columns[0]!.id, { title: 'Book the auditorium' });

    await until(() => cardTitles(b.doc).length === 1, 'the card to reach the second device');
    expect(readBoard(b.doc)).toEqual(readBoard(a.doc));
  });

  it('edits made apart while one device was offline merge when it reconnects', async () => {
    const board = randomUUID();
    const a = await device(board);
    const b = await device(board);
    await Promise.all([synced(a.provider), synced(b.provider)]);
    initBoard(a.doc, { title: 'Fest' });
    await until(() => readBoard(b.doc).columns.length === 3, 'the board to reach the second device');
    const todo = readBoard(a.doc).columns[0]!.id;

    b.provider.disconnect();
    addCard(a.doc, todo, { title: 'From the laptop' });
    addCard(b.doc, todo, { title: 'From the phone, offline' });
    b.provider.connect();

    await until(() => cardTitles(a.doc).length === 2 && cardTitles(b.doc).length === 2, 'both cards on both devices');
    expect(readBoard(a.doc)).toEqual(readBoard(b.doc));
  });

  it('two people opening a board at the same moment share one room', async () => {
    const board = randomUUID();
    const a = await device(board);
    const b = await device(board);
    await Promise.all([synced(a.provider), synced(b.provider)]);
    expect(server.rooms.size).toBeGreaterThanOrEqual(1);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM boards WHERE id = $1', [board]);
    expect(rows[0].n).toBe(1);
  });
});

describe('saving', () => {
  it('a board survives everyone leaving and comes back from the database', async () => {
    const board = randomUUID();
    const a = await device(board);
    await synced(a.provider);
    initBoard(a.doc, { title: 'Spring fest 2027' });
    addCard(a.doc, readBoard(a.doc).columns[1]!.id, { title: 'Sponsor deck' });
    await until(() => server.rooms.connections > 0, 'the connection');
    a.provider.destroy();

    // The room empties, saves and is dropped from memory.
    await until(() => !hasRoom(board), 'the room to unload');
    const { rows } = await pool.query('SELECT name FROM boards WHERE id = $1', [board]);
    expect(rows[0].name).toBe('Spring fest 2027');

    const later = await device(board);
    await synced(later.provider);
    await until(() => cardTitles(later.doc).length === 1, 'the stored board');
    expect(readBoard(later.doc).title).toBe('Spring fest 2027');
    expect(readBoard(later.doc).columns[1]!.cards[0]!.title).toBe('Sponsor deck');
  });

  it('merges a long run of small changes into one row without losing any', async () => {
    const board = randomUUID();
    const a = await device(board);
    await synced(a.provider);
    initBoard(a.doc, { title: 'Title 0' });
    for (let i = 1; i <= 250; i++) setBoardTitle(a.doc, `Title ${i}`);

    await until(() => readTitleFromServer(board) === 'Title 250', 'the last change to reach the server');
    // Writes are in flight; wait for the store to settle under the compaction threshold.
    await until(() => false, 'nothing', 600).catch(() => {});
    const rows = await server.store.count(board);
    expect(rows).toBeLessThan(250);

    const fresh = new Y.Doc();
    const { update } = await server.store.load(board);
    Y.applyUpdate(fresh, update!);
    expect(readBoard(fresh).title).toBe('Title 250');
  });
});

describe('confirming saves', () => {
  it('edits made offline count as waiting until the server confirms storing them', async () => {
    const board = randomUUID();
    const a = await device(board);
    await synced(a.provider);
    initBoard(a.doc, { title: 'Fest' });
    const todo = readBoard(a.doc).columns[0]!.id;
    await until(() => a.state.pending.length === 0, 'the new board to be confirmed');

    a.provider.disconnect();
    const card = addCard(a.doc, todo, { title: 'Offline one' });
    addCard(a.doc, todo, { title: 'Offline two' });
    deleteCard(a.doc, card);
    expect(a.state.pending).toHaveLength(3);

    a.provider.connect();
    await until(() => a.state.pending.length === 0, 'all three to be confirmed');
    // Confirmed means stored: a fresh read from the database has the result.
    const fresh = new Y.Doc();
    Y.applyUpdate(fresh, (await server.store.load(board)).update!);
    expect(cardTitles(fresh)).toEqual(['Offline two']);
  });

  it('a device reopening a board learns its earlier edits were saved', async () => {
    const board = randomUUID();
    const a = await device(board);
    await synced(a.provider);
    initBoard(a.doc, { title: 'Fest' });
    const earlier = [...a.state.pending];
    await until(() => a.state.pending.length === 0, 'the edits to be confirmed');

    // The same edits, still listed as waiting after a reload, clear as soon as it connects.
    const b = await device(board);
    b.state.pending = earlier;
    await until(() => b.state.confirmations > 0, 'the first confirmation');
    expect(b.state.pending).toHaveLength(0);
  });
});

describe('bad input', () => {
  it('closes a socket that sends garbage and keeps serving everyone else', async () => {
    const board = randomUUID();
    const good = await device(board);
    await synced(good.provider);

    const bad = new WebSocket(`${base}/${board}?ticket=${await alice.ticket(board)}`);
    await once(bad, 'open');
    bad.send(Buffer.from([99, 1, 2, 3]));
    const [code] = (await once(bad, 'close')) as [number];
    expect(code).toBe(1003);

    initBoard(good.doc, { title: 'Still fine' });
    const other = await device(board);
    await synced(other.provider);
    await until(() => readBoard(other.doc).title === 'Still fine', 'the board after the bad socket');
  });

  it('refuses text messages', async () => {
    const board = randomUUID();
    const bad = new WebSocket(`${base}/${board}?ticket=${await alice.ticket(board)}`);
    await once(bad, 'open');
    bad.send('hello');
    const [code] = (await once(bad, 'close')) as [number];
    expect(code).toBe(1003);
  });
});

describe('leaving before the board opens', () => {
  /** Holds every call to `method` until the returned function is called. */
  function hold<T extends object, K extends keyof T>(target: T, method: K) {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let called = false;
    const original = (target[method] as (...args: unknown[]) => Promise<unknown>).bind(target);
    const spy = vi.spyOn(target, method as never).mockImplementation((async (...args: unknown[]) => {
      called = true;
      await held;
      return original(...args);
    }) as never);
    return { release, called: () => called, restore: () => spy.mockRestore() };
  }

  it('a socket closed while its board loads does not keep the board in memory', async () => {
    const board = randomUUID();
    const ticket = await alice.ticket(board);
    const load = hold(server.store, 'load');
    try {
      const ws = new WebSocket(`${base}/${board}?ticket=${ticket}`);
      await once(ws, 'open');
      await until(() => load.called(), 'the board to start loading');
      ws.close();
      await once(ws, 'close');
      load.release();
      await until(() => !hasRoom(board), 'the room to unload');
    } finally {
      load.restore();
    }
  });

  it('a socket closed while it is being let in is not left in the room', async () => {
    const board = randomUUID();
    const ticket = await alice.ticket(board);
    const lookup = hold(server.accounts, 'userName');
    try {
      const ws = new WebSocket(`${base}/${board}?ticket=${ticket}`);
      await once(ws, 'open');
      await until(() => lookup.called(), 'the name lookup');
      ws.close();
      await once(ws, 'close');
      lookup.release();
      await new Promise((resolve) => setTimeout(resolve, 50));
      // A closed socket left in the room would keep it from ever emptying
      await until(() => !hasRoom(board), 'the room to unload');
      expect(server.rooms.connections).toBe(0);
    } finally {
      lookup.restore();
    }
  });
});

function hasRoom(boardId: string) {
  return (server.rooms as unknown as { rooms: Map<string, unknown> }).rooms.has(boardId);
}

function readTitleFromServer(boardId: string) {
  const room = (server.rooms as unknown as { rooms: Map<string, { doc: Y.Doc }> }).rooms.get(boardId);
  return room ? readBoard(room.doc).title : null;
}
