-- Saved versions of a board, for its history. Each holds the whole board at that moment (a Yjs
-- state), so any version can be shown or restored on its own.
--   auto     saved by the server after a burst of editing
--   named    saved by someone, with a name
--   restore  the board just after someone restored an earlier version
CREATE TABLE board_versions (
  id bigserial PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('auto', 'named', 'restore')),
  name text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 80),
  -- Who changed the board since the version before (names as they were then).
  authors jsonb NOT NULL DEFAULT '[]',
  -- For a restore: the version it went back to.
  restored_from bigint REFERENCES board_versions (id) ON DELETE SET NULL,
  title text NOT NULL,
  cards integer NOT NULL,
  state bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX board_versions_by_board ON board_versions (board_id, created_at DESC);
