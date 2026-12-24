import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';

import { MESSAGE_ACCESS, MESSAGE_SAVED, boardTitle, readBoard, revertUpdate } from '@confluence/board';

import type { Role } from './accounts';
import type { BoardStore, VersionInfo, VersionKind } from './storage';

// Message types of the standard Yjs WebSocket protocol, so the browser can use y-websocket.
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_QUERY_AWARENESS = 3;

/** Updates kept as separate rows before they are merged into one. */
const COMPACT_AFTER = 200;
/** Saves are confirmed to the browsers at most this often. */
const CONFIRM_EVERY_MS = 150;
/** Largest presence state relayed to others, as JSON characters (a pointer, a caret and a name fit in 400). */
const MAX_PRESENCE_CHARS = 2048;
/** Largest presence message read at all, before the parts nobody else needs are dropped. */
const MAX_PRESENCE_INPUT_CHARS = 16_384;
/**
 * Presence fields that matter only to the tab that set them and are not relayed. The editor's
 * caret plugin keeps `lastSelection`, one entry per text the tab has been in, which grows with
 * every card opened.
 */
const PRIVATE_PRESENCE = ['lastSelection'];
/** Presence ids one socket may own. A tab uses one; a few more allow for reconnects. */
const MAX_PRESENCE_IDS = 4;

export interface RoomOptions {
  /** How long an empty room stays in memory, in case someone reconnects. */
  unloadAfterMs?: number;
  /** A version is saved once the board has been quiet this long after a change. */
  versionQuietMs?: number;
  /** ...or this long after the first change since the last version, during long sessions. */
  versionEveryMs?: number;
  log?: (message: string) => void;
}

/**
 * One board held in memory while anyone is connected to it. It owns the authoritative copy of
 * the document for this server, relays every change to the other people in the room, and
 * appends each change to PostgreSQL before forgetting about it.
 */
export class Room {
  readonly doc = new Y.Doc({ gc: true });
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  /** Each open socket: who it is, what they may do, and the presence ids it owns. */
  readonly conns = new Map<WebSocket, Conn>();
  /** Which socket owns each presence id, so one person can't overwrite another's presence. */
  private readonly presenceOwners = new Map<number, WebSocket>();
  private writes: Promise<void> = Promise.resolve();
  private unsaved = 0;
  private failed = false;
  private lastTitle: string | null = null;
  /** Snapshot of everything PostgreSQL holds for this board, sent so browsers know what is safe. */
  private saved: Y.Snapshot | null = null;
  private confirmTimer: ReturnType<typeof setTimeout> | undefined;
  private unloadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Changes since the last saved version: who made them, and when the first one came. */
  private readonly authors = new Map<string, string>();
  private changedAt: number | null = null;
  private versionTimer: ReturnType<typeof setTimeout> | undefined;
  /** Versions are saved one at a time, in order. */
  private versioning: Promise<unknown> = Promise.resolve();
  loaded: Promise<void>;

