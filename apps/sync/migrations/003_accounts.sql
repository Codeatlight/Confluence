-- Accounts, sign-in sessions, who may open which board, and invite links.

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stored lower-cased and trimmed by the server, so the unique index is case-insensitive.
  email text NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  -- scrypt$N$r$p$salt$hash, from node:crypto; never the password itself.
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The browser holds a random token in an HttpOnly cookie; only its SHA-256 is stored, so a
-- leaked copy of this table cannot be used to sign in.
CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

ALTER TABLE boards ADD COLUMN owner_id uuid REFERENCES users (id) ON DELETE SET NULL;

CREATE TABLE board_members (
  board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id)
);
CREATE INDEX board_members_user ON board_members (user_id);
-- Exactly one owner per board.
CREATE UNIQUE INDEX board_members_one_owner ON board_members (board_id) WHERE role = 'owner';

-- An invite link carries a random token; as with sessions only its hash is stored.
CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE,
  board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_by uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  uses integer NOT NULL DEFAULT 0
);
CREATE INDEX invites_board ON invites (board_id);
