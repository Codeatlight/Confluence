'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ACCENTS, setAccent, setBoardTitle, BoardError, type Accent, type BoardView, type CardView } from '@confluence/board';

import { dbName, removeSummary } from '@/lib/boards-index';
import { dueState, formatDay, initials, todayString } from '@/lib/format';
import { activityOf, draggingOf, hueOf, setPresence, usePeers, type Peer } from '@/lib/presence';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useBoard, useBoardView, type SyncState } from '@/lib/use-board';

import { Board, type Stream } from './board';
import { CardDialog } from './card-dialog';
import { History } from './history';
import { Eye, History as HistoryIcon, Merge, Offline, Plus, Redo, Search, Share, Undo } from './icons';
import { MergeLab, MergeReport, type MergeResult } from './merge-lab';
import { ShareDialog } from './share-dialog';
import { Shell } from './shell';

const ACCENT_NAMES: Record<Accent, string> = { river: 'River', moss: 'Moss', ochre: 'Ochre', slate: 'Slate' };
const ACCENT_SWATCH: Record<Accent, string> = { river: '#1b6c80', moss: '#3d7535', ochre: '#8f5f08', slate: '#4a5866' };

interface Toast {
  message: string;
  undo?: boolean;
  /** A button other than Undo, such as taking back a restore. */
  action?: { label: string; run: () => void };
}

/** The screen's one finding, computed from the cards: what is late, or what is next. */
function finding(view: BoardView, today: string) {
  const lastColumn = view.columns.at(-1)?.id;
  const open = view.columns.filter((c) => c.id !== lastColumn).flatMap((c) => c.cards);
  const total = view.columns.reduce((n, c) => n + c.cards.length, 0);
  const overdue = open.filter((c) => c.due && dueState(c.due, today, false) === 'overdue').sort((a, b) => a.due!.localeCompare(b.due!));
  const soon = open.filter((c) => c.due && dueState(c.due, today, false) === 'soon').sort((a, b) => a.due!.localeCompare(b.due!));
  return { total, overdue, soon };
}