  constructor(
    readonly boardId: string,
    private readonly store: BoardStore,
    private readonly options: Required<RoomOptions>,
    private readonly onEmpty: (room: Room) => void,
  ) {
    // The server is not a person: it has no presence of its own.
    this.awareness.setLocalState(null);
    this.loaded = this.load();

    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'load') return;
      this.broadcast(encodeMessage(MESSAGE_SYNC, (e) => syncProtocol.writeUpdate(e, update)), origin);
      this.persist(update);
      this.changed(origin);
    });

    this.awareness.on('update', ({ added, updated, removed }: AwarenessChange) => {
      const changed = [...added, ...updated, ...removed];
      const message = encodeMessage(MESSAGE_AWARENESS, (e) =>
        encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed)),
      );
      this.broadcast(message, null);
    });
  }

  private async load() {
    await this.store.ensureBoard(this.boardId);
    const { update } = await this.store.load(this.boardId);
    if (update) Y.applyUpdate(this.doc, update, 'load');
    this.lastTitle = boardTitle(this.doc);
    this.saved = Y.snapshot(this.doc);
    // A board with content but no history yet (made before history existed, or never saved
    // as a version) starts its history with how it is now.
    if (update && !(await this.store.hasVersions(this.boardId))) await this.saveVersion('auto', { authors: [] });
  }

  // ---- Connections ------------------------------------------------------------------------

  /** Starts the sync handshake with a newly connected browser. */
  join(conn: WebSocket, user: { id: string; name: string }, role: Role) {
    clearTimeout(this.unloadTimer);
    this.conns.set(conn, { userId: user.id, name: user.name, role, presence: new Set() });
    send(conn, encodeMessage(MESSAGE_ACCESS, (e) => encoding.writeVarString(e, role)));
    // Step 1: "here is what I have; send me what I lack". The browser answers with step 2 and
    // sends its own step 1, which this room answers in handle().
    send(conn, encodeMessage(MESSAGE_SYNC, (e) => syncProtocol.writeSyncStep1(e, this.doc)));
    const present = [...this.awareness.getStates().keys()];
    if (present.length) {
      send(conn, encodeMessage(MESSAGE_AWARENESS, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, present))));
    }
    // What is already stored, so a browser holding changes the server saved last time can stop
    // counting them as waiting.
    if (this.saved && !this.failed) send(conn, this.savedMessage(this.saved));
  }

  /** Handles one binary message. Throws on a malformed one; the caller closes that socket. */
  handle(conn: WebSocket, data: Uint8Array) {
    const decoder = decoding.createDecoder(data);
    const type = decoding.readVarUint(decoder);
    if (type === MESSAGE_SYNC && this.conns.get(conn)?.role === 'viewer') {
      // A viewer may ask for the board (step 1) but whatever it sends back is dropped, so a
      // modified client can't change a board it may only read.
      const syncType = decoding.readVarUint(decoder);
      if (syncType === syncProtocol.messageYjsSyncStep1) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncStep1(decoder, encoder, this.doc);
        send(conn, encoding.toUint8Array(encoder));
      } else if (syncType === syncProtocol.messageYjsSyncStep2 || syncType === syncProtocol.messageYjsUpdate) {
        decoding.readVarUint8Array(decoder);
      } else {
        throw new Error(`Unknown sync message ${syncType}`);
      }
    } else if (type === MESSAGE_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, this.doc, conn);
      // Only step 1 needs an answer; the encoder holds more than the type byte when it does.
      if (encoding.length(encoder) > 1) send(conn, encoding.toUint8Array(encoder));
    } else if (type === MESSAGE_AWARENESS) {
      this.applyPresence(conn, decoding.readVarUint8Array(decoder));
    } else if (type === MESSAGE_QUERY_AWARENESS) {
      const present = [...this.awareness.getStates().keys()];
      send(conn, encodeMessage(MESSAGE_AWARENESS, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, present))));
    } else {
      throw new Error(`Unknown message type ${type}`);
    }
  }

  /**
   * Applies a browser's presence (its cursor, the card it has open), after checking it. Each
   * presence id belongs to the first socket that used it, and entries for ids owned by another
   * socket are dropped. The name and id shown to others are always the ones this server knows
   * for the socket, whatever the browser claimed, so nobody can appear as someone else.
   */
  private applyPresence(conn: WebSocket, update: Uint8Array) {
    const info = this.conns.get(conn);
    if (!info) return;
    const decoder = decoding.createDecoder(update);
    const count = decoding.readVarUint(decoder);
    const kept: Array<[number, number, string]> = [];
    for (let i = 0; i < count; i++) {
      const clientId = decoding.readVarUint(decoder);
      const clock = decoding.readVarUint(decoder);
      const json = decoding.readVarString(decoder);
      const owner = this.presenceOwners.get(clientId);
      if (owner && owner !== conn) continue;
      if (!owner && info.presence.size >= MAX_PRESENCE_IDS) continue;
      if (json.length > MAX_PRESENCE_INPUT_CHARS) continue;
      const state: unknown = JSON.parse(json);
      if (state !== null && (typeof state !== 'object' || Array.isArray(state))) continue;
      let stamped: string;
      if (state === null) stamped = 'null';
      else {
        const shared: Record<string, unknown> = { ...(state as Record<string, unknown>) };
        for (const key of PRIVATE_PRESENCE) delete shared[key];
        shared.user = { id: info.userId, name: info.name };
        stamped = JSON.stringify(shared);
        if (stamped.length > MAX_PRESENCE_CHARS) continue;
      }
      if (!owner) {
        this.presenceOwners.set(clientId, conn);
        info.presence.add(clientId);
      }
      kept.push([clientId, clock, stamped]);
    }
    if (!kept.length) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, kept.length);
    for (const [clientId, clock, json] of kept) {
      encoding.writeVarUint(encoder, clientId);
      encoding.writeVarUint(encoder, clock);
      encoding.writeVarString(encoder, json);
    }
    awarenessProtocol.applyAwarenessUpdate(this.awareness, encoding.toUint8Array(encoder), conn);
  }

  leave(conn: WebSocket) {
    const info = this.conns.get(conn);
    if (!info) return;
    this.conns.delete(conn);
    for (const id of info.presence) this.presenceOwners.delete(id);
    awarenessProtocol.removeAwarenessStates(this.awareness, [...info.presence], null);
    this.unloadIfEmpty();
  }

  /** API calls working on the board while nobody may be connected (see Rooms.use). */
  busy = 0;

  /** Starts the unload countdown if nobody is connected. */
  unloadIfEmpty() {
    if (this.conns.size > 0 || this.busy > 0) return;
    clearTimeout(this.unloadTimer);
    this.unloadTimer = setTimeout(() => this.onEmpty(this), this.options.unloadAfterMs);
    this.unloadTimer.unref?.();
  }

  /** Applies a role change to the person's open sockets at once; null closes them. */
  setAccess(userId: string, role: Role | null) {
    for (const [conn, info] of this.conns) {
      if (info.userId !== userId) continue;
      if (role) {
        info.role = role;
        send(conn, encodeMessage(MESSAGE_ACCESS, (e) => encoding.writeVarString(e, role)));
      } else conn.close(CLOSE_NO_ACCESS, 'Your access to this board was removed');
    }
  }

  private broadcast(message: Uint8Array, except: unknown) {
    for (const conn of this.conns.keys()) if (conn !== except) send(conn, message);
  }

  // ---- Saving -----------------------------------------------------------------------------

  /** Writes are chained so they reach the database in the order they happened. */
  private persist(update: Uint8Array) {
    // The document now holds this update and every earlier one, and each earlier one is written
    // before this one, so once this write lands the snapshot describes what is stored.
    const after = Y.snapshot(this.doc);
    this.writes = this.writes.then(async () => {
      try {
        await this.store.append(this.boardId, update);
        if (!this.failed) this.confirm(after);
        const title = boardTitle(this.doc);
        if (title !== this.lastTitle) {
          this.lastTitle = title;
          await this.store.rename(this.boardId, title);
        }
        if (++this.unsaved >= COMPACT_AFTER) {
          this.unsaved = 0;
          await this.store.compact(this.boardId);
        }
      } catch (err) {
        // The change is still in memory and on the devices; the full state is written on unload.
        this.failed = true;
        this.options.log(`Saving board ${this.boardId} failed: ${(err as Error).message}`);
      }
    });
  }

  /** Tells every browser in the room what is now stored, batching bursts of saves. */
  private confirm(snapshot: Y.Snapshot) {
    this.saved = snapshot;
    if (this.confirmTimer) return;
    this.confirmTimer = setTimeout(() => {
      this.confirmTimer = undefined;
      if (this.saved && !this.failed) this.broadcast(this.savedMessage(this.saved), null);
    }, CONFIRM_EVERY_MS);
    this.confirmTimer.unref?.();
  }

  private savedMessage(snapshot: Y.Snapshot) {
    return encodeMessage(MESSAGE_SAVED, (e) => encoding.writeVarUint8Array(e, Y.encodeSnapshot(snapshot)));
  }

  // ---- History ----------------------------------------------------------------------------

  /** Notes a change for the next version, and when that version will be saved. */
  private changed(origin: unknown) {
    const info = this.conns.get(origin as WebSocket);
    if (info) this.authors.set(info.userId, info.name);
    const now = Date.now();
    this.changedAt ??= now;
    clearTimeout(this.versionTimer);
    const wait = Math.max(0, Math.min(this.options.versionQuietMs, this.changedAt + this.options.versionEveryMs - now));
    this.versionTimer = setTimeout(() => {
      this.saveVersion('auto').catch((err: Error) => this.options.log(`Saving a version of ${this.boardId} failed: ${err.message}`));
    }, wait);
    this.versionTimer.unref?.();
  }

  /**
   * Saves the board as it is now as a version. An automatic one is skipped when nothing changed
   * since the last version. Returns the version, or null when skipped.
   */
  saveVersion(kind: VersionKind, extra: { name?: string; authors?: string[]; restoredFrom?: string; by?: { id: string; name: string } } = {}): Promise<VersionInfo | null> {
    const next = this.versioning.then(async () => {
      if (kind === 'auto' && this.changedAt === null && extra.authors === undefined) return null;
      clearTimeout(this.versionTimer);
      // Whoever names a version is listed with it, after anyone whose changes it holds.
      if (extra.by) {
        this.authors.delete(extra.by.id);
        this.authors.set(extra.by.id, extra.by.name);
      }
      const authors = extra.authors ?? [...this.authors.values()];
      this.authors.clear();
      this.changedAt = null;
      const state = Y.encodeStateAsUpdate(this.doc);
      const view = readBoard(this.doc);
      const cards = view.columns.reduce((n, c) => n + c.cards.length, 0);
      return this.store.saveVersion(this.boardId, { kind, name: extra.name, authors, restoredFrom: extra.restoredFrom, title: view.title, cards, state });
    });
    this.versioning = next.catch(() => {});
    return next;
  }

  /**
   * Takes the board back to a saved version, for everyone. The board as it was just before is
   * kept as a version first, so a restore can itself be undone by restoring that one. The
   * change goes out as ordinary edits, so devices that are offline merge it when they return.
   */
  async restore(versionId: string, by: { id: string; name: string }): Promise<VersionInfo | null> {
    const version = await this.store.version(this.boardId, versionId);
    if (!version) return null;
    await this.saveVersion('auto');
    Y.applyUpdate(this.doc, revertUpdate(this.doc, version.state), 'restore');
    // The restore is its own version, by the person who made it, not part of the next one.
    this.authors.clear();
    this.authors.set(by.id, by.name);
    return this.saveVersion('restore', { restoredFrom: versionId });
  }

  /** Waits for pending writes, then stores the whole board once more if any write failed. */
  async flush() {
    await this.writes;
    if (this.failed) {
      await this.store.append(this.boardId, Y.encodeStateAsUpdate(this.doc));
      this.failed = false;
      this.saved = Y.snapshot(this.doc);
    }
    if (this.unsaved > 0) await this.store.touch(this.boardId).catch(() => {});
  }

  async destroy() {
    clearTimeout(this.unloadTimer);
    clearTimeout(this.confirmTimer);
    for (const conn of this.conns.keys()) conn.close(1001, 'Server shutting down');
    await this.flush();
    // Changes not yet in a version become one now, rather than waiting for a quiet minute.
    await this.saveVersion('auto').catch((err: Error) => this.options.log(`Saving a version of ${this.boardId} failed: ${err.message}`));
    this.awareness.destroy();
    this.doc.destroy();
  }
}

