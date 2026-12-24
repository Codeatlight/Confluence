'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { clearDevice, unsentChanges } from '@/lib/boards-index';
import { initials } from '@/lib/format';
import { signOut, useSession } from '@/lib/session';

import { SignOut } from './icons';

/** The sidebar's account block: who is signed in, or a way to sign in. */
export function Account() {
  const session = useSession();
  const path = usePathname();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [unsent, setUnsent] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (confirming) dialog.current?.showModal();
  }, [confirming]);

  if (session.status === 'checking') return null;
  if (!session.user) {
    return (
      <Link className="signin-link" href={`/signin?next=${encodeURIComponent(path)}`}>
        Sign in to sync and share
      </Link>
    );
  }
  const user = session.user;
  return (
    <>
      <div className="account">
        <span className="avatar" style={{ ['--hue' as string]: 190 }} aria-hidden="true">
          {initials(user.name)}
        </span>
        <span className="account-text">
          <strong>{user.name}</strong>
          <span>{user.email}</span>
        </span>
        <button
          className="icon-btn"
          type="button"
          aria-label="Sign out"
          title="Sign out"
          onClick={() => {
            setUnsent(unsentChanges());
            setConfirming(true);
          }}
        >
          <SignOut />
        </button>
      </div>
      <dialog ref={dialog} className="panel" aria-labelledby="signout-title" onClose={() => setConfirming(false)}>
        {confirming && (
          <form method="dialog">
            <div className="panel-head">
              <h2 id="signout-title">Sign out?</h2>
            </div>
            <div className="panel-body">
              <p style={{ margin: 0 }}>
                Your boards are removed from this browser, so the next person to use it can’t open them. They stay in your account; sign in again to get them back.
              </p>
              {unsent > 0 && (
                <p className="form-error" style={{ margin: 0 }}>
                  {unsent} {unsent === 1 ? 'change hasn’t' : 'changes haven’t'} reached the server yet and will be lost. Stay signed in until the board says Synced.
                </p>
              )}
            </div>
            <div className="panel-foot">
              <button
                className={unsent > 0 ? 'btn btn-danger' : 'btn btn-primary'}
                type="submit"
                onClick={async () => {
                  await signOut();
                  clearDevice();
                  try {
                    localStorage.removeItem('confluence:seeded');
                  } catch {
                    // Nothing to clear.
                  }
                  router.push('/');
                }}
              >
                <SignOut /> Sign out
              </button>
              <button className="btn" type="submit" autoFocus>
                Stay signed in
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
