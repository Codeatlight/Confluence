'use client';

import { useSyncExternalStore } from 'react';

import type { Accent } from '@confluence/board';

/**
 * The list of boards kept on this device, for the home page and the sidebar. Each board's
 * contents live in its own IndexedDB database; this is only the summary, refreshed as the
 * board changes. Boards in your account that aren't on this device come from GET /api/boards.
 */
export interface BoardSummary {
  id: string;
  title: string;
  accent: Accent;
  cards: number;
  columns: number;
  updatedAt: number;
  /** Fill with the sample fest board the first time it opens. */
  sample?: boolean;
  /** Your role, remembered from the server so a view-only board stays view-only offline. */
  role?: 'owner' | 'editor' | 'viewer';
}

const KEY = 'confluence:boards';
const EVENT = 'confluence:boards';
const EMPTY: BoardSummary[] = [];

let cache: { raw: string | null; list: BoardSummary[] } = { raw: null, list: EMPTY };

function read(): BoardSummary[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cache.raw) return cache.list;
  let list: BoardSummary[] = EMPTY;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) list = (parsed as BoardSummary[]).filter((b) => typeof b?.id === 'string');
  } catch {
    list = EMPTY;
  }
  list = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
  cache = { raw, list };
  return list;
}

function write(list: BoardSummary[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage full or refused: the boards themselves are still in IndexedDB.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function listBoards(): BoardSummary[] {
  return read();
}

export function saveSummary(summary: BoardSummary) {
  const others = read().filter((b) => b.id !== summary.id);
  write([summary, ...others]);
}

export function removeSummary(id: string) {
  write(read().filter((b) => b.id !== id));
}

export function useBoards(): BoardSummary[] {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(EVENT, onChange);
      window.addEventListener('storage', onChange);
      return () => {
        window.removeEventListener(EVENT, onChange);
        window.removeEventListener('storage', onChange);
      };
    },
    read,
    () => EMPTY,
  );
}

/** Forgets every board on this device: their contents, the list and the unsent-edit counts. */
export function clearDevice() {
  for (const b of read()) {
    indexedDB.deleteDatabase(dbName(b.id));
    try {
      localStorage.removeItem(`confluence:pending:${b.id}`);
    } catch {
      // Nothing to clear.
    }
  }
  write([]);
}

/** Edits on this device the server hasn't confirmed: what clearing the device would lose. */
export function unsentChanges(): number {
  let n = 0;
  for (const b of read()) {
    try {
      const raw = localStorage.getItem(`confluence:pending:${b.id}`);
      if (raw) n += (JSON.parse(raw) as unknown[]).length;
    } catch {
      // Unreadable: count nothing.
    }
  }
  return n;
}

export function dbName(id: string) {
  return `confluence-board-${id}`;
}
