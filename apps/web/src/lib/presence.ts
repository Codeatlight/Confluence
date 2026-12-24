'use client';

import { useMemo, useRef, useSyncExternalStore } from 'react';
import type { Awareness } from 'y-protocols/awareness';

/**
 * What each open tab shares with the others on the board, through Yjs awareness. None of it is
 * stored: it lives only while the tab is connected. The server sets `user` itself, from the
 * session the tab connected with, so nobody can appear under someone else's name.
 */
export interface Presence {
  user?: { id: string; name: string };
  /** The pointer, in the board's own coordinates (pixels from the top left of the columns). */
  pointer?: { x: number; y: number } | null;
  /** The caret in a card's description, owned by the editor's collaboration plugin. */
  cursor?: unknown;
  /** The card this person has open. */
  editing?: string | null;
  /** The card this person is dragging, and where it would land if they let go now. */
  dragging?: Dragging | null;
}

export interface Dragging {
  card: string;
  column: string | null;
  index: number;
}

/** A peer's drag, if it is well formed: other people's apps send whatever they like. */
export function draggingOf(p: Presence): Dragging | null {
  const d = p.dragging as Partial<Dragging> | null | undefined;
  if (!d || typeof d !== 'object' || typeof d.card !== 'string') return null;
  return {
    card: d.card,
    column: typeof d.column === 'string' ? d.column : null,
    index: Number.isInteger(d.index) && d.index! >= 0 ? d.index! : 0,
  };
}

export interface Peer extends Presence {
  clientId: number;
  user: { id: string; name: string };
}

/** A stable colour for a person, the same on every screen. */
export function hueOf(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/**
 * Everyone else on the board right now, one entry per open tab, not counting tabs of your own
 * (pass your user id). Re-renders when anyone's presence changes.
 */
export function usePeers(awareness: Awareness | null, selfId: string | null): Peer[] {
  const cache = useRef<{ version: number; peers: Peer[] }>({ version: -1, peers: [] });
  const version = useRef(0);

  const subscribe = useMemo(
    () => (onChange: () => void) => {
      if (!awareness) return () => {};
      const handler = () => {
        version.current++;
        onChange();
      };
      awareness.on('change', handler);
      return () => awareness.off('change', handler);
    },
    [awareness],
  );

  return useSyncExternalStore(
    subscribe,
    () => {
      if (!awareness) return EMPTY;
      const c = cache.current;
      if (c.version !== version.current) {
        const peers: Peer[] = [];
        for (const [clientId, state] of awareness.getStates()) {
          const p = state as Presence;
          if (clientId === awareness.clientID || !p.user || p.user.id === selfId) continue;
          peers.push({ ...p, clientId, user: p.user });
        }
        peers.sort((a, b) => a.user.name.localeCompare(b.user.name) || a.clientId - b.clientId);
        cache.current = { version: version.current, peers };
      }
      return cache.current.peers;
    },
    () => EMPTY,
  );
}

const EMPTY: Peer[] = [];

/** One entry per person, for the "here now" stack, however many tabs they have open. */
export function people(peers: Peer[]) {
  const seen = new Map<string, Peer['user']>();
  for (const p of peers) if (!seen.has(p.user.id)) seen.set(p.user.id, p.user);
  return [...seen.values()];
}

/** Who has each card open or is moving it, for the rings on cards. */
export function cardActivity(peers: Peer[]) {
  const byCard = new Map<string, { user: Peer['user']; moving: boolean }[]>();
  for (const p of peers) {
    for (const [cardId, moving] of [
      [draggingOf(p)?.card, true],
      [typeof p.editing === 'string' ? p.editing : null, false],
    ] as const) {
      if (!cardId) continue;
      const list = byCard.get(cardId) ?? [];
      if (!list.some((x) => x.user.id === p.user.id)) list.push({ user: p.user, moving });
      byCard.set(cardId, list);
    }
  }
  return byCard;
}

/** A short line on what someone is doing, for the "here now" list. */
export function activityOf(p: Peer, cardTitle: (id: string) => string | undefined): string {
  const dragging = draggingOf(p);
  const moving = dragging && cardTitle(dragging.card);
  if (moving) return `Moving “${moving}”`;
  const editing = typeof p.editing === 'string' ? cardTitle(p.editing) : undefined;
  if (editing) return `Has “${editing}” open`;
  return p.pointer ? 'Looking around the board' : 'On the board';
}

export function setPresence(awareness: Awareness | null | undefined, field: keyof Presence, value: unknown) {
  if (!awareness) return;
  const current = awareness.getLocalState() as Presence | null;
  if (current && JSON.stringify(current[field] ?? null) === JSON.stringify(value ?? null)) return;
  awareness.setLocalStateField(field, value);
}
