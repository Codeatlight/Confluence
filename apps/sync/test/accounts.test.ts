import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

import { MESSAGE_ACCESS, MESSAGE_SAVED, addCard, initBoard, readBoard } from '@confluence/board';
import * as decoding from 'lib0/decoding';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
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
  // Every role the server has told this device it has, oldest first.
  const roles: string[] = [];
  provider.messageHandlers[MESSAGE_ACCESS] = (_encoder, decoder) => void roles.push(decoding.readVarString(decoder));
  open.push(provider);
  await new Promise<void>((resolve) => provider.once('sync', () => resolve()));
  return { doc, provider, roles };
}

const titles = (doc: Y.Doc) => readBoard(doc).columns.flatMap((c) => c.cards.map((card) => card.title)).sort();

function serverDoc(boardId: string) {
  return (t.server.rooms as unknown as { rooms: Map<string, { doc: Y.Doc }> }).rooms.get(boardId)?.doc;
}

/** A board Alice has made and synced, so she owns it. */
async function boardOf(owner: Person) {
  const board = randomUUID();
  const a = await device(board, owner);
  initBoard(a.doc, { title: 'Spring fest' });
  await until(() => serverDoc(board) !== undefined && readBoard(serverDoc(board)!).columns.length === 3, 'the board on the server');
  return { board, a };
}

