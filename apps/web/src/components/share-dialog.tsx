'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiError } from '@/lib/api';
import { initials, timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { Role } from '@/lib/use-board';

import { Close, Copy, Plus, Trash } from './icons';

interface Member {
  id: string;
  name: string;
  email: string;
  role: Role;
}

interface Invite {
  id: string;
  role: 'editor' | 'viewer';
  createdAt: string;
  expiresAt: string;
  uses: number;
  createdBy: string;
}

const ROLE_NAME: Record<Role, string> = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' };

/** A steady hue per person, so the same person looks the same in every list. */
function hueOf(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

/**
 * Who can open the board, and invite links. The owner changes roles, removes people and makes or
 * turns off links; everyone else sees who is on the board and can leave it. Every rule here is
 * also enforced by the server, which is what actually decides.
 */
export function ShareDialog({ boardId, title, open, onClose, onLeft }: { boardId: string; title: string; open: boolean; onClose: () => void; onLeft: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const session = useSession();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [you, setYou] = useState<{ id: string; role: Role } | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [linkRole, setLinkRole] = useState<'editor' | 'viewer'>('editor');
  const [created, setCreated] = useState<{ url: string; role: 'editor' | 'viewer' } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api<{ you: string; role: Role; members: Member[] }>('GET', `/api/boards/${boardId}/members`);
      setMembers(res.members);
      setYou({ id: res.you, role: res.role });
      if (res.role === 'owner') setInvites((await api<{ invites: Invite[] }>('GET', `/api/boards/${boardId}/invites`)).invites);
    } catch (err) {
      setMembers(null);
      setError(
        err instanceof ApiError && err.status === 404
          ? 'This board hasn’t reached the server yet. Wait until it says Synced, then share it.'
          : err instanceof ApiError
            ? err.message
            : 'Something went wrong.',
      );
    }
  }, [boardId]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setCreated(null);
      setCopied(false);
      if (session.user) void load();
    } else if (!open && dialog.open) dialog.close();
  }, [open, session.user, load]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const createLink = () =>
    run(async () => {
      const res = await api<{ path: string }>('POST', `/api/boards/${boardId}/invites`, { role: linkRole });
      const url = `${window.location.origin}${res.path}`;
      setCreated({ url, role: linkRole });
      setCopied(false);
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      } catch {
        // The link is shown to copy by hand.
      }
    });

  const isOwner = you?.role === 'owner';

  return (
    <dialog ref={ref} className="panel share" aria-labelledby="share-title" onClose={onClose}>
      <div className="panel-head">
        <h2 id="share-title">Share “{title}”</h2>
        <button className="icon-btn" type="button" aria-label="Close" onClick={() => ref.current?.close()}>
          <Close />
        </button>
      </div>
      <div className="panel-body">
        {session.status !== 'signed-in' ? (
          <>
            <p style={{ margin: 0 }}>Sign in to share this board. It moves into your account, and you choose who else can open it.</p>
            <Link className="btn btn-primary" style={{ alignSelf: 'flex-start' }} href={`/signin?next=${encodeURIComponent(`/b/${boardId}`)}`}>
              Sign in
            </Link>
          </>
        ) : (
          <>
            {isOwner && (
              <section className="share-section" aria-labelledby="invite-heading">
                <h3 id="invite-heading">Invite with a link</h3>
                <div className="invite-row">
                  <div className="segmented" role="group" aria-label="What people who use the link can do">
                    <button type="button" aria-pressed={linkRole === 'editor'} onClick={() => setLinkRole('editor')}>
                      Can edit
                    </button>
                    <button type="button" aria-pressed={linkRole === 'viewer'} onClick={() => setLinkRole('viewer')}>
                      Can view
                    </button>
                  </div>
                  <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void createLink()}>
                    <Plus /> Create link
                  </button>
                </div>
                {created && (
                  <div className="created-link">
                    <input className="input num" readOnly value={created.url} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
                    <button
                      className="btn"
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(created.url);
                          setCopied(true);
                        } catch {
                          setCopied(false);
                        }
                      }}
                    >
                      <Copy /> {copied ? 'Copied' : 'Copy'}
                    </button>
                    <p className="hint">
                      Anyone who opens it in the next 7 days and signs in joins as {created.role === 'editor' ? 'an editor' : 'a viewer'}. Turn it off below to stop that.
                    </p>
                  </div>
                )}
              </section>
            )}

            <section className="share-section" aria-labelledby="people-heading">
              <h3 id="people-heading">People with access</h3>
              {members === null && !error && <p className="hint">Loading…</p>}
              <ul className="people-list">
                {members?.map((m) => (
                  <li key={m.id}>
                    <span className="avatar" style={{ ['--hue' as string]: hueOf(m.id) }} aria-hidden="true">
                      {initials(m.name)}
                    </span>
                    <span className="account-text">
                      <strong>
                        {m.name}
                        {m.id === you?.id && <span className="you"> (you)</span>}
                      </strong>
                      <span>{m.email}</span>
                    </span>
                    {isOwner && m.role !== 'owner' ? (
                      <>
                        <select
                          className="input role-select"
                          aria-label={`What ${m.name} can do`}
                          value={m.role}
                          disabled={busy}
                          onChange={(e) => void run(() => api('PATCH', `/api/boards/${boardId}/members/${m.id}`, { role: e.target.value }))}
                        >
                          <option value="editor">Can edit</option>
                          <option value="viewer">Can view</option>
                        </select>
                        <button
                          className="icon-btn"
                          type="button"
                          aria-label={`Remove ${m.name}`}
                          title="Remove from the board"
                          disabled={busy}
                          onClick={() => void run(() => api('DELETE', `/api/boards/${boardId}/members/${m.id}`))}
                        >
                          <Trash />
                        </button>
                      </>
                    ) : (
                      <span className="role-name">{ROLE_NAME[m.role]}</span>
                    )}
                  </li>
                ))}
              </ul>
              {you && !isOwner && (
                <button
                  className="btn btn-ghost"
                  style={{ alignSelf: 'flex-start' }}
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api('DELETE', `/api/boards/${boardId}/members/${you.id}`);
                      ref.current?.close();
                      onLeft();
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
                      setBusy(false);
                    }
                  }}
                >
                  Leave this board
                </button>
              )}
            </section>

            {isOwner && invites.length > 0 && (
              <section className="share-section" aria-labelledby="links-heading">
                <h3 id="links-heading">Links that work now</h3>
                <ul className="links-list">
                  {invites.map((i) => (
                    <li key={i.id}>
                      <span className="role-name">{ROLE_NAME[i.role]}</span>
                      <span className="hint num">
                        Made {timeAgo(Date.parse(i.createdAt))} · {i.uses} {i.uses === 1 ? 'person joined' : 'people joined'} · ends {new Date(i.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                      </span>
                      <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void run(() => api('DELETE', `/api/boards/${boardId}/invites/${i.id}`))}>
                        Turn off
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </dialog>
  );
}