export function BoardScreen({ id }: { id: string }) {
  const { open, sync, waiting, pending, role, canUndo, canRedo } = useBoard(id);
  const router = useRouter();
  /** View-only access: the server drops a viewer's edits, so the screen offers none. */
  // A board that isn't shared with you can't sync, so edits would be stranded on this device.
  const readOnly = role === 'viewer' || sync === 'no-access';
  const [sharing, setSharing] = useState(false);
  const doc = open?.doc ?? null;
  const view = useBoardView(doc);

  const [query, setQuery] = useState('');
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [personFilter, setPersonFilter] = useState<string | null>(null);
  const [openCard, setOpenCard] = useState<string | null>(null);
  const session = useSession();
  const awareness = open?.awareness ?? null;
  const peers = usePeers(awareness, session.user?.id ?? null);
  // Others see which card you have open, so two people don't edit it unawares.
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    setPresence(awareness, 'editing', openCard);
    // The card covers the board, so your pointer isn't on it any more.
    if (openCard || creating) setPresence(awareness, 'pointer', null);
  }, [awareness, openCard, creating]);
  const [editingTitle, setEditingTitle] = useState(false);
  const [lab, setLab] = useState(false);
  const [history, setHistory] = useState(false);
  const [report, setReport] = useState<MergeResult | null>(null);
  const [marks, setMarks] = useState<Map<string, Stream> | undefined>();
  const [toast, setToast] = useState<Toast | null>(null);
  const [live, setLive] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const announce = useCallback((message: string) => {
    // Cleared first, so the same words said twice are still read out.
    setLive('');
    setTimeout(() => setLive(message), 30);
  }, []);

  const showToast = useCallback((next: Toast) => {
    clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  const onError = useCallback((message: string) => showToast({ message }), [showToast]);

  const undo = useCallback(() => open?.undo.undo(), [open]);
  const redo = useCallback(() => open?.undo.redo(), [open]);

  // Keyboard: "/" finds a card; Ctrl or Cmd with Z undoes, with Shift (or Y) redoes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.closest('input, textarea, select, [contenteditable]') || e.target.closest('dialog'));
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && !typing && !lab && !history && !readOnly) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, lab, history, readOnly]);

  // Merge highlights fade after a moment.
  useEffect(() => {
    if (!marks) return;
    const timer = setTimeout(() => setMarks(undefined), 2600);
    return () => clearTimeout(timer);
  }, [marks]);

  const today = todayString();
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && labelFilter.length === 0 && !personFilter) return undefined;
    return (card: CardView) =>
      (!q || card.title.toLowerCase().includes(q)) &&
      labelFilter.every((l) => card.labels.includes(l)) &&
      (!personFilter || card.assignee === personFilter);
  }, [query, labelFilter, personFilter]);

  const crumbs = (
    <>
      <Link className="crumb-parent" href="/">
        All boards
      </Link>
      <span className="crumb-parent" aria-hidden="true">
        /
      </span>
      <span aria-current="page">{view?.title ?? 'Opening…'}</span>
    </>
  );

  if (!doc || !view) {
    return (
      <Shell crumbs={crumbs} sync={sync} pending={pending}>
        <div className="title-row">
          <div className="title-block">
            <h1>
              {sync === 'signed-out'
                ? 'Sign in to open this board'
                : sync === 'no-access'
                  ? 'This board hasn’t been shared with you'
                  : waiting
                    ? 'This board isn’t on this device yet'
                    : 'Opening the board…'}
            </h1>
            <p className="finding">
              {sync === 'signed-out'
                ? 'It lives in someone’s account. Sign in, or create an account, and it opens here.'
                : sync === 'no-access'
                  ? 'Ask its owner for an invite link. Opening that link adds you to the board.'
                  : waiting
                    ? sync === 'online'
                      ? 'Fetching it from the server…'
                      : 'It opens as soon as this device reaches the server. Check the connection and keep this page open.'
                    : 'Reading it from this device…'}
            </p>
            {sync === 'signed-out' && (
              <Link className="btn btn-primary" style={{ marginTop: 16 }} href={`/signin?next=${encodeURIComponent(`/b/${id}`)}`}>
                Sign in
              </Link>
            )}
          </div>
        </div>
      </Shell>
    );
  }

  const { total, overdue, soon } = finding(view, today);
  const shownCount = visible ? view.columns.reduce((n, c) => n + c.cards.filter(visible).length, 0) : total;
  const secondName = view.members.find((m) => m.name.startsWith('Riya'))?.name.split(' ')[0] ?? 'Second device';
  const secondDevice = secondName === 'Second device' ? secondName : `${secondName}’s phone`;

  const topbar = (
    <>
      <div className="search" role="search">
        <Search />
        <input
          ref={searchRef}
          type="search"
          placeholder="Find a card…"
          aria-label="Find a card"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery('');
              e.currentTarget.blur();
            }
          }}
        />
        {!query && <kbd aria-hidden="true">/</kbd>}
      </div>
      <div className="topbar-actions">
        <ConnectionChip sync={sync} pending={pending} />
        {!readOnly && (
          <>
            <button className="icon-btn hide-phone" type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo || lab} onClick={undo}>
              <Undo />
            </button>
            <button className="icon-btn hide-phone" type="button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo || lab} onClick={redo}>
              <Redo />
            </button>
            <span className="divider hide-phone" aria-hidden="true" />
          </>
        )}
        <HereNow peers={peers} view={view} />
        {role && sync !== 'signed-out' && sync !== 'no-access' && (
          <button className="btn" type="button" aria-pressed={history} disabled={lab} onClick={() => setHistory(!history)}>
            <HistoryIcon /> <span className="hide-phone">History</span>
          </button>
        )}
        <button className="btn hide-phone" type="button" onClick={() => setSharing(true)}>
          <Share /> Share
        </button>
        {!readOnly && (
          <>
            <button className="btn" type="button" aria-pressed={lab} disabled={history} onClick={() => (setReport(null), setLab(!lab))}>
              <Merge /> <span className="hide-phone">Two copies</span>
            </button>
            <button className="btn btn-primary" type="button" disabled={lab || history} onClick={() => setCreating(true)}>
              <Plus /> <span className="hide-phone">New card</span>
            </button>
          </>
        )}
      </div>
    </>
  );

  return (
    <Shell crumbs={crumbs} topbar={topbar} accent={view.accent} sync={sync} pending={pending}>
      <div className="title-row">
        <div className="title-block">
          {readOnly ? (
            <h1>
              {view.title}{' '}
              <span className="view-only">
                <Eye /> View only
              </span>
            </h1>
          ) : editingTitle ? (
            <input
              className="title-edit"
              aria-label="Board name"
              defaultValue={view.title}
              maxLength={120}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                try {
                  if (e.currentTarget.value !== view.title) setBoardTitle(doc, e.currentTarget.value);
                } catch (err) {
                  if (err instanceof BoardError) onError(err.message);
                }
                setEditingTitle(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.currentTarget.value = view.title;
                  e.currentTarget.blur();
                }
              }}
            />
          ) : (
            <h1>
              <button className="title-edit" type="button" title="Rename the board" onClick={() => setEditingTitle(true)}>
                {view.title}
              </button>
            </h1>
          )}
          <p className="finding num">
            {overdue.length > 0 ? (
              <>
                <span className="overdue">{overdue.length} overdue</span>: “{overdue[0]!.title}” was due {formatDay(overdue[0]!.due!)}
                {soon.length > 0 && ` · ${soon.length} more due in the next 7 days`}
              </>
            ) : soon.length > 0 ? (
              <>
                <strong>{soon.length} due in the next 7 days</strong>, first “{soon[0]!.title}” on {formatDay(soon[0]!.due!)}
              </>
            ) : total === 0 ? (
              <>{readOnly ? 'No cards yet.' : `No cards yet. Add the first one to ${view.columns[0]?.name ?? 'a column'}.`}</>
            ) : (
              <>
                {total} {total === 1 ? 'card' : 'cards'}, nothing due in the next 7 days
              </>
            )}
          </p>
        </div>
        <div className="title-tools">
          {view.members.length > 0 && (
            <div className="people" aria-label="People on this board">
              {view.members.map((m) => (
                <span key={m.id} className="avatar" style={{ ['--hue' as string]: m.hue }} title={m.name}>
                  {initials(m.name)}
                </span>
              ))}
            </div>
          )}
          <div className="accent-picker" role="group" aria-label="Board colour" hidden={readOnly}>
            {ACCENTS.map((a) => (
              <button
                key={a}
                type="button"
                aria-label={ACCENT_NAMES[a]}
                title={ACCENT_NAMES[a]}
                aria-pressed={view.accent === a}
                style={{ ['--swatch' as string]: ACCENT_SWATCH[a] }}
                onClick={() => setAccent(doc, a)}
              />
            ))}
          </div>
        </div>
      </div>

      {sync === 'no-access' && (
        <div className="notice notice-page" role="status">
          <p>This board isn’t shared with you (any more), so it no longer syncs. Ask its owner for an invite link, or remove this copy.</p>
          <button
            className="btn"
            type="button"
            onClick={() => {
              indexedDB.deleteDatabase(dbName(id));
              removeSummary(id);
              router.push('/');
            }}
          >
            Remove from this device
          </button>
        </div>
      )}

      {lab ? (
        <MergeLab
          doc={doc}
          secondName={secondDevice}
          announce={announce}
          onError={onError}
          onDone={(result) => {
            setLab(false);
            if (result) {
              setReport(result);
              setMarks(result.marks);
            }
          }}
        />
      ) : history ? (
        <History
          boardId={id}
          doc={doc}
          view={view}
          readOnly={readOnly}
          announce={announce}
          onError={onError}
          onClose={() => setHistory(false)}
          onRestored={(label, before) => {
            setHistory(false);
            const message = `Went back to the board ${label}, for everyone.`;
            announce(message);
            showToast({
              message,
              action: before
                ? {
                    label: 'Undo',
                    run: () =>
                      void api('POST', `/api/boards/${id}/versions/${before}/restore`)
                        .then(() => showToast({ message: 'The board is back as it was before.' }))
                        .catch((err: Error) => onError(err.message)),
                  }
                : undefined,
            });
          }}
        />
      ) : (
        <>
          {report && <MergeReport result={report} secondName={secondDevice} onClose={() => setReport(null)} />}
          {(view.labels.length > 0 || view.members.length > 0) && (
            <div className="filters" role="group" aria-label="Filter cards">
              {view.labels.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="chip"
                  aria-pressed={labelFilter.includes(l.id)}
                  onClick={() => setLabelFilter(labelFilter.includes(l.id) ? labelFilter.filter((x) => x !== l.id) : [...labelFilter, l.id])}
                >
                  <span className="swatch" data-color={l.color} aria-hidden="true" />
                  {l.name}
                </button>
              ))}
              {view.members.map((m) => (
                <button key={m.id} type="button" className="chip hide-phone" aria-pressed={personFilter === m.id} onClick={() => setPersonFilter(personFilter === m.id ? null : m.id)}>
                  {m.name.split(' ')[0]}
                </button>
              ))}
              <span className="count num" aria-live="polite">
                {visible ? `${shownCount} of ${total} cards` : `${total} cards`}
              </span>
            </div>
          )}
          <Board
            doc={doc}
            view={view}
            visible={visible}
            merged={marks}
            label={view.title}
            readOnly={readOnly}
            awareness={awareness}
            peers={peers}
            onOpenCard={setOpenCard}
            announce={announce}
            onError={onError}
            onColumnDeleted={(name, cards) => showToast({ message: `Deleted ${name}${cards ? ` and its ${cards} ${cards === 1 ? 'card' : 'cards'}` : ''}.`, undo: true })}
          />
        </>
      )}

      <CardDialog
        doc={doc}
        view={view}
        cardId={openCard}
        create={creating && !readOnly}
        readOnly={readOnly}
        awareness={awareness}
        announce={announce}
        alsoHere={openCard ? [...new Set(peers.filter((p) => p.editing === openCard).map((p) => p.user.name))] : []}
        onClose={() => {
          setOpenCard(null);
          setCreating(false);
        }}
        onDeleted={(title) => showToast({ message: `Deleted “${title}”.`, undo: true })}
      />

      <ShareDialog
        boardId={id}
        title={view.title}
        open={sharing}
        onClose={() => setSharing(false)}
        onLeft={() => {
          // Left the board: its copy on this device goes too.
          indexedDB.deleteDatabase(dbName(id));
          removeSummary(id);
          router.push('/');
        }}
      />

      <p className="visually-hidden" role="status" aria-live="polite">
        {live}
      </p>
      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.action && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                toast.action!.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
          {toast.undo && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                undo();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </Shell>
  );
}

