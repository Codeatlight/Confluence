'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';

import {
  BoardError,
  addCard,
  addColumn,
  deleteColumn,
  moveCard,
  moveColumn,
  renameColumn,
  restoreColumn,
  type BoardView,
  type CardView,
  type ColumnView,
  type LabelView,
  type MemberView,
} from '@confluence/board';

import { useFlip } from '@/lib/flip';
import { dueState, formatDue, initials, todayString } from '@/lib/format';
import { cardActivity, draggingOf, hueOf, setPresence, type Peer } from '@/lib/presence';

import { Cursors } from './cursors';
import { Calendar, CheckSquare, Notes, ChevronLeft, ChevronRight, More, Pencil, Plus, Trash } from './icons';

export type Stream = 'a' | 'b' | 'both';
/** How a card in a past version differs from the board now: gone since, or changed since. */
export type Then = 'returns' | 'changed';

export interface BoardProps {
  doc: Y.Doc;
  view: BoardView;
  /** Cards shown; null shows every card. */
  visible?: (card: CardView) => boolean;
  onOpenCard: (cardId: string) => void;
  announce: (message: string) => void;
  onError: (message: string) => void;
  /** Called after a column is deleted, so the screen can offer Undo. */
  onColumnDeleted?: (name: string, cards: number) => void;
  /** Cards to light up after a merge, in the colour of the copy that changed them. */
  merged?: Map<string, Stream>;
  /** Showing a past version: the cards that differ from the board now (see history.tsx). */
  then?: Map<string, Then>;
  label?: string;
  /** View-only access: cards open to read, nothing can be added, moved or changed. */
  readOnly?: boolean;
  /** This tab's presence, to share its pointer and the card it is moving. */
  awareness?: Awareness | null;
  /** Everyone else on the board, for their pointers and the cards they have open or are moving. */
  peers?: Peer[];
}

/** Pointer positions are shared at most this often. */
const CURSOR_EVERY_MS = 50;

interface Drag {
  mode: 'pointer' | 'keyboard';
  cardId: string;
  title: string;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
  target: { columnId: string; index: number } | null;
}

const DRAG_THRESHOLD = 5;

