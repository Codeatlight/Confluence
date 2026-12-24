import type pg from 'pg';
import * as Y from 'yjs';

/**
 * Board contents in PostgreSQL: an append-only log of Yjs updates per board.
 *
 * Yjs updates are commutative and idempotent: applying the same set in any order, even with
 * repeats, gives the same document. So writes never need to be ordered or deduplicated, and a
 * crash between two writes loses at most the update in flight (which the browser still holds
 * and sends again on reconnect).
 */
export type VersionKind = 'auto' | 'named' | 'restore';

/** A saved version as the history lists it, without the board itself. */
export interface VersionInfo {
  id: string;
  kind: VersionKind;
  name: string | null;
  authors: string[];
  restoredFrom: string | null;
  title: string;
  cards: number;
  createdAt: string;
}

export interface NewVersion {
  kind: VersionKind;
  name?: string | null;
  authors: string[];
  restoredFrom?: string | null;
  title: string;
  cards: number;
  state: Uint8Array;
}

/** Versions listed at most; older ones stay stored and restorable through newer restores. */
const VERSIONS_LISTED = 300;

export class BoardStore {
  constructor(private readonly pool: pg.Pool) {}

  /** Makes sure the board has a row. Boards are created on the device first, so this is lazy. */
  async ensureBoard(boardId: string): Promise<void> {
    await this.pool.query(`INSERT INTO boards (id, name) VALUES ($1, 'Untitled board') ON CONFLICT (id) DO NOTHING`, [boardId]);
  }

  /** Every stored update for the board, merged into one, or null for a board with no content. */
  async load(boardId: string): Promise<{ update: Uint8Array | null; rows: number }> {
    const { rows } = await this.pool.query<{ data: Buffer }>('SELECT data FROM board_updates WHERE board_id = $1 ORDER BY id', [boardId]);
    if (rows.length === 0) return { update: null, rows: 0 };
    return { update: Y.mergeUpdates(rows.map((r) => new Uint8Array(r.data))), rows: rows.length };
  }

  async append(boardId: string, update: Uint8Array): Promise<void> {
    await this.pool.query('INSERT INTO board_updates (board_id, data) VALUES ($1, $2)', [boardId, Buffer.from(update)]);
  }

  /** Keeps the board's name in the database in step with the title inside the document. */
  async rename(boardId: string, name: string): Promise<void> {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled board';
    await this.pool.query('UPDATE boards SET name = $2, updated_at = now() WHERE id = $1', [boardId, clean]);
  }

  async touch(boardId: string): Promise<void> {
    await this.pool.query('UPDATE boards SET updated_at = now() WHERE id = $1', [boardId]);
  }

  /**
   * Replaces the board's rows with one merged row. It reads and deletes the same rows inside one
   * transaction under a lock, so an update appended meanwhile (it has a higher id) is never lost.
   * Returns how many rows were merged.
   */
  async compact(boardId: string): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`board:${boardId}`]);
      const { rows } = await client.query<{ id: string; data: Buffer }>('SELECT id, data FROM board_updates WHERE board_id = $1 ORDER BY id', [boardId]);
      if (rows.length < 2) {
        await client.query('COMMIT');
        return 0;
      }
      const merged = Y.mergeUpdates(rows.map((r) => new Uint8Array(r.data)));
      const lastId = rows.at(-1)!.id;
      await client.query('DELETE FROM board_updates WHERE board_id = $1 AND id <= $2', [boardId, lastId]);
      await client.query('INSERT INTO board_updates (board_id, data) VALUES ($1, $2)', [boardId, Buffer.from(merged)]);
      await client.query('COMMIT');
      return rows.length;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async count(boardId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>('SELECT count(*) AS n FROM board_updates WHERE board_id = $1', [boardId]);
    return Number(rows[0]!.n);
  }

  // ---- Versions -------------------------------------------------------------------------

  async saveVersion(boardId: string, v: NewVersion): Promise<VersionInfo> {
    const { rows } = await this.pool.query<VersionRow>(
      `INSERT INTO board_versions (board_id, kind, name, authors, restored_from, title, cards, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING ${VERSION_COLUMNS}`,
      [boardId, v.kind, v.name ?? null, JSON.stringify(v.authors), v.restoredFrom ?? null, v.title, v.cards, Buffer.from(v.state)],
    );
    await this.thinVersions(boardId);
    return toInfo(rows[0]!);
  }

  async hasVersions(boardId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('SELECT 1 FROM board_versions WHERE board_id = $1 LIMIT 1', [boardId]);
    return (rowCount ?? 0) > 0;
  }

  /** Newest first. */
  async versions(boardId: string): Promise<VersionInfo[]> {
    const { rows } = await this.pool.query<VersionRow>(
      `SELECT ${VERSION_COLUMNS} FROM board_versions WHERE board_id = $1 ORDER BY created_at DESC, id DESC LIMIT ${VERSIONS_LISTED}`,
      [boardId],
    );
    return rows.map(toInfo);
  }

  async version(boardId: string, versionId: string): Promise<(VersionInfo & { state: Uint8Array }) | null> {
    const { rows } = await this.pool.query<VersionRow & { state: Buffer }>(
      `SELECT ${VERSION_COLUMNS}, state FROM board_versions WHERE board_id = $1 AND id = $2`,
      [boardId, versionId],
    );
    const row = rows[0];
    return row ? { ...toInfo(row), state: new Uint8Array(row.state) } : null;
  }

  /**
   * Keeps history from growing without end. Named versions and restores are kept. Automatic
   * ones are all kept for a day, then the last of each hour for a week, then the last of each day.
   */
  async thinVersions(boardId: string): Promise<number> {
    const { rowCount } = await this.pool.query(
      `DELETE FROM board_versions v USING (
         SELECT id, row_number() OVER (
           PARTITION BY CASE WHEN created_at > now() - interval '7 days'
             THEN date_trunc('hour', created_at) ELSE date_trunc('day', created_at) END
           ORDER BY created_at DESC, id DESC) AS n
         FROM board_versions
         WHERE board_id = $1 AND kind = 'auto' AND created_at < now() - interval '1 day'
       ) old
       WHERE v.id = old.id AND old.n > 1`,
      [boardId],
    );
    return rowCount ?? 0;
  }
}

const VERSION_COLUMNS = 'id, kind, name, authors, restored_from, title, cards, created_at';

interface VersionRow {
  id: string;
  kind: VersionKind;
  name: string | null;
  authors: string[];
  restored_from: string | null;
  title: string;
  cards: number;
  created_at: Date;
}

function toInfo(row: VersionRow): VersionInfo {
  return {
    id: String(row.id),
    kind: row.kind,
    name: row.name,
    authors: row.authors,
    restoredFrom: row.restored_from === null ? null : String(row.restored_from),
    title: row.title,
    cards: row.cards,
    createdAt: row.created_at.toISOString(),
  };
}
