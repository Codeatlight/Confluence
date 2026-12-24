import { randomUUID } from 'node:crypto';

import { MESSAGE_ACCESS, MESSAGE_SAVED, addCard, initBoard, readBoard, readVersion } from '@confluence/board';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { Person, startServer, until, type TestServer } from './helpers';

let t: TestServer;
const open: WebsocketProvider[] = [];

beforeAll(async () => {
  // Versions are saved after 80 ms of quiet here, instead of a minute.
  t = await startServer({ unloadAfterMs: 20, versionQuietMs: 80, versionEveryMs: 400 });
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
  return { doc, provider };
}

const cardTitles = (doc: Y.Doc) => readBoard(doc).columns.flatMap((c) => c.cards.map((card) => card.title));
const firstColumn = (doc: Y.Doc) => readBoard(doc).columns[0]!.id;

interface Listed {
  id: string;
  kind: string;
  name: string | null;
  authors: string[];
  restoredFrom: string | null;
  title: string;
  cards: number;
}

async function versions(person: Person, board: string): Promise<Listed[]> {
  const res = await person.api('GET', `/api/boards/${board}/versions`);
  expect(res.status).toBe(200);
  return res.body.versions;
}

async function stateOf(person: Person, board: string, id: string) {
  const res = await person.api('GET', `/api/boards/${board}/versions/${id}`);
  expect(res.status).toBe(200);
  return new Uint8Array(Buffer.from(res.body.state, 'base64'));
}

/** A board Aanya owns, open on her device, with Kabir invited as `role` (not connected). */
async function shared(role: 'editor' | 'viewer') {
  const aanya = await Person.signUp(t.http, 'Aanya');
  const kabir = await Person.signUp(t.http, 'Kabir');
  const board = randomUUID();
  const a = await device(board, aanya);
  initBoard(a.doc, { title: 'Fest' });
  const { body } = await aanya.api('POST', `/api/boards/${board}/invites`, { role });
  await kabir.api('POST', `/api/invites/${body.token}/accept`);
  return { aanya, kabir, board, a };
}

describe('version history', () => {
  it('saves a version after a burst of editing, listing who made the changes', async () => {
    const { aanya, kabir, board, a } = await shared('editor');
    const k = await device(board, kabir);
    await until(async () => (await versions(aanya, board)).length === 1, 'the first version');

    addCard(a.doc, firstColumn(a.doc), { title: 'Book the hall' });
    addCard(k.doc, firstColumn(k.doc), { title: 'Print posters' });
    await until(async () => (await versions(aanya, board)).length === 2, 'a second version');
    const [latest] = await versions(aanya, board);
    expect(latest).toMatchObject({ kind: 'auto', title: 'Fest', cards: 2 });
    expect(latest!.authors.sort()).toEqual(['Aanya', 'Kabir']);

    // Nothing changed since: no new version, however long the board stays open.
    await new Promise((r) => setTimeout(r, 250));
    expect(await versions(aanya, board)).toHaveLength(2);
  });

  it('keeps each version readable as the board was then', async () => {
    const { aanya, board, a } = await shared('editor');
    addCard(a.doc, firstColumn(a.doc), { title: 'Book the hall' });
    await until(async () => (await versions(aanya, board))[0]?.cards === 1, 'a version with one card');
    const [then] = await versions(aanya, board);
    addCard(a.doc, firstColumn(a.doc), { title: 'Print posters' });
    await until(async () => (await versions(aanya, board))[0]?.cards === 2, 'a version with two cards');

    const view = readVersion(await stateOf(aanya, board, then!.id));
    expect(view.columns[0]!.cards.map((c) => c.title)).toEqual(['Book the hall']);
  });

  it('lets an editor name a version, and lists them with it', async () => {
    const { aanya, kabir, board, a } = await shared('editor');
    addCard(a.doc, firstColumn(a.doc), { title: 'Book the hall' });
    const res = await kabir.api('POST', `/api/boards/${board}/versions`, { name: '  Before   the  review ' });
    expect(res.status).toBe(200);
    expect(res.body.version).toMatchObject({ kind: 'named', name: 'Before the review', cards: 1 });
    expect(res.body.version.authors).toEqual(['Aanya', 'Kabir']);
    expect((await versions(aanya, board))[0]!.name).toBe('Before the review');
  });

  it('restores a version for everyone connected, keeps the board as it was before, and can undo the restore', async () => {
    const { aanya, kabir, board, a } = await shared('editor');
    const k = await device(board, kabir);
    addCard(a.doc, firstColumn(a.doc), { title: 'Book the hall' });
    const named = await aanya.api('POST', `/api/boards/${board}/versions`, { name: 'Plan agreed' });
    addCard(k.doc, firstColumn(k.doc), { title: 'Mistake' });
    await until(() => cardTitles(a.doc).includes('Mistake'), 'Kabir’s card at Aanya');

    const res = await kabir.api('POST', `/api/boards/${board}/versions/${named.body.version.id}/restore`);
    expect(res.status).toBe(200);
    expect(res.body.version).toMatchObject({ kind: 'restore', restoredFrom: named.body.version.id, authors: ['Kabir'], cards: 1 });
    for (const doc of [a.doc, k.doc]) await until(() => cardTitles(doc).join() === 'Book the hall', 'the restored board on each device');

    // Just before the restore, the board (with "Mistake") was saved as a version.
    const list = await versions(aanya, board);
    const before = list[1]!;
    expect(before).toMatchObject({ kind: 'auto', cards: 2 });
    await aanya.api('POST', `/api/boards/${board}/versions/${before.id}/restore`);
    for (const doc of [a.doc, k.doc]) await until(() => cardTitles(doc).sort().join() === 'Book the hall,Mistake', 'the restore undone');
  });

  it('restores a board nobody has open, and it stays restored', async () => {
    const { aanya, board, a } = await shared('editor');
    addCard(a.doc, firstColumn(a.doc), { title: 'Keep' });
    const named = await aanya.api('POST', `/api/boards/${board}/versions`, { name: 'Clean' });
    addCard(a.doc, firstColumn(a.doc), { title: 'Drop' });
    await until(() => (t.server.rooms as unknown as { rooms: Map<string, unknown> }).rooms.has(board), 'the room');
    open.splice(0).forEach((p) => p.destroy());
    await until(() => !(t.server.rooms as unknown as { rooms: Map<string, unknown> }).rooms.has(board), 'the board unloaded');

    expect((await aanya.api('POST', `/api/boards/${board}/versions/${named.body.version.id}/restore`)).status).toBe(200);
    await until(() => !(t.server.rooms as unknown as { rooms: Map<string, unknown> }).rooms.has(board), 'unloaded again');
    const again = await device(board, aanya);
    expect(cardTitles(again.doc)).toEqual(['Keep']);
  });

  it('lets viewers look back but not name or restore versions, and hides history from everyone else', async () => {
    const { kabir, board, a } = await shared('viewer');
    addCard(a.doc, firstColumn(a.doc), { title: 'Book the hall' });
    const outsider = await Person.signUp(t.http, 'Riya');
    await until(async () => (await versions(kabir, board)).length > 0, 'a version');
    const { versions: list } = (await kabir.api('GET', `/api/boards/${board}/versions`)).body;
    expect(list.length).toBeGreaterThan(0);
    expect((await kabir.api('GET', `/api/boards/${board}/versions/${list[0].id}`)).status).toBe(200);
    expect((await kabir.api('POST', `/api/boards/${board}/versions`, { name: 'Mine' })).status).toBe(403);
    expect((await kabir.api('POST', `/api/boards/${board}/versions/${list[0].id}/restore`)).status).toBe(403);
    expect((await outsider.api('GET', `/api/boards/${board}/versions`)).status).toBe(404);
    expect((await outsider.api('GET', `/api/boards/${board}/versions/${list[0].id}`)).status).toBe(404);
  });

  it('won’t show or restore a version of another board by its number', async () => {
    const one = await shared('editor');
    const two = await shared('editor');
    await until(async () => (await versions(two.aanya, two.board)).length > 0, 'a version');
    const theirs = (await versions(two.aanya, two.board))[0]!;
    expect((await one.aanya.api('GET', `/api/boards/${one.board}/versions/${theirs.id}`)).status).toBe(404);
    expect((await one.aanya.api('POST', `/api/boards/${one.board}/versions/${theirs.id}/restore`)).status).toBe(404);
  });

  it('thins old automatic versions to one an hour, then one a day, and keeps named ones', async () => {
    const { aanya, board } = await shared('editor');
    await until(async () => (await versions(aanya, board)).length === 1, 'the first version');
    const insert = (kind: string, age: string) =>
      t.pool.query(
        `INSERT INTO board_versions (board_id, kind, name, title, cards, state, created_at)
         VALUES ($1, $2, $3, 'Fest', 0, '\\x00', date_trunc('hour', now()) - $4::interval)`,
        [board, kind, kind === 'named' ? 'Kept' : null, age],
      );
    // Three in one hour two days ago, two on one day two weeks ago, and a named one among them.
    for (const age of ['48 hours', '47 hours 40 minutes', '47 hours 20 minutes']) await insert('auto', age);
    for (const age of ['14 days', '14 days -30 minutes']) await insert('auto', age);
    await insert('named', '14 days -1 hour');
    expect(await t.server.store.thinVersions(board)).toBe(3);
    const kinds = (await versions(aanya, board)).map((v) => v.kind);
    expect(kinds).toEqual(['auto', 'auto', 'named', 'auto']);
  });
});