export function Board({ doc, view, visible, onOpenCard, announce, onError, onColumnDeleted, merged, then, label, readOnly = false, awareness, peers = NO_PEERS }: BoardProps) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const helpId = useId();
  const today = todayString();
  const lastColumnId = view.columns.at(-1)?.id;

  const update = useCallback((next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  const attempt = useCallback(
    (fn: () => void) => {
      try {
        fn();
      } catch (err) {
        if (err instanceof BoardError) onError(err.message);
        else throw err;
      }
    },
    [onError],
  );

  // ---- Which cards each column shows, with the dragged card's slot ------------------------

  const shown = (column: ColumnView) => column.cards.filter((c) => !visible || visible(c));

  /** Turns a slot among the visible cards into a slot among all cards, for moveCard. */
  const fullIndex = (column: ColumnView, visibleIndex: number, cardId: string) => {
    const all = column.cards.filter((c) => c.id !== cardId);
    const seen = all.filter((c) => !visible || visible(c));
    if (visibleIndex < seen.length) return all.indexOf(seen[visibleIndex]!);
    return seen.length ? all.indexOf(seen.at(-1)!) + 1 : all.length;
  };

  useFlip(root, [view, drag?.target?.columnId, drag?.target?.index, drag?.mode]);

  // ---- Presence: this tab's pointer and the card it is moving -----------------------------

  const activity = cardActivity(peers);
  // Others see the card you are dragging and where it would land, as it moves.
  const dragCard = drag?.cardId ?? null;
  const dragColumn = drag?.target?.columnId ?? null;
  const dragIndex = drag?.target?.index ?? 0;
  useEffect(
    () => setPresence(awareness, 'dragging', dragCard ? { card: dragCard, column: dragColumn, index: dragIndex } : null),
    [awareness, dragCard, dragColumn, dragIndex],
  );
  /** Where other people are about to drop the cards they are dragging, by column. */
  const landing = useMemo(() => {
    const byColumn = new Map<string, { peer: Peer; index: number; title: string }[]>();
    for (const p of peers) {
      const d = draggingOf(p);
      if (!d?.column) continue;
      const title = view.columns.flatMap((c) => c.cards).find((c) => c.id === d.card)?.title;
      if (!title) continue;
      const list = byColumn.get(d.column) ?? [];
      list.push({ peer: p, index: d.index, title });
      byColumn.set(d.column, list);
    }
    return byColumn;
  }, [peers, view]);

  // ---- Where a change came from -----------------------------------------------------------
  // A card changed by someone else gets a current down its edge in their colour, when we know
  // who (they had it open or were moving it), or in the board's colour when we don't.
  const [traces, setTraces] = useState<Map<string, number | null>>(new Map());
  const peersRef = useRef(peers);
  peersRef.current = peers;
  useEffect(() => {
    const cards = doc.getMap('cards');
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const onTransaction = (tr: Y.Transaction) => {
      if (tr.local) return;
      const changed = new Set<string>();
      for (const [type, keys] of tr.changed) {
        if ((type as unknown) === cards) {
          for (const key of keys) if (key && cards.has(key)) changed.add(key);
          continue;
        }
        // Walk up from a nested change (a card's labels) to the card it belongs to.
        let item = type._item;
        while (item && item.parent !== cards) item = (item.parent as Y.AbstractType<unknown>)._item;
        if (item?.parentSub) changed.add(item.parentSub);
      }
      if (!changed.size) return;
      const who = cardActivity(peersRef.current);
      setTraces((prev) => {
        const next = new Map(prev);
        for (const id of changed) {
          const by = who.get(id)?.[0];
          next.set(id, by ? hueOf(by.user.id) : null);
        }
        return next;
      });
      const timer = setTimeout(() => {
        timers.delete(timer);
        setTraces((prev) => {
          const next = new Map(prev);
          for (const id of changed) next.delete(id);
          return next;
        });
      }, 1400);
      timers.add(timer);
    };
    doc.on('afterTransaction', onTransaction);
    return () => {
      doc.off('afterTransaction', onTransaction);
      for (const t of timers) clearTimeout(t);
    };
  }, [doc]);

  const cursorSent = useRef(0);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shareCursor = (e: ReactPointerEvent<HTMLDivElement>) => {
    // A finger on a phone is not a pointer anyone needs to follow.
    if (!awareness || e.pointerType === 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cursor = { x: Math.round(e.clientX - rect.left), y: Math.round(e.clientY - rect.top) };
    clearTimeout(cursorTimer.current);
    const wait = CURSOR_EVERY_MS - (Date.now() - cursorSent.current);
    const send = () => {
      cursorSent.current = Date.now();
      setPresence(awareness, 'pointer', cursor);
    };
    // At most one update per interval, and always the last position.
    if (wait <= 0) send();
    else cursorTimer.current = setTimeout(send, wait);
  };
  const hideCursor = () => {
    clearTimeout(cursorTimer.current);
    setPresence(awareness, 'pointer', null);
  };
  useEffect(() => () => clearTimeout(cursorTimer.current), []);

  // ---- Pointer drag -----------------------------------------------------------------------

  const hitTest = useCallback(
    (x: number, y: number, cardId: string): Drag['target'] => {
      const bodies = [...(root.current?.querySelectorAll<HTMLElement>('[data-column-body]') ?? [])];
      if (!bodies.length) return null;
      let best = bodies[0]!;
      let bestDistance = Infinity;
      for (const body of bodies) {
        const rect = body.getBoundingClientRect();
        const distance = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
        if (distance < bestDistance) {
          best = body;
          bestDistance = distance;
        }
      }
      const cards = [...best.querySelectorAll<HTMLElement>('[data-card-id]')].filter((el) => el.dataset.cardId !== cardId);
      let index = cards.length;
      for (let i = 0; i < cards.length; i++) {
        const rect = cards[i]!.getBoundingClientRect();
        if (y < rect.top + rect.height / 2) {
          index = i;
          break;
        }
      }
      return { columnId: best.dataset.columnBody!, index };
    },
    [],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>, card: CardView) => {
    if (readOnly || e.button !== 0 || dragRef.current) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;
    const scroller = root.current;

    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
        started = true;
        document.body.classList.add('dragging');
      }
      ev.preventDefault();
      // Near the canvas edges, scroll it so columns off screen can be reached.
      if (scroller) {
        const bounds = scroller.getBoundingClientRect();
        if (ev.clientX > bounds.right - 56) scroller.scrollLeft += 14;
        else if (ev.clientX < bounds.left + 56) scroller.scrollLeft -= 14;
      }
      update({
        mode: 'pointer',
        cardId: card.id,
        title: card.title,
        width: rect.width,
        height: rect.height,
        offsetX: startX - rect.left,
        offsetY: startY - rect.top,
        x: ev.clientX,
        y: ev.clientY,
        target: hitTest(ev.clientX, ev.clientY, card.id),
      });
    };

    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', cancel);
      document.body.classList.remove('dragging');
      const current = dragRef.current;
      update(null);
      if (!started) {
        if (ev.type === 'pointerup') onOpenCard(card.id);
        return;
      }
      if (ev.type === 'pointerup' && current?.target) drop(card, current.target);
    };

    const cancel = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      started = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', cancel);
      document.body.classList.remove('dragging');
      update(null);
      announce('Move cancelled.');
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', cancel);
  };

  const drop = (card: CardView, target: { columnId: string; index: number }) => {
    const column = view.columns.find((c) => c.id === target.columnId);
    if (!column) return;
    const index = fullIndex(column, target.index, card.id);
    const from = view.columns.find((c) => c.id === card.columnId);
    // Dropped back where it was: nothing to record.
    if (from?.id === column.id && from.cards.findIndex((c) => c.id === card.id) === index) return;
    attempt(() => moveCard(doc, card.id, column.id, index));
    announce(`Moved “${card.title}” to ${column.name}.`);
  };

  // ---- Keyboard drag ----------------------------------------------------------------------

  const onCardKey = (e: ReactKeyboardEvent<HTMLElement>, card: CardView, column: ColumnView) => {
    if (readOnly) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpenCard(card.id);
      }
      return;
    }
    const current = dragRef.current;
    if (current?.mode === 'keyboard' && current.cardId === card.id && current.target) {
      const { columnId, index } = current.target;
      const columnIndex = view.columns.findIndex((c) => c.id === columnId);
      const target = view.columns[columnIndex]!;
      const count = shown(target).filter((c) => c.id !== card.id).length;
      let next = current.target;
      if (e.key === 'ArrowUp') next = { columnId, index: Math.max(0, index - 1) };
      else if (e.key === 'ArrowDown') next = { columnId, index: Math.min(count, index + 1) };
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const to = view.columns[columnIndex + (e.key === 'ArrowLeft' ? -1 : 1)];
        if (to) {
          const toCount = shown(to).filter((c) => c.id !== card.id).length;
          next = { columnId: to.id, index: Math.min(index, toCount) };
        }
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        update(null);
        drop(card, current.target);
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        update(null);
        announce('Move cancelled.');
        return;
      } else return;
      e.preventDefault();
      const name = view.columns.find((c) => c.id === next.columnId)!.name;
      const total = shown(view.columns.find((c) => c.id === next.columnId)!).filter((c) => c.id !== card.id).length + 1;
      update({ ...current, target: next });
      announce(`${name}, position ${next.index + 1} of ${total}.`);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      onOpenCard(card.id);
    } else if (e.key === ' ') {
      e.preventDefault();
      const index = shown(column).findIndex((c) => c.id === card.id);
      update({ mode: 'keyboard', cardId: card.id, title: card.title, width: 0, height: 0, offsetX: 0, offsetY: 0, x: 0, y: 0, target: { columnId: column.id, index } });
      announce(`Picked up “${card.title}”. Use the arrow keys to move it, Space to drop, Escape to cancel.`);
    }
  };

  // A card moved by keyboard lands in another list; keep focus on it.
  useLayoutEffect(() => {
    if (drag?.mode !== 'keyboard') return;
    const el = root.current?.querySelector<HTMLElement>(`[data-card-id="${drag.cardId}"]`);
    if (el && document.activeElement !== el) el.focus({ preventScroll: false });
  }, [drag]);

  // ---- Render -----------------------------------------------------------------------------

  const members = new Map(view.members.map((m) => [m.id, m]));
  const labels = new Map(view.labels.map((l) => [l.id, l]));
  const draggedCard = drag ? view.columns.flatMap((c) => c.cards).find((c) => c.id === drag.cardId) : undefined;
  const removedWithCards = view.archived.filter((c) => c.cards.length > 0);

  return (
    <>
      <p id={helpId} className="visually-hidden">
        {readOnly
          ? 'Press Enter to open a card. You can view this board but not change it.'
          : 'Press Enter to open a card. Press Space to pick it up, the arrow keys to move it, and Space again to drop it.'}
      </p>
      <div className="canvas" role="region" aria-label={label ?? 'Board'} ref={root}>
        {removedWithCards.map((column) => (
          <div className="notice" key={column.id} role="status">
            <p>
              <strong>{column.name}</strong> was removed with {column.cards.length} {column.cards.length === 1 ? 'card' : 'cards'}.
            </p>
            {!readOnly && (
              <button className="btn" type="button" onClick={() => attempt(() => restoreColumn(doc, column.id))}>
                Restore column
              </button>
            )}
          </div>
        ))}
        <div className="columns" onPointerMove={shareCursor} onPointerLeave={hideCursor}>
          <Cursors peers={peers} />
          {view.columns.map((column, columnIndex) => {
            const cards = shown(column).filter((c) => c.id !== drag?.cardId);
            const isTarget = drag?.target?.columnId === column.id;
            const slotAt = isTarget ? Math.min(drag!.target!.index, cards.length) : -1;
            const items: ({ kind: 'card'; card: CardView; picked?: boolean } | { kind: 'slot' } | { kind: 'landing'; peer: Peer; title: string })[] =
              cards.map((card) => ({ kind: 'card', card }));
            if (isTarget && drag) {
              if (drag.mode === 'pointer') items.splice(slotAt, 0, { kind: 'slot' });
              else if (draggedCard) items.splice(slotAt, 0, { kind: 'card', card: draggedCard, picked: true });
            }
            // Other people's drops, as dashed slots in their colour; highest index first so each
            // lands where its owner sees it.
            for (const l of [...(landing.get(column.id) ?? [])].sort((a, b) => b.index - a.index)) {
              items.splice(Math.min(l.index, items.length), 0, { kind: 'landing', peer: l.peer, title: l.title });
            }
            return (
              <section className="column" key={column.id} data-flip={`col-${column.id}`} aria-labelledby={`col-${column.id}`}>
                <ColumnHead
                  column={column}
                  count={shown(column).length}
                  total={column.cards.length}
                  first={columnIndex === 0}
                  last={columnIndex === view.columns.length - 1}
                  readOnly={readOnly}
                  onRename={(name) => attempt(() => renameColumn(doc, column.id, name))}
                  onMove={(delta) => attempt(() => moveColumn(doc, column.id, columnIndex + delta))}
                  onDelete={() => {
                    attempt(() => deleteColumn(doc, column.id));
                    onColumnDeleted?.(column.name, column.cards.length);
                  }}
                />
                <ul className="cards" data-column-body={column.id}>
                  {items.map((item) =>
                    item.kind === 'slot' ? (
                      <li key="slot" className="slot" style={{ height: drag?.height }} aria-hidden="true" />
                    ) : item.kind === 'landing' ? (
                      <li key={`landing-${item.peer.clientId}`} className="slot slot-landing" data-flip={`landing-${item.peer.clientId}`} style={{ ['--hue' as string]: hueOf(item.peer.user.id) }}>
                        <span className="avatar" style={{ ['--hue' as string]: hueOf(item.peer.user.id) }} aria-hidden="true">
                          {initials(item.peer.user.name)}
                        </span>
                        <span className="slot-landing-text">
                          {item.peer.user.name.split(' ')[0]} is moving “{item.title}” here
                        </span>
                      </li>
                    ) : (
                      <CardItem
                        key={item.card.id}
                        card={item.card}
                        labels={labels}
                        members={members}
                        today={today}
                        done={column.id === lastColumnId}
                        picked={item.picked}
                        fresh={fresh === item.card.id}
                        merged={merged?.get(item.card.id)}
                        then={then?.get(item.card.id)}
                        others={activity.get(item.card.id)}
                        trace={traces.get(item.card.id)}
                        helpId={helpId}
                        onPointerDown={(e) => onPointerDown(e, item.card)}
                        onClick={readOnly ? () => onOpenCard(item.card.id) : undefined}
                        onKeyDown={(e) => onCardKey(e, item.card, column)}
                      />
                    ),
                  )}
                </ul>
                {items.length === 0 && column.cards.length > 0 && <p className="empty-column">No cards match the filter here.</p>}
                {!readOnly && (
                <Composer
                  columnName={column.name}
                  startOpen={columnIndex === 0 && view.columns.every((c) => c.cards.length === 0)}
                  onAdd={(title) => {
                    let id = '';
                    attempt(() => {
                      id = addCard(doc, column.id, { title });
                    });
                    if (id) {
                      setFresh(id);
                      announce(`Added “${title}” to ${column.name}.`);
                    }
                  }}
                />
                )}
              </section>
            );
          })}
          {!readOnly && (
            <NewColumn
              onAdd={(name) => {
                attempt(() => addColumn(doc, name));
                announce(`Added the column ${name}.`);
              }}
            />
          )}
        </div>
      </div>
      {drag?.mode === 'pointer' && draggedCard &&
        createPortal(
          <div
            className="card ghost"
            style={{ width: drag.width, transform: `translate(${drag.x - drag.offsetX}px, ${drag.y - drag.offsetY}px)` }}
            aria-hidden="true"
          >
            <CardBody card={draggedCard} labels={labels} members={members} today={today} done={false} />
          </div>,
          document.body,
        )}
    </>
  );
}

