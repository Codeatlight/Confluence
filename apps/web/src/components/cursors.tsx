'use client';

import { useEffect, useRef } from 'react';

import { initials } from '@/lib/format';
import { hueOf, type Peer } from '@/lib/presence';

/** How long a wake point lasts, and how long a still pointer keeps showing its name. */
const WAKE_MS = 260;
const NAME_MS = 1800;

interface Track {
  el: HTMLDivElement;
  wake: SVGPathElement;
  x: number;
  y: number;
  tx: number;
  ty: number;
  points: { x: number; y: number; t: number }[];
  movedAt: number;
}

/**
 * Other people's pointers, in the board's own coordinates. Positions arrive about 20 times a
 * second; each pointer glides towards the latest one and leaves a short wake in its owner's
 * colour, so you can see which way someone is heading, the way a current shows in water. A still
 * pointer shows its owner's initials; a moving one shows their first name.
 *
 * Driven by one animation frame loop that writes transforms directly, not by React renders.
 * With reduced motion, pointers jump to each position and leave no wake.
 */
export function Cursors({ peers }: { peers: Peer[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const wakes = useRef<SVGSVGElement>(null);
  const tracks = useRef(new Map<number, Track>());
  const frame = useRef(0);

  const shown = peers.filter(
    (p): p is Peer & { pointer: { x: number; y: number } } =>
      Boolean(p.pointer) && Number.isFinite(p.pointer!.x) && Number.isFinite(p.pointer!.y) && p.pointer!.x >= 0 && p.pointer!.y >= 0,
  );

  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = performance.now();
    const live = new Set<number>();
    for (const p of shown) {
      live.add(p.clientId);
      const el = layer.current?.querySelector<HTMLDivElement>(`.cursor[data-client="${p.clientId}"]`);
      const wake = wakes.current?.querySelector<SVGPathElement>(`path[data-client="${p.clientId}"]`);
      if (!el || !wake) continue;
      let track = tracks.current.get(p.clientId);
      if (!track || track.el !== el) {
        // A new pointer appears where it is, without gliding in from the corner.
        track = { el, wake, x: p.pointer.x, y: p.pointer.y, tx: p.pointer.x, ty: p.pointer.y, points: [], movedAt: now };
        tracks.current.set(p.clientId, track);
        place(track);
      }
      if (track.tx !== p.pointer.x || track.ty !== p.pointer.y) track.movedAt = now;
      track.tx = p.pointer.x;
      track.ty = p.pointer.y;
      if (still) {
        track.x = track.tx;
        track.y = track.ty;
        place(track);
      }
    }
    for (const id of tracks.current.keys()) if (!live.has(id)) tracks.current.delete(id);
    if (still) return;

    const step = () => {
      const t = performance.now();
      let busy = false;
      for (const track of tracks.current.values()) {
        const dx = track.tx - track.x;
        const dy = track.ty - track.y;
        if (Math.abs(dx) + Math.abs(dy) > 0.4) {
          // About 40% of the way each frame: settles in roughly 120 ms.
          track.x += dx * 0.4;
          track.y += dy * 0.4;
          track.points.push({ x: track.x, y: track.y, t });
          busy = true;
        } else {
          track.x = track.tx;
          track.y = track.ty;
        }
        track.points = track.points.filter((pt) => t - pt.t < WAKE_MS);
        if (track.points.length) busy = true;
        place(track);
        track.wake.setAttribute('d', track.points.length > 1 ? 'M' + track.points.map((pt) => `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join('L') : '');
        const naming = t - track.movedAt < NAME_MS;
        if (naming !== (track.el.dataset.naming === 'true')) track.el.dataset.naming = String(naming);
        if (naming) busy = true;
      }
      frame.current = busy ? requestAnimationFrame(step) : 0;
    };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  });

  if (!shown.length) return null;
  return (
    <div className="cursors" ref={layer} aria-hidden="true">
      <svg className="wakes" ref={wakes}>
        {shown.map((p) => (
          <path key={p.clientId} data-client={p.clientId} style={{ ['--hue' as string]: hueOf(p.user.id) }} />
        ))}
      </svg>
      {shown.map((p) => (
        <div key={p.clientId} data-client={p.clientId} data-naming="true" className="cursor" style={{ ['--hue' as string]: hueOf(p.user.id) }}>
          <svg width="18" height="20" viewBox="0 0 18 20">
            <path d="M2.5 2.2c0-.6.7-1 1.2-.6l11.6 8.1c.6.4.3 1.3-.4 1.3l-5 .3-2.7 4.6c-.3.6-1.2.4-1.3-.2z" />
          </svg>
          <span className="cursor-tag">
            <span className="cursor-initials">{initials(p.user.name)}</span>
            <span className="cursor-name">{p.user.name.split(' ')[0]}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function place(track: Track) {
  track.el.style.transform = `translate(${track.x}px, ${track.y}px)`;
}