/**
 * Shown in the top bar only while something is unusual: offline, reconnecting, or edits still
 * on their way. The sidebar's status line announces the same thing to screen readers.
 */
function ConnectionChip({ sync, pending }: { sync: SyncState; pending: number }) {
  if (sync === 'online' && pending === 0) return null;
  const waiting = pending > 0 ? `${pending} waiting` : null;
  const label =
    sync === 'offline'
      ? 'Offline'
      : sync === 'connecting'
        ? 'Reconnecting'
        : sync === 'signed-out'
          ? 'Not syncing'
          : sync === 'no-access'
            ? 'Not shared'
            : 'Syncing';
  const title =
    sync === 'online'
      ? `Sending ${pending} ${pending === 1 ? 'change' : 'changes'} to the server`
      : sync === 'signed-out'
        ? 'Saved on this device only. Sign in to sync it and share it.'
        : `Every change is saved on this device${pending > 0 ? `; ${pending} will be sent when it reconnects` : ''}`;
  return (
    <span className="conn-chip" data-sync={sync} title={title} aria-hidden="true">
      {sync === 'offline' ? <Offline /> : <span className="dot" />}
      <span>{label}</span>
      {waiting && <span className="num conn-count">{waiting}</span>}
    </span>
  );
}

/**
 * Who else has this board open right now, beside Share. Opens a list of what each person is
 * doing, and "Go to" brings their card or their pointer into view. Someone arriving is marked
 * by one ripple round their initials.
 */