// ---- Card ---------------------------------------------------------------------------------

interface CardBodyProps {
  card: CardView;
  labels: Map<string, LabelView>;
  members: Map<string, MemberView>;
  today: string;
  done: boolean;
}

function CardBody({ card, labels, members, today, done }: CardBodyProps) {
  const cardLabels = card.labels.map((id) => labels.get(id)).filter((l): l is LabelView => Boolean(l));
  const person = card.assignee ? members.get(card.assignee) : undefined;
  const state = card.due ? dueState(card.due, today, done) : null;
  const checked = card.checklist.filter((i) => i.done).length;
  const checks = card.checklist.length;
  return (
    <>
      {cardLabels.length > 0 && (
        <div className="card-labels">
          {cardLabels.map((l) => (
            <span key={l.id} className="label" data-color={l.color}>
              {l.name}
            </span>
          ))}
        </div>
      )}
      <p className="card-title">{card.title}</p>
      {(card.due || person || checks > 0 || card.hasDescription) && (
        <div className="card-foot">
          {card.hasDescription && (
            <span className="card-has" title="Has a description">
              <Notes />
              <span className="visually-hidden">Has a description. </span>
            </span>
          )}
          {checks > 0 && (
            <span className="card-checks num" data-complete={checked === checks || undefined} title={`Checklist: ${checked} of ${checks} done`}>
              <CheckSquare />
              <span aria-hidden="true">
                {checked}/{checks}
              </span>
              <span className="visually-hidden">Checklist {checked} of {checks} done. </span>
            </span>
          )}
          {card.due && (
            <span className="due num" data-state={state ?? undefined}>
              <Calendar />
              {state === 'overdue' && <span className="visually-hidden">Overdue, </span>}
              {formatDue(card.due, today)}
            </span>
          )}
          {person && (
            <span className="avatar" style={{ ['--hue' as string]: person.hue }} title={person.name}>
              {initials(person.name)}
              <span className="visually-hidden">, {person.name}</span>
            </span>
          )}
        </div>
      )}
    </>
  );
}

