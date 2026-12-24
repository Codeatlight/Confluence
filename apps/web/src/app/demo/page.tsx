import type { Metadata } from 'next';

import { DemoBoard } from '@/components/demo-board';

export const metadata: Metadata = { title: 'Sample board · Confluence' };

/** A link that always opens the sample board, on any device: the one to share. */
export default function DemoPage() {
  return <DemoBoard />;
}
