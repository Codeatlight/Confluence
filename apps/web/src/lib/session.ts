'use client';

import { useSyncExternalStore } from 'react';

import { api, ApiError } from './api';

export interface User {
  id: string;
  name: string;
  email: string;
}

/**
 * Who is signed in on this device. The server's answer (GET /api/me) is the truth; the last
 * answer is kept in localStorage so the app knows who you are while offline. Only your name and
 * email are kept there; the session itself is an HttpOnly cookie that page scripts can't read.
 */
type State = { status: 'checking' | 'signed-in' | 'signed-out'; user: User | null };

const KEY = 'confluence:me';
let state: State = { status: 'checking', user: null };
const listeners = new Set<() => void>();
let started = false;

function set(next: State) {
  state = next;
  try {
    if (next.user) localStorage.setItem(KEY, JSON.stringify(next.user));
    else if (next.status === 'signed-out') localStorage.removeItem(KEY);
  } catch {
    // Storage refused: the session still works for this visit.
  }
  for (const l of listeners) l();
}

/** Re-asks the server who is signed in. Offline, the remembered answer stands. */
export async function refreshSession() {
  try {
    const { user } = await api<{ user: User }>('GET', '/api/me');
    set({ status: 'signed-in', user });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) set({ status: 'signed-out', user: null });
    else if (state.status === 'checking') set({ status: state.user ? 'signed-in' : 'signed-out', user: state.user });
  }
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { status: 'signed-in', user: JSON.parse(raw) as User };
  } catch {
    // Unreadable: ask the server.
  }
  void refreshSession();
  window.addEventListener('online', () => void refreshSession());
  // Signing in or out in another tab.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) void refreshSession();
  });
}

/** The session as it is right now, for code outside React (the board's sync). */
export function currentSession(): State {
  start();
  return state;
}

export function onSessionChange(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(): State {
  return useSyncExternalStore(onSessionChange, currentSession, () => SERVER_STATE);
}
const SERVER_STATE: State = { status: 'checking', user: null };

export async function signIn(email: string, password: string) {
  const { user } = await api<{ user: User }>('POST', '/api/auth/signin', { email, password });
  set({ status: 'signed-in', user });
  return user;
}

export async function signUp(name: string, email: string, password: string) {
  const { user } = await api<{ user: User }>('POST', '/api/auth/signup', { name, email, password });
  set({ status: 'signed-in', user });
  return user;
}

/** Ends the session on the server too, so the cookie is dead even if copied. */
export async function signOut() {
  await api('POST', '/api/auth/signout').catch(() => {});
  set({ status: 'signed-out', user: null });
}

/** The API said 401: the session ended (expired, or signed out elsewhere). */
export function sessionEnded() {
  if (state.status !== 'signed-out') set({ status: 'signed-out', user: null });
}
