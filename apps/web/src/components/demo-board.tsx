'use client';

import { useEffect, useState } from 'react';

import { newId } from '@confluence/board';

import { listBoards, saveSummary } from '@/lib/boards-index';
import { SAMPLE_TITLE } from '@/lib/sample';

import { BoardScreen } from './board-screen';

/** Opens this device's sample board, creating it the first time, and shows its real address. */
export function DemoBoard() {
  const [id, setId] = useState<string | null>(null);

  useEffect(() => {
    let sample = listBoards().find((b) => b.sample);
    if (!sample) {
      sample = { id: newId(), title: SAMPLE_TITLE, accent: 'river', cards: -1, columns: 5, updatedAt: Date.now(), sample: true };
      saveSummary(sample);
      try {
        localStorage.setItem('confluence:seeded', '1');
      } catch {
        // Storage refused: the board still opens for this visit.
      }
    }
    window.history.replaceState(null, '', `/b/${sample.id}`);
    setId(sample.id);
  }, []);

  if (!id) return null;
  return <BoardScreen id={id} />;
}