interface Conn {
  userId: string;
  name: string;
  role: Role;
  presence: Set<number>;
}

/** Close codes in the 4400s tell y-websocket not to reconnect; the app reads them. */
export const CLOSE_NEEDS_TICKET = 4401;
export const CLOSE_NO_ACCESS = 4403;

interface AwarenessChange {
  added: number[];
  updated: number[];
  removed: number[];
}

function encodeMessage(type: number, write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, type);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

function send(conn: WebSocket, message: Uint8Array) {
  if (conn.readyState !== conn.OPEN) return;
  conn.send(message, (err) => {
    if (err) conn.terminate();
  });
}

/** Every room this server holds, created on first use and unloaded once empty. */
export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly options: Required<RoomOptions>;

  constructor(
    private readonly store: BoardStore,
    options: RoomOptions = {},
  ) {
    this.options = {
      unloadAfterMs: options.unloadAfterMs ?? 30_000,
      versionQuietMs: options.versionQuietMs ?? 60_000,
      versionEveryMs: options.versionEveryMs ?? 10 * 60_000,
      log: options.log ?? ((m) => console.error(m)),
    };
  }

  get size() {
    return this.rooms.size;
  }

  get connections() {
    let n = 0;
    for (const room of this.rooms.values()) n += room.conns.size;
    return n;
  }

  /** The room for a board. Two people arriving at once share one room and one load. */
  get(boardId: string): Room {
    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Room(boardId, this.store, this.options, (empty) => void this.unload(empty));
      this.rooms.set(boardId, room);
      room.loaded.catch(() => this.rooms.delete(boardId));
    }
    return room;
  }

  private async unload(room: Room) {
    if (room.conns.size > 0 || room.busy > 0 || this.rooms.get(room.boardId) !== room) return;
    this.rooms.delete(room.boardId);
    try {
      await room.destroy();
    } catch (err) {
      this.options.log(`Unloading board ${room.boardId} failed: ${(err as Error).message}`);
    }
  }

  setAccess(boardId: string, userId: string, role: Role | null) {
    this.rooms.get(boardId)?.setAccess(userId, role);
  }

  /** Runs `fn` with the board loaded, whether or not anyone has it open, then lets it unload. */
  async use<T>(boardId: string, fn: (room: Room) => Promise<T>): Promise<T> {
    const room = this.get(boardId);
    room.busy++;
    try {
      await room.loaded;
      return await fn(room);
    } finally {
      room.busy--;
      room.unloadIfEmpty();
    }
  }

  async closeAll() {
    const all = [...this.rooms.values()];
    this.rooms.clear();
    await Promise.allSettled(all.map((r) => r.destroy()));
  }
}
