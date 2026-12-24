'use client';

import * as buffer from 'lib0/buffer';
import * as decoding from 'lib0/decoding';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { IndexeddbPersistence } from 'y-indexeddb';
import { Awareness } from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { MESSAGE_ACCESS, MESSAGE_SAVED, initBoard, onLocalChange, readBoard, stillPending, type BoardView } from '@confluence/board';

import { api, ApiError } from './api';
import { dbName, listBoards, saveSummary } from './boards-index';
import { currentSession, onSessionChange, sessionEnded } from './session';
import { seedSampleBoard } from './sample';

/** A live, sorted view of a board document that re-renders on every change. */
export function useBoardView(doc: Y.Doc | null): BoardView | null {
  const cache = useRef<{ doc: Y.Doc | null; version: number; view: BoardView | null }>({ doc: null, version: -1, view: null });
  const version = useRef(0);

  const subscribe = useMemo(
    () => (onChange: () => void) => {
      if (!doc) return () => {};
      const handler = () => {
        version.current++;
        onChange();
      };
      doc.on('update', handler);
      return () => doc.off('update', handler);
    },
    [doc],
  );

  return useSyncExternalStore(
    subscribe,
    () => {
      if (!doc) return null;
      const c = cache.current;
      if (c.doc !== doc || c.version !== version.current) {
        cache.current = { doc, version: version.current, view: readBoard(doc) };
      }
      return cache.current.view;
    },
    () => null,
  );
}

export interface OpenBoard {
  doc: Y.Doc;
  undo: Y.UndoManager;
  /** Who else is on the board and what they are doing (see presence.ts). */
  awareness: Awareness;
}

/**
 * The board's link to the server. `signed-out`: edits stay on this device until you sign in.
 * `no-access`: the board belongs to someone who hasn't shared it with you.
 */
export type SyncState = 'connecting' | 'online' | 'offline' | 'signed-out' | 'no-access';
export type Role = 'owner' | 'editor' | 'viewer';

const SYNC_URL = (process.env.NEXT_PUBLIC_SYNC_URL ?? 'http://localhost:3101').replace(/^http/, 'ws') + '/sync';

/**
 * This device's edits the server has not confirmed storing, kept in localStorage so the count
 * survives a reload while offline. The edits themselves are safe in IndexedDB either way; this
 * list only says which of them other devices cannot see yet.
 */
const pendingKey = (id: string) => `confluence:pending:${id}`;

