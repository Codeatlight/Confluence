'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { api, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';

import { Mark } from './icons';

interface Preview {
  boardId: string;
  boardName: string;
  role: 'editor' | 'viewer';
  invitedBy: string;
  usable: boolean;
}

/** An invite link: who invited you to which board, then sign in (if needed) and join. */
export function InviteScreen({ token }: { token: string }) {
  const router = useRouter();
  const session = useSession();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Preview>('GET', `/api/invites/${encodeURIComponent(token)}`).then(setPreview, (err: unknown) =>
      setProblem(err instanceof ApiError ? err.message : 'Couldn’t check this link.'),
    );
  }, [token]);

  const join = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { boardId } = await api<{ boardId: string }>('POST', `/api/invites/${encodeURIComponent(token)}/accept`);
      router.replace(`/b/${boardId}`);
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'Couldn’t join. Try again.');
      setBusy(false);
    }
  };

  const here = `/invite/${token}`;
  return (
    <main className="auth">
      <div className="auth-card">
        <Link className="brand" href="/" translate="no">
          <Mark className="brand-mark" />
          Confluence
        </Link>
        {!preview && !problem && <p className="auth-lede">Checking the invitation…</p>}
        {preview && (
          <>
            <h1>{preview.usable ? `${preview.invitedBy} invited you to a board` : 'This invite link no longer works'}</h1>
            <div className="invite-board">
              <strong>{preview.boardName}</strong>
              <span>{preview.role === 'editor' ? 'You’ll be able to edit it' : 'You’ll be able to view it, not change it'}</span>
            </div>
            {!preview.usable ? (
              <p className="auth-lede">It has expired or was turned off. Ask {preview.invitedBy} for a new one.</p>
            ) : session.status === 'signed-in' ? (
              <div className="auth-actions">
                <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void join()}>
                  {busy ? 'Joining…' : `Join as ${session.user!.name}`}
                </button>
              </div>
            ) : session.status === 'signed-out' ? (
              <div className="auth-actions">
                <Link className="btn btn-primary" href={`/signin?mode=signup&next=${encodeURIComponent(here)}`}>
                  Create an account to join
                </Link>
                <Link className="btn" href={`/signin?next=${encodeURIComponent(here)}`}>
                  I have an account
                </Link>
              </div>
            ) : null}
          </>
        )}
        {problem && (
          <>
            {!preview && <h1>This invite link doesn’t work</h1>}
            <p className="form-error" role="alert">
              {problem}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