async function invite(owner: Person, board: string, role: 'editor' | 'viewer') {
  const res = await owner.api('POST', `/api/boards/${board}/invites`, { role });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('accounts', () => {
  it('signing up starts a session in an HttpOnly cookie, and the password is stored only as a hash', async () => {
    const person = await Person.signUp(t.http, 'Aanya');
    const me = await person.api('GET', '/api/me');
    expect(me.body.user).toMatchObject({ name: 'Aanya', email: person.email });

    const signin = await new Person(t.http, 'x').api('POST', '/api/auth/signin', { email: person.email, password: person.password });
    const cookie = signin.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);

    const { rows } = await t.pool.query('SELECT password_hash FROM users WHERE email = $1', [person.email]);
    expect(rows[0].password_hash).toMatch(/^scrypt\$/);
    expect(rows[0].password_hash).not.toContain(person.password);
    // Sessions are stored as hashes too: the cookie's token is nowhere in the table.
    const token = person.cookie.split('=')[1]!;
    const sessions = await t.pool.query("SELECT encode(token_hash, 'escape') AS h FROM sessions");
    expect(sessions.rows.some((r) => String(r.h).includes(token))).toBe(false);
  });

  it('one account per email, whatever the capitals', async () => {
    const person = await Person.signUp(t.http, 'Kabir');
    const again = await new Person(t.http, 'Kabir').api('POST', '/api/auth/signup', {
      name: 'Kabir',
      email: person.email.toUpperCase(),
      password: 'another long password',
    });
    expect(again.status).toBe(409);
  });

  it('refuses a short password and a malformed email', async () => {
    const p = new Person(t.http, 'Riya');
    expect((await p.api('POST', '/api/auth/signup', { name: 'Riya', email: p.email, password: 'short' })).status).toBe(400);
    expect((await p.api('POST', '/api/auth/signup', { name: 'Riya', email: 'riya', password: 'long enough password' })).status).toBe(400);
  });

  it('a wrong password and an unknown email get the same answer', async () => {
    const person = await Person.signUp(t.http, 'Dev');
    const wrong = await new Person(t.http, 'x').api('POST', '/api/auth/signin', { email: person.email, password: 'not the password' });
    const unknown = await new Person(t.http, 'x').api('POST', '/api/auth/signin', { email: 'nobody@example.com', password: 'whatever it is' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('signing out ends the session on the server, not just in the browser', async () => {
    const person = await Person.signUp(t.http, 'Meera');
    const old = person.cookie;
    await person.api('POST', '/api/auth/signout');
    expect(person.cookie).toBe('');
    const replay = await person.api('GET', '/api/me', undefined, { Cookie: old });
    expect(replay.status).toBe(401);
  });

  it('refuses changes sent from another site or not as JSON', async () => {
    const person = await Person.signUp(t.http, 'Ishaan');
    const evil = await person.api('POST', '/api/auth/signout', {}, { Origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    const form = await person.api('POST', '/api/auth/signout', {}, { 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(form.status).toBe(415);
    expect((await person.api('GET', '/api/me')).status).toBe(200);
  });

  it('slows down guessing: too many wrong passwords for one account are refused for a while', async () => {
    const person = await Person.signUp(t.http, 'Zoya');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await new Person(t.http, 'x').api('POST', '/api/auth/signin', { email: person.email, password: `guess number ${i}` })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('boards and who can open them', () => {
  it('the first person to sync a board owns it; anyone else is turned away', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const mallory = await Person.signUp(t.http, 'Mallory');
    const { board } = await boardOf(alice);

    const mine = await alice.api('GET', '/api/boards');
    expect(mine.body.boards).toContainEqual(expect.objectContaining({ id: board, name: 'Spring fest', role: 'owner' }));

    expect((await mallory.api('GET', `/api/boards/${board}/access`)).body).toEqual({ role: null });
    // Even with a validly signed ticket for the board, the socket checks membership itself.
    const ws = new WebSocket(`${t.ws}/${board}?ticket=${t.server.tickets.issue(mallory.id, board)}`);
    const [code] = (await once(ws, 'close')) as [number];
    expect(code).toBe(4403);
    expect((await mallory.api('GET', `/api/boards/${board}/members`)).status).toBe(404);
  });

  it('an editor invited by link edits alongside the owner', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const bob = await Person.signUp(t.http, 'Bob');
    const { board, a } = await boardOf(alice);
    const token = await invite(alice, board, 'editor');

    const preview = await bob.api('GET', `/api/invites/${token}`);
    expect(preview.body).toMatchObject({ boardName: 'Spring fest', role: 'editor', invitedBy: 'Alice', usable: true });
    expect((await bob.api('POST', `/api/invites/${token}/accept`)).body).toEqual({ boardId: board, role: 'editor' });

    const b = await device(board, bob);
    await until(() => readBoard(b.doc).columns.length === 3, 'the board on Bob’s device');
    addCard(b.doc, readBoard(b.doc).columns[0]!.id, { title: 'From Bob' });
    await until(() => titles(a.doc).includes('From Bob'), 'Bob’s card on Alice’s device');

    const members = await alice.api('GET', `/api/boards/${board}/members`);
    expect(members.body.members.map((m: { name: string; role: string }) => [m.name, m.role])).toEqual([
      ['Alice', 'owner'],
      ['Bob', 'editor'],
    ]);
  });

  it('a viewer sees edits live, but what a viewer sends is dropped by the server', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const carol = await Person.signUp(t.http, 'Carol');
    const { board, a } = await boardOf(alice);
    await carol.api('POST', `/api/invites/${await invite(alice, board, 'viewer')}/accept`);

    const c = await device(board, carol);
    await until(() => readBoard(c.doc).columns.length === 3, 'the board on Carol’s device');
    // A modified client could edit its own copy; the server must not take it.
    addCard(c.doc, readBoard(c.doc).columns[0]!.id, { title: 'Sneaky edit' });
    addCard(a.doc, readBoard(a.doc).columns[0]!.id, { title: 'From Alice' });
    await until(() => titles(c.doc).includes('From Alice'), 'Alice’s card on Carol’s device');
    await new Promise((r) => setTimeout(r, 200));
    expect(titles(serverDoc(board)!)).toEqual(['From Alice']);
    expect(titles(a.doc)).toEqual(['From Alice']);
  });

  it('the owner can upgrade a viewer to editor, and it applies without reconnecting', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const carol = await Person.signUp(t.http, 'Carol');
    const { board, a } = await boardOf(alice);
    await carol.api('POST', `/api/invites/${await invite(alice, board, 'viewer')}/accept`);
    const c = await device(board, carol);
    await until(() => readBoard(c.doc).columns.length === 3, 'the board on Carol’s device');

    expect(c.roles).toEqual(['viewer']);
    expect((await alice.api('PATCH', `/api/boards/${board}/members/${carol.id}`, { role: 'editor' })).status).toBe(200);
    // Her screen is told straight away, so it can offer editing without a reload.
    await until(() => c.roles.at(-1) === 'editor', 'the new role to reach Carol');
    addCard(c.doc, readBoard(c.doc).columns[0]!.id, { title: 'Now I can edit' });
    await until(() => titles(a.doc).includes('Now I can edit'), 'Carol’s card on Alice’s device');
  });

  it('a viewer link never demotes someone who can already edit', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const bob = await Person.signUp(t.http, 'Bob');
    const { board } = await boardOf(alice);
    await bob.api('POST', `/api/invites/${await invite(alice, board, 'editor')}/accept`);
    const res = await bob.api('POST', `/api/invites/${await invite(alice, board, 'viewer')}/accept`);
    expect(res.body.role).toBe('editor');
    const owner = await alice.api('POST', `/api/invites/${await invite(alice, board, 'viewer')}/accept`);
    expect(owner.body.role).toBe('owner');
  });

  it('only the owner manages links and people', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const bob = await Person.signUp(t.http, 'Bob');
    const { board } = await boardOf(alice);
    await bob.api('POST', `/api/invites/${await invite(alice, board, 'editor')}/accept`);
    expect((await bob.api('POST', `/api/boards/${board}/invites`, { role: 'editor' })).status).toBe(403);
    expect((await bob.api('GET', `/api/boards/${board}/invites`)).status).toBe(403);
    expect((await bob.api('PATCH', `/api/boards/${board}/members/${alice.id}`, { role: 'viewer' })).status).toBe(403);
    // Not even the owner can demote or remove themself and leave the board ownerless.
    expect((await alice.api('PATCH', `/api/boards/${board}/members/${alice.id}`, { role: 'viewer' })).status).toBe(404);
    expect((await alice.api('DELETE', `/api/boards/${board}/members/${alice.id}`)).status).toBe(400);
  });

  it('a turned-off link stops working', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const bob = await Person.signUp(t.http, 'Bob');
    const { board } = await boardOf(alice);
    const token = await invite(alice, board, 'editor');
    const [link] = (await alice.api('GET', `/api/boards/${board}/invites`)).body.invites;
    expect((await alice.api('DELETE', `/api/boards/${board}/invites/${link.id}`)).status).toBe(200);

    expect((await bob.api('GET', `/api/invites/${token}`)).body.usable).toBe(false);
    expect((await bob.api('POST', `/api/invites/${token}/accept`)).status).toBe(410);
    expect((await bob.api('GET', `/api/boards/${board}/access`)).body.role).toBeNull();
  });

  it('removing someone closes their open connection at once', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const bob = await Person.signUp(t.http, 'Bob');
    const { board } = await boardOf(alice);
    await bob.api('POST', `/api/invites/${await invite(alice, board, 'editor')}/accept`);
    const b = await device(board, bob);
    const closed = new Promise<number>((resolve) => b.provider.once('connection-close', (event) => resolve(event?.code ?? 0)));

    expect((await alice.api('DELETE', `/api/boards/${board}/members/${bob.id}`)).status).toBe(200);
    expect(await closed).toBe(4403);
    expect((await bob.api('GET', `/api/boards/${board}/access`)).body.role).toBeNull();
  });

  it('anyone but the owner can leave a board', async () => {
    const alice = await Person.signUp(t.http, 'Alice');
    const bob = await Person.signUp(t.http, 'Bob');
    const { board } = await boardOf(alice);
    await bob.api('POST', `/api/invites/${await invite(alice, board, 'viewer')}/accept`);
    expect((await bob.api('DELETE', `/api/boards/${board}/members/${bob.id}`)).status).toBe(200);
    expect((await bob.api('GET', '/api/boards')).body.boards).toEqual([]);
  });
});
