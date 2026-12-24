'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * FLIP: after each render, every element marked `data-flip="<key>"` inside the container that
 * moved since the last render slides from its old place to its new one. Positions are measured
 * relative to the scrolling container, so scrolling the board never animates anything.
 */
export function useFlip(container: RefObject<HTMLElement | null>, deps: unknown[], duration = 220) {
  const last = useRef(new Map<string, { x: number; y: number }>());

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origin = root.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();

    for (const el of root.querySelectorAll<HTMLElement>('[data-flip]')) {
      const key = el.dataset.flip!;
      // A slide still running from the last change would skew the measurement; finish it first.
      for (const running of el.getAnimations()) if (running.id === 'flip') running.cancel();
      const rect = el.getBoundingClientRect();
      const at = { x: rect.left - origin.left + root.scrollLeft, y: rect.top - origin.top + root.scrollTop };
      next.set(key, at);
      const before = last.current.get(key);
      if (!before || reduced) continue;
      const dx = before.x - at.x;
      const dy = before.y - at.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], {
        id: 'flip',
        duration,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      });
    }
    last.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