function HereNow({ peers, view }: { peers: Peer[]; view: BoardView }) {
  const [open, setOpen] = useState(false);
  const [arrived, setArrived] = useState<Set<string>>(new Set());
  const known = useRef<Set<string> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // One entry per person, keeping the tab that is doing the most (moving, then editing).
  const here = useMemo(() => {
    const byUser = new Map<string, Peer>();
    const weight = (p: Peer) => (draggingOf(p) ? 3 : p.editing ? 2 : p.pointer ? 1 : 0);
    for (const p of peers) {
      const had = byUser.get(p.user.id);
      if (!had || weight(p) > weight(had)) byUser.set(p.user.id, p);
    }
    return [...byUser.values()];
  }, [peers]);

  useEffect(() => {
    const ids = new Set(here.map((p) => p.user.id));
    // People already here when the board opened don't ripple; only those who join later.
    if (known.current) {
      const fresh = [...ids].filter((id) => !known.current!.has(id));
      if (fresh.length) {
        setArrived((prev) => new Set([...prev, ...fresh]));
        setTimeout(() => setArrived((prev) => new Set([...prev].filter((id) => !fresh.includes(id)))), 900);
      }
    }
    known.current = ids;
    if (!ids.size) setOpen(false);
  }, [here]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!here.length) return null;
  const titles = new Map(view.columns.flatMap((c) => c.cards).map((c) => [c.id, c.title]));
  const label = `Here now: ${here.map((p) => p.user.name).join(', ')}`;

  const goTo = (p: Peer) => {
    setOpen(false);
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cardId = draggingOf(p)?.card ?? (typeof p.editing === 'string' ? p.editing : null);
    const card = cardId ? document.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(cardId)}"]`) : null;
    const target = card ?? document.querySelector<HTMLElement>(`.cursor[data-client="${p.clientId}"]`);
    if (!target) return;
    if (card) card.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'nearest', inline: 'center' });
    else if (p.pointer) {
      const canvas = document.querySelector<HTMLElement>('.canvas');
      const columns = document.querySelector<HTMLElement>('.columns');
      if (canvas && columns) {
        canvas.scrollTo({
          left: columns.offsetLeft + p.pointer.x - canvas.clientWidth / 2,
          top: columns.offsetTop + p.pointer.y - canvas.clientHeight / 2,
          behavior: smooth ? 'smooth' : 'auto',
        });
      }
    }
    target.dataset.found = 'true';
    setTimeout(() => delete target.dataset.found, 1300);
  };

  return (
    <div className="here-now" ref={box}>
      <button ref={button} type="button" className="here-now-btn" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {here.slice(0, 3).map((p) => (
          <span
            key={p.user.id}
            className="avatar"
            data-arrived={arrived.has(p.user.id) || undefined}
            style={{ ['--hue' as string]: hueOf(p.user.id) }}
            aria-hidden="true"
          >
            {initials(p.user.name)}
          </span>
        ))}
        {here.length > 3 && (
          <span className="avatar avatar-more num" aria-hidden="true">
            +{here.length - 3}
          </span>
        )}
      </button>
      {open && (
        <div className="menu here-now-menu" role="dialog" aria-label="On this board now">
          <p className="here-now-head">On this board now</p>
          <ul>
            {here.map((p) => (
              <li key={p.user.id} style={{ ['--hue' as string]: hueOf(p.user.id) }}>
                <span className="avatar" aria-hidden="true">
                  {initials(p.user.name)}
                </span>
                <span className="here-now-who">
                  <span className="here-now-name">{p.user.name}</span>
                  <span className="here-now-doing">{activityOf(p, (id) => titles.get(id))}</span>
                </span>
                <button type="button" className="btn btn-small" onClick={() => goTo(p)} disabled={!p.pointer && !p.editing && !draggingOf(p)}>
                  Go to<span className="visually-hidden"> {p.user.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
