'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { newId } from '@confluence/board';

import { api } from '@/lib/api';
import { dbName, listBoards, removeSummary, saveSummary, useBoards, type BoardSummary } from '@/lib/boards-index';
import { timeAgo } from '@/lib/format';
import { SAMPLE_TITLE } from '@/lib/sample';
import { useSession } from '@/lib/session';

import { Eye, Plus, Trash } from './icons';
import { Shell } from './shell';

/** A board in your account, from GET /api/boards. */
interface AccountBoard {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
  updatedAt: string;
  owner: string | null;
}

type Row = BoardSummary & { inAccount: boolean; owner?: string | null; deviceCopy: boolean };

export function BoardsHome() {
  const local = useBoards();
  const session = useSession();
  const [account, setAccount] = useState<AccountBoard[] | null>(null);

  // Signed in: the boards in your account, including ones shared with you that aren't on this
  // device yet. Offline, the list is just what this device has.
  useEffect(() => {
    if (session.status !== 'signed-in') {
      setAccount(null);
      return;
    }
    let live = true;
    api<{ boards: AccountBoard[] }>('GET', '/api/boards').then(
      (res) => live && setAccount(res.boards),
      () => live && setAccount(null),
    );
    return () => {
      live = false;
    };
  }, [session.status]);

  const inAccount = new Map((account ?? []).map((b) => [b.id, b]));
  const boards: Row[] = [
    ...local.map((b) => {
      const remote = inAccount.get(b.id);
      return { ...b, role: remote?.role ?? b.role, owner: remote?.owner, inAccount: Boolean(remote), deviceCopy: true };
    }),
    ...(account ?? [])
      .filter((b) => !local.some((l) => l.id === b.id))
      .map((b) => ({
        id: b.id,
        title: b.name,
        accent: 'river' as const,
        cards: -1,
        columns: -1,
        updatedAt: Date.parse(b.updatedAt),
        role: b.role,
        owner: b.owner,
        inAccount: true,
        deviceCopy: false,
      })),
  ];
  const router = useRouter();
  const [name, setName] = useState('');
  const [doomed, setDoomed] = useState<Row | null>(null);
  const confirmRef = useRef<HTMLDialogElement>(null);

  // A new device starts with the sample board, so there is something to try at once.
  useEffect(() => {
    if (listBoards().length === 0 && !localStorage.getItem('confluence:seeded')) {
      localStorage.setItem('confluence:seeded', '1');
      saveSummary({ id: newId(), title: SAMPLE_TITLE, accent: 'river', cards: -1, columns: 5, updatedAt: Date.now(), sample: true });
    }
  }, []);

  useEffect(() => {
    if (doomed) confirmRef.current?.showModal();
  }, [doomed]);

  const create = () => {
    const title = name.replace(/\s+/g, ' ').trim();
    if (!title) return;
    const id = newId();
    saveSummary({ id, title: title.slice(0, 120), accent: 'river', cards: 0, columns: 3, updatedAt: Date.now() });
    router.push(`/b/${id}`);
  };

  const cards = boards.reduce((n, b) => n + Math.max(0, b.cards), 0);

  return (
    <Shell crumbs={<span aria-current="page">All boards</span>}>
      <div className="title-row">
        <div className="title-block">
          <h1>Boards</h1>
          <p className="finding num">
            {boards.length === 0
              ? session.user
                ? 'No boards yet.'
                : 'No boards on this device yet.'
              : session.user && account
                ? `${boards.length} ${boards.length === 1 ? 'board' : 'boards'}, ${boards.filter((b) => b.role && b.role !== 'owner').length} shared with you`
                : `${boards.length} ${boards.length === 1 ? 'board' : 'boards'} on this device, ${cards} ${cards === 1 ? 'card' : 'cards'} in all`}
          </p>
        </div>
      </div>
      <form
        className="new-board"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <input className="input" aria-label="New board name" placeholder="Name a new board…" autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" type="submit" disabled={!name.trim()} style={{ height: 38 }}>
          <Plus /> New board
        </button>
      </form>
      <div className="boards-wrap">
        <table className="boards-table">
          <thead>
            <tr>
              <th scope="col">Board</th>
              <th scope="col" className="num">
                Cards
              </th>
              <th scope="col" className="num hide-phone">
                Columns
              </th>
              <th scope="col" className="hide-phone">
                Last change
              </th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {boards.map((b) => (
              <tr key={b.id} data-accent={b.accent}>
                <td>
                  <Link href={`/b/${b.id}`}>
                    <span className="dot" aria-hidden="true" />
                    {b.title}
                  </Link>
                  {b.role && b.role !== 'owner' && (
                    <span className="board-note">
                      {b.role === 'viewer' && <Eye />}
                      {b.role === 'viewer' ? 'View only' : 'Can edit'}
                      {b.owner ? ` · ${b.owner}’s board` : ''}
                    </span>
                  )}
                  {!b.deviceCopy && <span className="board-note">Not on this device yet</span>}
                </td>
                <td className="num">{b.cards < 0 ? <span className="muted">—</span> : b.cards}</td>
                <td className="num hide-phone">{b.columns < 0 ? <span className="muted">—</span> : b.columns}</td>
                <td className="muted hide-phone">{timeAgo(b.updatedAt)}</td>
                <td style={{ width: 48, textAlign: 'right' }}>
                  {b.deviceCopy && (
                    <button className="icon-btn" type="button" aria-label={b.inAccount ? `Remove ${b.title} from this device` : `Delete ${b.title}`} onClick={() => setDoomed(b)}>
                      <Trash />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {boards.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  Name a board above to start one.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <dialog ref={confirmRef} className="panel" aria-labelledby="delete-title" onClose={() => setDoomed(null)}>
        {doomed && (
          <form method="dialog">
            <div className="panel-head">
              <h2 id="delete-title">{doomed.inAccount ? `Remove “${doomed.title}” from this device?` : `Delete “${doomed.title}”?`}</h2>
            </div>
            <div className="panel-body">
              <p style={{ margin: 0 }}>
                {doomed.inAccount
                  ? 'Its copy on this device is erased. The board stays in your account and on the server; open it again to bring it back.'
                  : 'Every card on it is erased from this device. It was never synced, so this can’t be undone.'}
              </p>
            </div>
            <div className="panel-foot">
              <button
                className="btn btn-danger"
                type="submit"
                onClick={() => {
                  indexedDB.deleteDatabase(dbName(doomed.id));
                  removeSummary(doomed.id);
                }}
              >
                <Trash /> {doomed.inAccount ? 'Remove from device' : 'Delete board'}
              </button>
              <button className="btn" type="submit" autoFocus>
                Keep it
              </button>
            </div>
          </form>
        )}
      </dialog>
    </Shell>
  );
}
