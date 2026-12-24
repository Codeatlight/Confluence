'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Y from 'yjs';

import { diffBoards, readBoard, versionDoc, type BoardView, type Change } from '@confluence/board';

import { api, isNetworkError } from '@/lib/api';
import { initials } from '@/lib/format';
import { hueOf } from '@/lib/presence';

import { Board, type Then } from './board';
import { Close, Undo } from './icons';

/** A saved version, as the server lists it. */
export interface Version {
  id: string;
  kind: 'auto' | 'named' | 'restore';
  name: string | null;
  authors: string[];
  restoredFrom: string | null;
  title: string;
  cards: number;
  createdAt: string;
}

const NOW = 'now';
const REFRESH_MS = 20_000;

const clock = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
const dayName = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

function dayLabel(at: Date, now = new Date()) {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(at)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return dayName.format(at);
}

const when = (v: Version) => `${dayLabel(new Date(v.createdAt)).replace(/^[TY]/, (c) => c.toLowerCase())}, ${clock.format(new Date(v.createdAt))}`;

function names(list: string[]) {
  const first = list.map((n) => n.split(' ')[0]!);
  if (first.length <= 2) return first.join(' and ');
  return `${first.slice(0, -1).join(', ')} and ${first.at(-1)}`;
}

function headline(v: Version, byId: Map<string, Version>, oldest: boolean) {
  if (v.kind === 'named') return v.name ?? 'Saved version';
  if (v.kind === 'restore') {
    const from = v.restoredFrom ? byId.get(v.restoredFrom) : undefined;
    return `${names(v.authors) || 'Someone'} went back to ${from ? (from.name ? `“${from.name}”` : clock.format(new Date(from.createdAt))) : 'an earlier version'}`;
  }
  if (v.authors.length) return `Changes by ${names(v.authors)}`;
  return oldest ? 'The earliest saved board' : 'Saved';
}

/** What restoring a version would do to the board as it is now, in a sentence. */
function consequence(changes: Change[]) {
  const count = (kind: Change['kind']) => changes.filter((c) => c.kind === kind).length;
  const parts: string[] = [];
  const back = count('card-added');
  const gone = count('card-removed');
  const moved = count('card-moved');
  const edited = changes.filter((c) => c.kind === 'card-renamed' || c.kind === 'card-edited').length;
  const columns = changes.filter((c) => c.kind.startsWith('column')).length;
  if (back) parts.push(`bring back ${back} ${back === 1 ? 'card' : 'cards'}`);
  if (gone) parts.push(`remove ${gone} ${gone === 1 ? 'card' : 'cards'}`);
  if (moved) parts.push(`move ${moved} back`);
  if (edited) parts.push(`undo edits to ${edited}`);
  if (columns) parts.push(`change ${columns} ${columns === 1 ? 'column' : 'columns'}`);
  if (changes.some((c) => c.kind === 'title')) parts.push('rename the board');
  if (!parts.length) return 'The cards are the same as now. Restoring puts back descriptions and checklists as they were.';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `Restoring would ${list}.`;
}

interface Preview {
  id: string;
  doc: Y.Doc;
  view: BoardView;
}

/**
 * The board's past, as a river you walk up: each saved version is a point on it, and the people
 * whose changes it holds flow in as streams in their colours. Picking a point shows the whole
 * board as it was then, marked against now, and an editor can take everyone back to it.
 */
