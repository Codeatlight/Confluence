'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

import { useBoards } from '@/lib/boards-index';
import { useInstall } from '@/lib/install';
import { useSession } from '@/lib/session';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import type { SyncState } from '@/lib/use-board';

import { Account } from './account';
import { Boards, Download, Mark, Menu, Monitor, Moon, Pulse, Sun } from './icons';

const THEMES: { id: ThemeChoice; label: string; icon: ReactNode }[] = [
  { id: 'system', label: 'Auto', icon: <Monitor /> },
  { id: 'light', label: 'Light', icon: <Sun /> },
  { id: 'dark', label: 'Dark', icon: <Moon /> },
];

/**
 * The tinted L-frame: sidebar and top bar on the river-stone ground, the page on a white sheet.
 * `topbar` fills the bar beside the breadcrumbs; `accent` colours the frame's mark for this board.
 */
/** What the sidebar says about the open board's connection and its unsent edits. */
export function syncLabel(sync: SyncState, pending: number) {
  const changes = `${pending} ${pending === 1 ? 'change' : 'changes'}`;
  if (sync === 'online') return pending > 0 ? `Syncing ${changes}…` : 'Synced';
  if (sync === 'offline') return pending > 0 ? `Offline, ${changes} not sent yet` : 'Offline, saved on this device';
  if (sync === 'signed-out') return pending > 0 ? `${changes} on this device only. Sign in to sync` : 'On this device only. Sign in to sync';
  if (sync === 'no-access') return 'Not shared with you, not syncing';
  return pending > 0 ? `Connecting… ${changes} not sent yet` : 'Connecting…';
}

export function Shell({
  crumbs,
  topbar,
  accent = 'river',
  sync,
  pending = 0,
  children,
}: {
  crumbs: ReactNode;
  topbar?: ReactNode;
  accent?: string;
  /** The open board's connection to the sync server; pages without a board leave it out. */
  sync?: SyncState;
  /** Edits on this device the server has not confirmed storing. */
  pending?: number;
  children: ReactNode;
}) {
  const path = usePathname();
  const boards = useBoards();
  const [theme, setTheme] = useTheme();
  const [navOpen, setNavOpen] = useState(false);
  const install = useInstall();
  const session = useSession();

  useEffect(() => setNavOpen(false), [path]);
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setNavOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navOpen]);

  return (
    <div className="app" data-accent={accent} data-nav-open={navOpen}>
      <a className="skip-link" href="#main">
        Skip to the board
      </a>
      <nav className="sidebar" aria-label="Main">
        <Link className="brand" href="/" translate="no">
          <Mark className="brand-mark" />
          Confluence
        </Link>
        <p className="scope">{session.user ? 'Synced to your account' : 'On this device'}</p>
        <ul className="nav">
          <li>
            <Link href="/" aria-current={path === '/' ? 'page' : undefined}>
              <Boards />
              <span className="nav-label">All boards</span>
            </Link>
          </li>
          <li>
            <Link href="/status" aria-current={path === '/status' ? 'page' : undefined}>
              <Pulse />
              <span className="nav-label">System check</span>
            </Link>
          </li>
        </ul>
        {boards.length > 0 && (
          <>
            <p className="nav-group" id="recent-boards">
              Recent boards
            </p>
            <ul className="nav" aria-labelledby="recent-boards">
              {boards.slice(0, 8).map((b) => (
                <li key={b.id} data-accent={b.accent}>
                  <Link href={`/b/${b.id}`} aria-current={path === `/b/${b.id}` ? 'page' : undefined}>
                    <span className="dot" aria-hidden="true" />
                    <span className="nav-label">{b.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="sidebar-foot">
          {install && (
            <button className="install-btn" type="button" onClick={() => void install()}>
              <Download />
              <span>
                Install the app
                <small>Opens without a connection</small>
              </span>
            </button>
          )}
          <div className="segmented" role="group" aria-label="Theme">
            {THEMES.map((t) => (
              <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
          <Account />
          <p className="saved-state" data-sync={sync} role="status">
            <span className="dot" aria-hidden="true" />
            {sync ? syncLabel(sync, pending) : 'Boards are saved on this device'}
          </p>
        </div>
      </nav>
      {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <header className="topbar">
        <button className="icon-btn menu-toggle" type="button" aria-label="Open menu" aria-expanded={navOpen} onClick={() => setNavOpen(true)}>
          <Menu />
        </button>
        <div className="crumbs">{crumbs}</div>
        {topbar}
      </header>
      <main className="sheet" id="main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