const NO_PEERS: Peer[] = [];

type CardOthers = { user: Peer['user']; moving: boolean }[];

function othersText(others: CardOthers) {
  return others.map((o) => `${o.user.name} is ${o.moving ? 'moving' : 'editing'} this card`).join('. ');
}

function CardItem(
  props: CardBodyProps & {
    picked?: boolean;
    fresh: boolean;
    merged?: Stream;
    then?: Then;
    /** Other people who have this card open or are moving it. */
    others?: CardOthers;
    /** Just changed by someone else: their hue, null when we don't know who, undefined if not. */
    trace?: number | null;
    helpId: string;
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
    onClick?: () => void;
  },
) {
  const { card, picked, fresh, merged, then, others, trace, helpId, onPointerDown, onKeyDown, onClick, ...body } = props;
  const lead = others?.[0];
  const style: Record<string, string | number> = {};
  if (lead) style['--ring-hue'] = hueOf(lead.user.id);
  if (trace !== undefined) style['--trace'] = trace === null ? 'var(--accent)' : `hsl(${trace} 60% 45%)`;
  return (
    <li
      className="card"
      data-card-id={card.id}
      data-flip={card.id}
      data-picked={picked || undefined}
      data-fresh={fresh || undefined}
      data-merged={merged}
      data-then={then}
      data-others={lead ? (lead.moving ? 'moving' : 'editing') : undefined}
      data-trace={trace !== undefined || undefined}
      style={style}
      role="button"
      tabIndex={0}
      aria-roledescription="card"
      aria-describedby={helpId}
      aria-pressed={picked ? true : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      <CardBody card={card} {...body} />
      {then && <span className="card-then">{then === 'returns' ? 'Gone since' : 'Changed since'}</span>}
      {others && others.length > 0 && (
        <span className="card-streams" aria-hidden="true">
          {others.slice(0, 3).map((o) => (
            <span key={o.user.id} style={{ ['--hue' as string]: hueOf(o.user.id) }} />
          ))}
        </span>
      )}
      {others && others.length > 0 && (
        <span className="card-others" title={othersText(others)}>
          {others.slice(0, 2).map((o) => (
            <span key={o.user.id} className="avatar" style={{ ['--hue' as string]: hueOf(o.user.id) }} aria-hidden="true">
              {initials(o.user.name)}
            </span>
          ))}
          <span className="visually-hidden">{othersText(others)}</span>
        </span>
      )}
    </li>
  );
}

// ---- Column header with its menu ----------------------------------------------------------

function ColumnHead({
  column,
  count,
  total,
  first,
  last,
  readOnly,
  onRename,
  onMove,
  onDelete,
}: {
  column: ColumnView;
  count: number;
  total: number;
  first: boolean;
  last: boolean;
  readOnly: boolean;
  onRename: (name: string) => void;
  onMove: (delta: number) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector('button')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && e.target !== buttonRef.current) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        buttonRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const close = () => {
    setMenu(false);
    setConfirm(false);
  };

  return (
    <div className="column-head" style={{ position: 'relative' }} onDoubleClick={readOnly ? undefined : () => setEditing(true)}>
      {editing ? (
        <input
          className="column-name-input"
          defaultValue={column.name}
          aria-label="Column name"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            if (e.currentTarget.value.trim() && e.currentTarget.value !== column.name) onRename(e.currentTarget.value);
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.currentTarget.value = column.name;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <h2 id={`col-${column.id}`}>{column.name}</h2>
      )}
      <span className="count num">{count === total ? total : `${count} of ${total}`}</span>
      <button ref={buttonRef} hidden={readOnly} className="icon-btn" type="button" aria-label={`${column.name} options`} aria-haspopup="menu" aria-expanded={menu} onClick={() => (menu ? close() : setMenu(true))}>
        <More />
      </button>
      {menu && (
        <div className="menu" role="menu" ref={menuRef} style={{ right: 6, top: 40 }}>
          {confirm ? (
            <>
              <p style={{ margin: '6px 10px 8px', maxWidth: 220 }}>
                Delete {column.name}
                {total > 0 ? ` and its ${total} ${total === 1 ? 'card' : 'cards'}` : ''}? You can undo it.
              </p>
              <button role="menuitem" type="button" className="danger" onClick={() => (close(), onDelete())}>
                <Trash /> Delete column
              </button>
              <button role="menuitem" type="button" onClick={() => setConfirm(false)}>
                Keep it
              </button>
            </>
          ) : (
            <>
              <button role="menuitem" type="button" onClick={() => (close(), setEditing(true))}>
                <Pencil /> Rename
              </button>
              <button role="menuitem" type="button" disabled={first} onClick={() => (close(), onMove(-1))}>
                <ChevronLeft /> Move left
              </button>
              <button role="menuitem" type="button" disabled={last} onClick={() => (close(), onMove(1))}>
                <ChevronRight /> Move right
              </button>
              <hr />
              <button role="menuitem" type="button" className="danger" onClick={() => (total > 0 ? setConfirm(true) : (close(), onDelete()))}>
                <Trash /> Delete column
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---- Adding cards and columns -------------------------------------------------------------

function Composer({ columnName, onAdd, startOpen = false }: { columnName: string; onAdd: (title: string) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState('');
  const submit = () => {
    if (!text.trim()) return;
    onAdd(text);
    setText('');
  };
  if (!open) {
    return (
      <div className="add-card">
        <button className="btn btn-ghost" type="button" onClick={() => setOpen(true)}>
          <Plus /> Add a card
        </button>
      </div>
    );
  }
  return (
    <form
      className="add-card composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <textarea
        autoFocus
        aria-label={`New card in ${columnName}`}
        placeholder="What needs doing…"
        value={text}
        maxLength={200}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      <div className="composer-row">
        <button className="btn btn-primary" type="submit" disabled={!text.trim()}>
          Add card
        </button>
        <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function NewColumn({ onAdd }: { onAdd: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <div className="new-column">
      {open ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onAdd(name);
            setName('');
            setOpen(false);
          }}
        >
          <input
            className="input"
            autoFocus
            aria-label="Column name"
            placeholder="Column name…"
            autoComplete="off"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          />
          <div className="composer-row">
            <button className="btn btn-primary" type="submit" disabled={!name.trim()}>
              Add column
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button className="btn" type="button" onClick={() => setOpen(true)}>
          <Plus /> Add a column
        </button>
      )}
    </div>
  );
}
