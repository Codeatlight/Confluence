import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BoardScreen } from '@/components/board-screen';

export const metadata: Metadata = { title: 'Board · Confluence' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BoardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return <BoardScreen id={id.toLowerCase()} />;
}
