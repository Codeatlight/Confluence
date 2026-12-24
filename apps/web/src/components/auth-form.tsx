'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';

import { ApiError } from '@/lib/api';
import { safeNext } from '@/lib/safe-next';
import { signIn, signUp, useSession } from '@/lib/session';

import { Mark } from './icons';

export function AuthForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const session = useSession();
  const [mode, setMode] = useState<'signin' | 'signup'>(params.get('mode') === 'signup' ? 'signup' : 'signin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  // Already signed in (another tab, or coming back): carry on.
  useEffect(() => {
    if (session.status === 'signed-in' && !busy) router.replace(next);
  }, [session.status, busy, next, router]);

  const submit = async (form: FormData) => {
    setBusy(true);
    setError(null);
    const email = String(form.get('email') ?? '');
    const password = String(form.get('password') ?? '');
    try {
      if (mode === 'signup') await signUp(String(form.get('name') ?? ''), email, password);
      else await signIn(email, password);
      router.replace(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  const signup = mode === 'signup';
  return (
    <main className="auth">
      <div className="auth-card">
        <Link className="brand" href="/" translate="no">
          <Mark className="brand-mark" />
          Confluence
        </Link>
        <h1>{signup ? 'Create your account' : 'Sign in'}</h1>
        <p className="auth-lede">
          {next.startsWith('/invite/')
            ? 'You’ve been invited to a board. Sign in or create an account to join it.'
            : 'Boards work on this device without an account. Sign in to sync them between devices and share them.'}
        </p>
        <div className="segmented auth-switch" role="group" aria-label="Account">
          <button type="button" aria-pressed={!signup} onClick={() => (setMode('signin'), setError(null))}>
            Sign in
          </button>
          <button type="button" aria-pressed={signup} onClick={() => (setMode('signup'), setError(null))}>
            Create account
          </button>
        </div>
        <form
          className="auth-form"
          aria-describedby={error ? errorId : undefined}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          {signup && (
            <label className="field">
              <span>Your name</span>
              <input className="input" name="name" autoComplete="name" required maxLength={60} placeholder="Aanya Gupta" />
            </label>
          )}
          <label className="field">
            <span>Email</span>
            <input className="input" name="email" type="email" autoComplete="email" required maxLength={254} spellCheck={false} placeholder="you@college.edu" />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              className="input"
              name="password"
              type="password"
              autoComplete={signup ? 'new-password' : 'current-password'}
              required
              minLength={signup ? 10 : undefined}
              maxLength={200}
            />
            {signup && <small className="hint">At least 10 characters. A short sentence works well.</small>}
          </label>
          {error && (
            <p className="form-error" id={errorId} role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary auth-submit" type="submit" disabled={busy}>
            {busy ? (signup ? 'Creating your account…' : 'Signing in…') : signup ? 'Create account' : 'Sign in'}
          </button>
        </form>
        <p className="auth-foot">
          <Link href="/">Keep using boards on this device</Link>
        </p>
      </div>
    </main>
  );
}
