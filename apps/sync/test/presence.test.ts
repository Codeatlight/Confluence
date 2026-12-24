import { randomUUID } from 'node:crypto';

import { MESSAGE_ACCESS, MESSAGE_SAVED, initBoard } from '@confluence/board';
import * as encoding from 'lib0/encoding';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { Awareness } from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { Person, startServer, until, type TestServer } from './helpers';

let t: TestServer;
const open: WebsocketProvider[] = [];

beforeAll(async () => {
  t = await startServer({ unloadAfterMs: 20 });
});

afterEach(() => {
  for (const p of open.splice(0)) p.destroy();
});

afterAll(() => t.close());

async function device(boardId: string, person: Person) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(t.ws, boardId, doc, {
    disableBc: true,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    params: { ticket: await person.ticket(boardId) },
  });
  provider.messageHandlers[MESSAGE_SAVED] = () => {};
  provider.messageHandlers[MESSAGE_ACCESS] = () => {};
  open.push(provider);
  await new Promise<void>((resolve) => provider.once('sync', () => resolve()));
  return { doc, provider, awareness: provider.awareness };
}

/** The presence state `viewer` holds for another device's id. */
const seen = (viewer: Awareness, clientId: number) => viewer.getStates().get(clientId) as Record<string, unknown> | undefined;

function roomAwareness(boardId: string) {
  return (t.server.rooms as unknown as { rooms: Map<string, { awareness: Awareness }> }).rooms.get(boardId)!.awareness;
}

/** Sends a hand-made presence update, as a modified app could. */
function sendRawPresence(provider: WebsocketProvider, entries: Array<[clientId: number, clock: number, state: unknown]>) {
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, entries.length);
  for (const [clientId, clock, state] of entries) {
    encoding.writeVarUint(update, clientId);
    encoding.writeVarUint(update, clock);
    encoding.writeVarString(update, typeof state === 'string' ? state : JSON.stringify(state));
  }
  const message = encoding.createEncoder();
  encoding.writeVarUint(message, 1);
  encoding.writeVarUint8Array(message, encoding.toUint8Array(update));
  provider.ws!.send(encoding.toUint8Array(message));
}

/** A board Aanya owns with Kabir on it as `role`, both connected. */
async function shared(role: 'editor' | 'viewer') {
  const aanya = await Person.signUp(t.http, 'Aanya');
  const kabir = await Person.signUp(t.http, 'Kabir');
  const board = randomUUID();
  const a = await device(board, aanya);
  initBoard(a.doc, { title: 'Fest' });
  const { body } = await aanya.api('POST', `/api/boards/${board}/invites`, { role });
  await kabir.api('POST', `/api/invites/${body.token}/accept`);
  const k = await device(board, kabir);
  return { aanya, kabir, board, a, k };
}

describe('presence', () => {
  it('shows each person under the name and id the server knows, whatever their app claims', async () => {
    const { aanya, kabir, a, k } = await shared('editor');
    k.awareness.setLocalState({ user: { id: aanya.id, name: 'Aanya' }, cursor: { x: 120, y: 40 } });
    await until(() => seen(a.awareness, k.doc.clientID)?.cursor !== undefined, 'Kabir’s cursor at Aanya');
    expect(seen(a.awareness, k.doc.clientID)).toEqual({ user: { id: kabir.id, name: 'Kabir' }, cursor: { x: 120, y: 40 } });
  });

  it('drops presence a socket sends for an id another socket owns', async () => {
    const { board, a, k } = await shared('editor');
    a.awareness.setLocalStateField('editing', 'card-1');
    const server = roomAwareness(board);
    await until(() => (server.getStates().get(a.doc.clientID) as { editing?: string } | undefined)?.editing === 'card-1', 'Aanya’s presence on the server');

    // Kabir's socket claims Aanya's id with a newer clock, and a fresh id of its own.
    sendRawPresence(k.provider, [
      [a.doc.clientID, 9999, { editing: 'card-2' }],
      [424242, 1, { editing: 'card-3' }],
    ]);
    await until(() => server.getStates().has(424242), 'Kabir’s own extra id applied');
    expect((server.getStates().get(a.doc.clientID) as { editing: string }).editing).toBe('card-1');
    expect(k.provider.wsconnected).toBe(true);
  });

  it('ignores oversized or non-object states', async () => {
    const { board, k } = await shared('editor');
    const server = roomAwareness(board);
    sendRawPresence(k.provider, [
      [5001, 1, { note: 'x'.repeat(5000) }],
      [5002, 1, [1, 2, 3]],
      [5003, 1, { cursor: { x: 1, y: 1 } }],
    ]);
    await until(() => server.getStates().has(5003), 'the valid entry');
    expect(server.getStates().has(5001)).toBe(false);
    expect(server.getStates().has(5002)).toBe(false);
  });

  it('relays a caret but not the editor’s private selection history, however long it grows', async () => {
    const { board, k } = await shared('editor');
    const server = roomAwareness(board);
    const history = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`description:${i}`, { anchor: 'x'.repeat(40), time: i }]));
    sendRawPresence(k.provider, [[6001, 1, { cursor: { anchor: 'a', head: 'b' }, lastSelection: history }]]);
    await until(() => server.getStates().has(6001), 'the state, without its history');
    const state = server.getStates().get(6001) as Record<string, unknown>;
    expect(state.cursor).toEqual({ anchor: 'a', head: 'b' });
    expect(state.lastSelection).toBeUndefined();
  });

  it('removes a person’s presence when their socket closes', async () => {
    const { a, k } = await shared('editor');
    k.awareness.setLocalStateField('cursor', { x: 1, y: 2 });
    await until(() => seen(a.awareness, k.doc.clientID) !== undefined, 'Kabir present');
    k.provider.destroy();
    await until(() => seen(a.awareness, k.doc.clientID) === undefined, 'Kabir gone');
  });

  it('lets viewers share their presence, though not edit', async () => {
    const { kabir, a, k } = await shared('viewer');
    k.awareness.setLocalStateField('cursor', { x: 5, y: 6 });
    await until(() => seen(a.awareness, k.doc.clientID)?.cursor !== undefined, 'the viewer’s cursor');
    expect(seen(a.awareness, k.doc.clientID)?.user).toEqual({ id: kabir.id, name: 'Kabir' });
  });
});
