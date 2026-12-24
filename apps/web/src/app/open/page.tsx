import type { Metadata } from 'next';

import { BoardFromAddress } from '@/components/board-from-address';

export const metadata: Metadata = { title: 'Board · Confluence' };

/**
 * Not linked anywhere. The service worker keeps this page and shows it for a board address it
 * has no copy of (a board made offline, or opened from the list while offline); it reads the
 * board id from the address bar.
 */
export default function OpenPage() {
  return <BoardFromAddress />;
}
