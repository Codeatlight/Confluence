'use client';

import { useEffect, useState } from 'react';
import * as Y from 'yjs';

import { BOARD_SCHEMA_VERSION, boardTitle, createBoardDoc, setBoardTitle } from '@confluence/board';

const SYNC_URL = process.env.NEXT_PUBLIC_SYNC_URL ?? 'http://localhost:3101';
/** Any well-formed board id: the server answers before it looks for the board. */
const CHECK_BOARD = '00000000-0000-4000-8000-000000000001';
/** How the sync server turns away a socket that brings no ticket, as this check's does. */
const CLOSE_NEEDS_TICKET = 4401;

type State = 'checking' | 'ok' | 'fail';
interface Row {
  label: string;
  state: State;
  detail: string;
}

/** Two board copies edited apart, then merged both ways, as the sync server does. */
function mergeCheck(): Row {
  const a = createBoardDoc();
  const b = createBoardDoc();
  setBoardTitle(a, 'Fest planning');
  setBoardTitle(b, 'Sprint 4');
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  const same = boardTitle(a) === boardTitle(b);
  return {
    label: 'Merging (Yjs)',
    state: same ? 'ok' : 'fail',
    detail: same ? `Two copies edited apart both settled on "${boardTitle(a)}"` : 'Copies disagree after merging',
  };
}

/** Whether the service worker is in control and how much of the app it keeps on this device. */
async function offlineCheck(): Promise<Row> {
  const label = 'Offline mode';
  if (process.env.NODE_ENV !== 'production') {
    return { label, state: 'ok', detail: 'Off in development; run the production build (npm start) to try it' };
  }
  if (!('serviceWorker' in navigator)) return { label, state: 'fail', detail: 'This browser has no service workers' };
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
  ]);
  if (!registration) return { label, state: 'fail', detail: 'The service worker did not start' };
  const names = (await caches.keys()).filter((k) => k.startsWith('confluence-'));
  const files = names.length ? (await (await caches.open(names[0]!)).keys()).length : 0;
  return { label, state: 'ok', detail: `The app is kept on this device (${files} files), so it opens with no connection` };
}

export function SystemCheck() {
  const [health, setHealth] = useState<Row>({ label: 'Sync server', state: 'checking', detail: 'Asking…' });
  const [database, setDatabase] = useState<Row>({ label: 'Database', state: 'checking', detail: 'Waiting for the sync server…' });
  const [socket, setSocket] = useState<Row>({ label: 'Live connection', state: 'checking', detail: 'Connecting…' });
  const [merge, setMerge] = useState<Row | null>(null);
  const [offline, setOffline] = useState<Row>({ label: 'Offline mode', state: 'checking', detail: 'Looking for the service worker…' });

  useEffect(() => {
    setMerge(mergeCheck());
    void offlineCheck().then(setOffline);

    const controller = new AbortController();
    fetch(`${SYNC_URL}/health`, { signal: controller.signal })
      .then(async (res) => {
        const body = (await res.json()) as { database: string; schemaVersion: number };
        const versionOk = body.schemaVersion === BOARD_SCHEMA_VERSION;
        setHealth({
          label: 'Sync server',
          state: versionOk ? 'ok' : 'fail',
          detail: versionOk ? `Answering at ${SYNC_URL}` : `Board version ${body.schemaVersion}, this app expects ${BOARD_SCHEMA_VERSION}`,
        });
        setDatabase({
          label: 'Database',
          state: body.database === 'up' ? 'ok' : 'fail',
          detail: body.database === 'up' ? 'PostgreSQL is up' : 'PostgreSQL is not answering',
        });
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        setHealth({ label: 'Sync server', state: 'fail', detail: `No answer from ${SYNC_URL}` });
        setDatabase({ label: 'Database', state: 'fail', detail: 'Unknown: the sync server is not answering' });
      });

    const ws = new WebSocket(`${SYNC_URL.replace(/^http/, 'ws')}/sync/${CHECK_BOARD}`);
    // A board opens only with a ticket, and this check has none. Being turned away with 4401
    // (or completing the 101 upgrade when a reverse proxy holds custom close frames) proves the
    // server accepted a WebSocket from this origin.
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    ws.onopen = () => {
      openTimer = setTimeout(() => {
        ws.onclose = null;
        ws.close(1000);
        setSocket({ label: 'Live connection', state: 'ok', detail: 'The sync server answers over WebSocket' });
      }, 1500);
    };
    ws.onclose = (event) => {
      clearTimeout(openTimer);
      if (event.code === CLOSE_NEEDS_TICKET) {
        setSocket({ label: 'Live connection', state: 'ok', detail: 'The sync server answers over WebSocket' });
        return;
      }
      const why = event.code === 1006 ? 'The socket could not open' : `The server closed the socket (code ${event.code})`;
      setSocket({ label: 'Live connection', state: 'fail', detail: why });
    };

    return () => {
      clearTimeout(openTimer);
      controller.abort();
      // Closing a socket that is still connecting logs a browser warning; close it once open.
      if (ws.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close();
      else ws.close();
      ws.onclose = null;
    };
  }, []);

  const rows: Row[] = [
    { label: 'Web app', state: 'ok', detail: 'Next.js is serving this page' },
    health,
    database,
    socket,
    merge ?? { label: 'Merging (Yjs)', state: 'checking', detail: 'Running…' },
    offline,
  ];

  return (
    <ul className="checks" aria-live="polite">
      {rows.map((row) => (
        <li key={row.label} data-state={row.state}>
          <span className="mark" aria-hidden="true" />
          <span className="label-col">{row.label}</span>
          <span className="detail">
            <span className="visually-hidden">{row.state === 'ok' ? 'Working: ' : row.state === 'fail' ? 'Problem: ' : 'Checking: '}</span>
            {row.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}
