'use client';

import { useEffect, useState } from 'react';

import { BoardScreen } from './board-screen';
import { Shell } from './shell';

const BOARD_PATH = /^\/b\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function BoardFromAddress() {
  const [id, setId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setId(BOARD_PATH.exec(window.location.pathname)?.[1]?.toLowerCase() ?? null);
  }, []);

  if (id) return <BoardScreen id={id} />;
  if (id === undefined) return null;
  return (
    <Shell crumbs={<span aria-current="page">Not a board</span>}>
      <div className="title-row">
        <div className="title-block">
          <h1>There’s no board at this address</h1>
          <p className="finding">Board links look like /b/ followed by a long id. Open one from All boards.</p>
        </div>
      </div>
    </Shell>
  );
}
