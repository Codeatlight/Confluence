-- The board's contents: an append-only log of Yjs updates. Applying every row, in any order,
-- rebuilds the board; the server merges old rows into one now and then to keep the log short.
ALTER TABLE boards ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE board_updates (
  id bigserial PRIMARY KEY,
  board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX board_updates_by_board ON board_updates (board_id, id);
