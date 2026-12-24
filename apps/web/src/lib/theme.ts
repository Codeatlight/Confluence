'use client';

import { useCallback, useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'confluence:theme';
const EVENT = 'confluence:theme';


function read(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

function apply(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === 'system') delete root.dataset.theme;
  else root.dataset.theme = choice;
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const theme = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(EVENT, onChange);
      window.addEventListener('storage', onChange);
      return () => {
        window.removeEventListener(EVENT, onChange);
        window.removeEventListener('storage', onChange);
      };
    },
    read,
    () => 'system' as ThemeChoice,
  );

  const setTheme = useCallback((choice: ThemeChoice) => {
    try {
      if (choice === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, choice);
    } catch {
      // Private windows may refuse storage; the theme still changes for this visit.
    }
    const swap = () => {
      apply(choice);
      window.dispatchEvent(new Event(EVENT));
    };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // A soft cross-fade between themes where the browser supports it.
    if (!reduced && 'startViewTransition' in document) document.startViewTransition(swap);
    else swap();
  }, []);

  return [theme, setTheme];
}