function loadPending(id: string): Uint8Array[] {
  try {
    const raw = JSON.parse(localStorage.getItem(pendingKey(id)) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').map(buffer.fromBase64) : [];
  } catch {
    return [];
  }
}

function storePending(id: string, updates: Uint8Array[]) {
  try {
    if (updates.length === 0) localStorage.removeItem(pendingKey(id));
    else localStorage.setItem(pendingKey(id), JSON.stringify(updates.map(buffer.toBase64)));
  } catch {
    // Storage full or blocked: the count is lost on reload, the edits are not.
  }
}

/** How long a board opened from a link waits for the server before saying it can't load yet. */
const FIRST_LOAD_WAIT_MS = 4000;

/**
 * Opens a board: first from this device's storage (IndexedDB), so it shows at once and works
 * offline, then from the sync server, which merges in what other devices changed and sends them
 * what this one changed. Each change is saved on the device as it happens either way.
 */
export function useBoard(id: string) {
  const [open, setOpen] = useState<OpenBoard | null>(null);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [sync, setSync] = useState<SyncState>('connecting');
  /** True while a board opened from a link has not reached this device yet. */
  const [waiting, setWaiting] = useState(false);
  /** How many of this device's edits the server has not confirmed storing. */
  const [pending, setPending] = useState(0);
  /** Your role on this board: from the server, or remembered from last time while offline. */
  const [role, setRole] = useState<Role | null>(null);

  useEffect(() => {
    const doc = new Y.Doc();
    // Presence goes over the same socket as the board. Nothing is shared until the board is
    // open, and remote presence is cleared whenever the socket closes.
    const awareness = new Awareness(doc);
    awareness.setLocalState({});
    const persistence = new IndexeddbPersistence(dbName(id), doc);
    let provider: WebsocketProvider | null = null;
    let disposed = false;
    let undo: Y.UndoManager | null = null;
    let summaryTimer: ReturnType<typeof setTimeout> | undefined;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    let unsaved: Uint8Array[] = loadPending(id);
    setPending(unsaved.length);

    const pendingChanged = () => {
      setPending(unsaved.length);
      // Written at once: a reload or a closed tab right after an edit must not lose the count.
      storePending(id, unsaved);
    };
    const stopTracking = onLocalChange(doc, (update) => {
      unsaved.push(update);
      pendingChanged();
    });

    const summarise = () => {
      clearTimeout(summaryTimer);
      summaryTimer = setTimeout(() => {
        const view = readBoard(doc);
        const known = listBoards().find((b) => b.id === id);
        saveSummary({
          ...(known?.sample ? { sample: true } : {}),
          ...(known?.role ? { role: known.role } : {}),
          id,
          title: view.title,
          accent: view.accent,
          cards: view.columns.reduce((n, c) => n + c.cards.length, 0),
          columns: view.columns.length,
          updatedAt: Date.now(),
        });
      }, 250);
    };

    const hasBoard = () => doc.getMap('meta').has('createdAt');

    const ready = () => {
      if (disposed || undo) return;
      clearTimeout(waitTimer);
      setWaiting(false);
      // Only this person's edits are undoable; changes from other devices are not.
      undo = new Y.UndoManager(
        [doc.getMap('meta'), doc.getMap('columns'), doc.getMap('cards'), doc.getMap('labels'), doc.getMap('members'), doc.getMap('checklist')],
        { captureTimeout: 400 },
      );
      const track = () => setHistory({ canUndo: undo!.canUndo(), canRedo: undo!.canRedo() });
      undo.on('stack-item-added', track);
      undo.on('stack-item-popped', track);
      undo.on('stack-cleared', track);
      doc.on('update', summarise);
      summarise();
      setOpen({ doc, undo, awareness });
    };

    /** Set when the server has said this device can't sync (signed out, no access). */
    let blocked: 'signed-out' | 'no-access' | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let connecting = false;
    setRole(listBoards().find((b) => b.id === id)?.role ?? null);

    const remember = (next: Role | null) => {
      setRole(next);
      const known = listBoards().find((b) => b.id === id);
      if (known && known.role !== (next ?? undefined)) saveSummary({ ...known, role: next ?? undefined });
    };

    /**
     * Gets a ticket for the board's WebSocket from the API (which sees the session cookie) and
     * connects with it. Called at start, when the network returns, when the ticket expires, and
     * when you sign in. Offline or signed out, the board keeps working on this device.
     */
    const connect = async () => {
      if (disposed || connecting || !provider) return;
      clearTimeout(retryTimer);
      if (!navigator.onLine) return setSync('offline');
      if (currentSession().status === 'signed-out') {
        blocked = 'signed-out';
        return setSync('signed-out');
      }
      connecting = true;
      setSync('connecting');
      try {
        const access = await api<{ role: Role | null; ticket?: string }>('GET', `/api/boards/${id}/access`);
        if (disposed) return;
        if (!access.role || !access.ticket) {
          blocked = 'no-access';
          remember(null);
          return setSync('no-access');
        }
        blocked = null;
        remember(access.role);
        provider.params = { ticket: access.ticket };
        provider.connect();
      } catch (err) {
        if (disposed) return;
        if (err instanceof ApiError && err.status === 401) {
          sessionEnded();
          blocked = 'signed-out';
          setSync('signed-out');
        } else {
          // Server unreachable: try again shortly, keep working on the device meanwhile.
          setSync('offline');
          retryTimer = setTimeout(() => void connect(), 5000);
        }
      } finally {
        connecting = false;
      }
    };

    // A socket can stay open for a while after the network drops; follow the browser's own
    // online/offline signal so the screen says "Offline" at once and reconnects at once.
    const goOffline = () => {
      provider?.disconnect();
      setSync('offline');
    };
    const goOnline = () => void connect();
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    // Signing in (here or in another tab) connects; signing out stops syncing.
    const stopSession = onSessionChange(() => {
      const { status } = currentSession();
      if (status === 'signed-in' && blocked === 'signed-out') void connect();
      if (status === 'signed-out') {
        provider?.disconnect();
        blocked = 'signed-out';
        setSync('signed-out');
      }
    });

    void persistence.whenSynced.then(() => {
      if (disposed) return;
      provider = new WebsocketProvider(SYNC_URL, id, doc, { maxBackoffTime: 10_000, connect: false, awareness });
      provider.on('status', ({ status }: { status: string }) => {
        if (blocked) return;
        setSync(status === 'connected' ? 'online' : status === 'connecting' && navigator.onLine ? 'connecting' : 'offline');
      });
      provider.on('connection-close', (event: CloseEvent | null) => {
        // 4401: the ticket expired or is missing, so get a new one. 4403: access was removed.
        if (event?.code === 4401) void connect();
        else if (event?.code === 4403) {
          blocked = 'no-access';
          remember(null);
          setSync('no-access');
        } else if (!blocked) setSync('offline');
      });
      // The server's word on what it has stored; edits it contains stop counting as waiting.
      provider.messageHandlers[MESSAGE_SAVED] = (_encoder, decoder) => {
        const before = unsaved.length;
        unsaved = stillPending(unsaved, decoding.readVarUint8Array(decoder));
        if (unsaved.length !== before) pendingChanged();
      };
      // The server says what you may do when you join, and again if the owner changes it.
      provider.messageHandlers[MESSAGE_ACCESS] = (_encoder, decoder) => {
        const next = decoding.readVarString(decoder);
        if (next === 'owner' || next === 'editor' || next === 'viewer') remember(next);
      };
      void connect();

      const known = listBoards().find((b) => b.id === id);
      if (hasBoard()) {
        ready();
      } else if (known) {
        // Created on this device: set it up now, offline or signed out or not.
        if (known.sample) seedSampleBoard(doc);
        else initBoard(doc, { title: known.title });
        ready();
      } else {
        // Opened from a link: the board lives on the server. Setting up an empty one here would
        // add a second set of columns when the real board arrives, so wait for it.
        provider.once('sync', () => {
          if (disposed) return;
          if (!hasBoard()) initBoard(doc, { title: 'Untitled board' });
          ready();
        });
        waitTimer = setTimeout(() => !disposed && !undo && setWaiting(true), FIRST_LOAD_WAIT_MS);
      }
    });

    return () => {
      disposed = true;
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      stopSession();
      clearTimeout(retryTimer);
      stopTracking();
      clearTimeout(summaryTimer);
      clearTimeout(waitTimer);
      doc.off('update', summarise);
      undo?.destroy();
      provider?.destroy();
      awareness.destroy();
      void persistence.destroy();
      doc.destroy();
      setOpen(null);
      setSync('connecting');
      setPending(0);
    };
  }, [id]);

  return { open, sync, waiting, pending, role, ...history };
}