export function History({
  boardId,
  doc,
  view,
  readOnly,
  announce,
  onError,
  onClose,
  onRestored,
}: {
  boardId: string;
  doc: Y.Doc;
  view: BoardView;
  readOnly: boolean;
  announce: (message: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
  /** After a restore: what was restored, and the version holding the board as it was before. */
  onRestored: (label: string, before: string | null) => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>(NOW);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState('');
  const states = useRef(new Map<string, Uint8Array>());
  const list = useRef<HTMLOListElement>(null);

  const load = useCallback(async () => {
    try {
      const { versions: next } = await api<{ versions: Version[] }>('GET', `/api/boards/${boardId}/versions`);
      setVersions(next);
      setProblem(null);
      return next;
    } catch (err) {
      setProblem(isNetworkError(err) ? 'History is kept on the server. It shows here once this device is back online.' : (err as Error).message);
      return null;
    }
  }, [boardId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const fetchState = useCallback(
    async (id: string) => {
      const cached = states.current.get(id);
      if (cached) return cached;
      const { state } = await api<{ state: string }>('GET', `/api/boards/${boardId}/versions/${id}`);
      const bytes = Uint8Array.from(atob(state), (c) => c.charCodeAt(0));
      states.current.set(id, bytes);
      return bytes;
    },
    [boardId],
  );

  // The picked version, built as a board of its own; its neighbours are fetched ahead, so
  // walking up and down the river with the arrow keys doesn't wait on the network.
  useEffect(() => {
    if (selected === NOW || !versions) return;
    let gone = false;
    setLoadingId(selected);
    fetchState(selected)
      .then((state) => {
        if (gone) return;
        const past = versionDoc(state);
        setPreview((old) => {
          old?.doc.destroy();
          return { id: selected, doc: past, view: readBoard(past) };
        });
        setLoadingId(null);
      })
      .catch((err: Error) => {
        if (!gone) {
          setLoadingId(null);
          onError(err.message);
        }
      });
    const at = versions.findIndex((v) => v.id === selected);
    for (const near of [versions[at - 1], versions[at + 1]]) if (near) void fetchState(near.id).catch(() => {});
    return () => {
      gone = true;
    };
  }, [selected, versions, fetchState, onError]);

  useEffect(() => () => setPreview((old) => (old?.doc.destroy(), null)), []);
  useEffect(() => setConfirming(false), [selected]);

  const byId = useMemo(() => new Map((versions ?? []).map((v) => [v.id, v])), [versions]);
  const picked = selected === NOW ? null : byId.get(selected) ?? null;
  const shown = selected !== NOW && preview?.id === selected ? preview : null;
  // While the next version loads, the last one stays up, so the board stays mounted and its
  // cards glide from one version to the next.
  const display = selected === NOW ? null : preview;
  const changes = useMemo(() => (shown ? diffBoards(view, shown.view) : []), [view, shown]);
  const marks = useMemo(() => {
    const map = new Map<string, Then>();
    for (const c of changes) {
      if (c.kind === 'card-added') map.set(c.cardId, 'returns');
      else if (c.kind === 'card-moved' || c.kind === 'card-renamed' || c.kind === 'card-edited') map.set(c.cardId, 'changed');
    }
    return map;
  }, [changes]);
  const leaving = changes.filter((c) => c.kind === 'card-removed').map((c) => (c as { title: string }).title);

  const options = useMemo(() => [NOW, ...(versions ?? []).map((v) => v.id)], [versions]);
  const pick = (id: string) => {
    setSelected(id);
    requestAnimationFrame(() => list.current?.querySelector(`[data-version="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
  };

  const onListKey = (e: React.KeyboardEvent) => {
    const at = options.indexOf(selected);
    const to =
      e.key === 'ArrowDown' ? Math.min(options.length - 1, at + 1)
      : e.key === 'ArrowUp' ? Math.max(0, at - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? options.length - 1
      : null;
    if (to === null) return;
    e.preventDefault();
    pick(options[to]!);
  };

  const restore = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const { version } = await api<{ version: Version }>('POST', `/api/boards/${boardId}/versions/${picked.id}/restore`);
      const next = (await load()) ?? [];
      const at = next.findIndex((v) => v.id === version.id);
      onRestored(picked.name ? `“${picked.name}”` : when(picked), next[at + 1]?.id ?? null);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!naming.trim()) return;
    setBusy(true);
    try {
      const { version } = await api<{ version: Version }>('POST', `/api/boards/${boardId}/versions`, { name: naming });
      setNaming('');
      await load();
      announce(`Saved the board as “${version.name}”.`);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Escape goes back to the board, unless it is closing something smaller first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof HTMLElement && e.target.closest('input, dialog')) return;
      if (confirming) setConfirming(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirming, onClose]);

  // Versions grouped by day, newest first.
  const days = useMemo(() => {
    const groups: { label: string; items: Version[] }[] = [];
    for (const v of versions ?? []) {
      const label = dayLabel(new Date(v.createdAt));
      if (groups.at(-1)?.label === label) groups.at(-1)!.items.push(v);
      else groups.push({ label, items: [v] });
    }
    return groups;
  }, [versions]);
  const oldestId = versions?.at(-1)?.id;

  return (
    <div className="history" data-looking={selected !== NOW || undefined}>
      <section className="history-stage" aria-label={picked ? `The board ${when(picked)}` : 'The board now'} aria-busy={loadingId !== null}>
        <div className="history-banner" data-kind={picked ? 'past' : 'now'}>
          {picked ? (
            <>
              <div className="history-banner-text">
                <p className="history-when">
                  The board <strong>{when(picked)}</strong>
                  {picked.title !== view.title && <>, when it was called “{picked.title}”</>}
                </p>
                <p className="history-what">
                  {shown ? consequence(changes) : 'Reading this version…'}
                  {leaving.length > 0 && (
                    <span className="history-leaving">
                      {' '}
                      Leaves: {leaving.slice(0, 3).map((t) => `“${t}”`).join(', ')}
                      {leaving.length > 3 && ` and ${leaving.length - 3} more`}.
                    </span>
                  )}
                </p>
              </div>
              {!readOnly &&
                (confirming ? (
                  <div className="history-confirm" role="group" aria-label="Confirm the restore">
                    <span>Everyone on the board sees it at once. The board as it is now stays in history.</span>
                    <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void restore()} autoFocus>
                      Restore for everyone
                    </button>
                    <button className="btn" type="button" disabled={busy} onClick={() => setConfirming(false)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button className="btn btn-primary" type="button" disabled={!shown} onClick={() => setConfirming(true)}>
                    <Undo /> Restore this version
                  </button>
                ))}
            </>
          ) : (
            <p className="history-when">
              This is the board <strong>now</strong>. Pick a point upstream to see how it looked then.
            </p>
          )}
        </div>
        {picked && !display ? (
          <div className="history-reading" aria-hidden="true" />
        ) : (
          <Board
            doc={display?.doc ?? doc}
            view={display?.view ?? view}
            then={shown ? marks : undefined}
            label={picked ? `${view.title}, ${when(picked)}` : view.title}
            readOnly
            onOpenCard={() => {}}
            announce={announce}
            onError={onError}
          />
        )}
      </section>

      <aside className="history-rail" aria-label="History">
        <div className="history-head">
          <h2>History</h2>
          <button className="icon-btn" type="button" aria-label="Back to the board" title="Back to the board (Esc)" onClick={onClose}>
            <Close />
          </button>
        </div>
        {!readOnly && (
          <form className="history-name" onSubmit={(e) => void save(e)}>
            <input
              value={naming}
              maxLength={80}
              placeholder="Name this moment"
              aria-label="Name the board as it is now"
              onChange={(e) => setNaming(e.target.value)}
            />
            <button className="btn btn-small" type="submit" disabled={busy || !naming.trim()}>
              Save
            </button>
          </form>
        )}
        {problem && (
          <p className="hint history-problem" role="status">
            {problem}
          </p>
        )}
        {versions && (
          <ol
            ref={list}
            className="river"
            role="listbox"
            aria-label="Versions, newest first"
            tabIndex={0}
            aria-activedescendant={`version-${selected}`}
            onKeyDown={onListKey}
          >
            <li role="presentation">
              <ul role="group" aria-label="Now">
                <li
                  id={`version-${NOW}`}
                  role="option"
                  aria-selected={selected === NOW}
                  className="river-point river-now"
                  data-version={NOW}
                  onClick={() => pick(NOW)}
                >
                  <span className="river-node" aria-hidden="true" />
                  <span className="river-time">Now</span>
                  <span className="river-title">The board as it is</span>
                </li>
              </ul>
            </li>
            {days.map((day) => (
              <li key={day.label} role="presentation">
                <p className="river-day" aria-hidden="true">
                  {day.label}
                </p>
                <ul role="group" aria-label={day.label}>
                  {day.items.map((v) => (
                    <li
                      key={v.id}
                      id={`version-${v.id}`}
                      role="option"
                      aria-selected={selected === v.id}
                      aria-busy={loadingId === v.id || undefined}
                      className="river-point"
                      data-kind={v.kind}
                      data-version={v.id}
                      onClick={() => pick(v.id)}
                    >
                      <span className="river-streams" aria-hidden="true">
                        {v.authors.slice(0, 4).map((a, i) => (
                          <span key={a} style={{ ['--hue' as string]: hueOf(a), ['--i' as string]: i }} />
                        ))}
                      </span>
                      <span className="river-node" aria-hidden="true" />
                      <span className="river-time num">{clock.format(new Date(v.createdAt))}</span>
                      <span className="river-title">{headline(v, byId, v.id === oldestId)}</span>
                      <span className="river-meta num">
                        {v.cards} {v.cards === 1 ? 'card' : 'cards'}
                        {v.kind === 'named' && v.authors.length > 0 && ` · ${names(v.authors)}`}
                      </span>
                      {v.authors.length > 0 && (
                        <span className="river-who" aria-hidden="true">
                          {v.authors.slice(0, 3).map((a) => (
                            <span key={a} className="avatar" style={{ ['--hue' as string]: hueOf(a) }}>
                              {initials(a)}
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
        {versions && versions.length === 0 && <p className="hint">No versions yet. One is saved a minute after the board changes.</p>}
        {!versions && !problem && <p className="hint">Reading the history…</p>}
        <p className="hint history-keys">↑ ↓ walk the river · Esc back to the board</p>
      </aside>
    </div>
  );
}
