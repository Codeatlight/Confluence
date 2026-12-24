import type pg from 'pg';

import { hashToken, newToken } from './auth';

export type Role = 'owner' | 'editor' | 'viewer';
export const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Member extends User {
  role: Role;
}

export interface InviteInfo {
  id: string;
  boardId: string;
  boardName: string;
  role: 'editor' | 'viewer';
  invitedBy: string;
  expiresAt: string;
  usable: boolean;
}

const SESSION_DAYS = 30;
const INVITE_DAYS = 7;

/** Users, sessions, board membership and invite links in PostgreSQL. */
export class Accounts {
  constructor(private readonly pool: pg.Pool) {}

  // ---- Users and sessions -----------------------------------------------------------------

  /** The new user, or null when the email already has an account. */
  async createUser(email: string, name: string, passwordHash: string): Promise<User | null> {
    const { rows } = await this.pool.query<User>(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name`,
      [email, name, passwordHash],
    );
    return rows[0] ?? null;
  }

  async userByEmail(email: string): Promise<(User & { passwordHash: string }) | null> {
    const { rows } = await this.pool.query<User & { passwordHash: string }>(
      'SELECT id, email, name, password_hash AS "passwordHash" FROM users WHERE email = $1',
      [email],
    );
    return rows[0] ?? null;
  }

  async createSession(userId: string): Promise<{ token: string; maxAgeSeconds: number }> {
    const token = newToken();
    await this.pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`, [
      hashToken(token),
      userId,
      SESSION_DAYS,
    ]);
    return { token, maxAgeSeconds: SESSION_DAYS * 86_400 };
  }

  async sessionUser(token: string): Promise<User | null> {
    const { rows } = await this.pool.query<User>(
      `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    return rows[0] ?? null;
  }

  async userName(userId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ name: string }>('SELECT name FROM users WHERE id = $1', [userId]);
    return rows[0]?.name ?? null;
  }

  async deleteSession(token: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  }

  // ---- Who may open a board ---------------------------------------------------------------

  async roleOf(boardId: string, userId: string): Promise<Role | null> {
    const { rows } = await this.pool.query<{ role: Role }>('SELECT role FROM board_members WHERE board_id = $1 AND user_id = $2', [boardId, userId]);
    return rows[0]?.role ?? null;
  }

  /**
   * The user's role on the board, making them its owner when nobody owns it yet. Boards are
   * made on a device, offline if need be, so the server first hears of one when its maker syncs
   * it; that person becomes the owner. Boards made before accounts existed are claimed the same
   * way, by the first signed-in person to sync them. Null: the board belongs to someone else.
   */
  async access(boardId: string, userId: string): Promise<Role | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Two first syncs at the same moment must not both become owner.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`owner:${boardId}`]);
      const member = await client.query<{ role: Role }>('SELECT role FROM board_members WHERE board_id = $1 AND user_id = $2', [boardId, userId]);
      let role = member.rows[0]?.role ?? null;
      if (!role) {
        await client.query(`INSERT INTO boards (id, name) VALUES ($1, 'Untitled board') ON CONFLICT (id) DO NOTHING`, [boardId]);
        const claimed = await client.query('UPDATE boards SET owner_id = $2 WHERE id = $1 AND owner_id IS NULL RETURNING id', [boardId, userId]);
        if (claimed.rowCount === 1) {
          await client.query(`INSERT INTO board_members (board_id, user_id, role) VALUES ($1, $2, 'owner')`, [boardId, userId]);
          role = 'owner';
        }
      }
      await client.query('COMMIT');
      return role;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  /** Whether a board would be claimed by the next person to sync it (no owner yet). */
  async isClaimable(boardId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ owner_id: string | null }>('SELECT owner_id FROM boards WHERE id = $1', [boardId]);
    return rows.length === 0 || rows[0]!.owner_id === null;
  }

  async boardsOf(userId: string) {
    const { rows } = await this.pool.query<{ id: string; name: string; role: Role; updatedAt: string; owner: string | null }>(
      `SELECT b.id, b.name, m.role, b.updated_at AS "updatedAt", o.name AS owner
       FROM board_members m JOIN boards b ON b.id = m.board_id LEFT JOIN users o ON o.id = b.owner_id
       WHERE m.user_id = $1 ORDER BY b.updated_at DESC LIMIT 200`,
      [userId],
    );
    return rows;
  }

  async members(boardId: string): Promise<Member[]> {
    const { rows } = await this.pool.query<Member>(
      `SELECT u.id, u.email, u.name, m.role FROM board_members m JOIN users u ON u.id = m.user_id
       WHERE m.board_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, m.added_at`,
      [boardId],
    );
    return rows;
  }

  /** Changes an editor or viewer's role; the owner's own row is never changed here. */
  async setRole(boardId: string, userId: string, role: 'editor' | 'viewer'): Promise<boolean> {
    const res = await this.pool.query(`UPDATE board_members SET role = $3 WHERE board_id = $1 AND user_id = $2 AND role <> 'owner'`, [boardId, userId, role]);
    return res.rowCount === 1;
  }

  async removeMember(boardId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(`DELETE FROM board_members WHERE board_id = $1 AND user_id = $2 AND role <> 'owner'`, [boardId, userId]);
    return res.rowCount === 1;
  }

  // ---- Invite links -----------------------------------------------------------------------

  async createInvite(boardId: string, role: 'editor' | 'viewer', createdBy: string) {
    const token = newToken();
    const { rows } = await this.pool.query<{ id: string; expiresAt: string }>(
      `INSERT INTO invites (token_hash, board_id, role, created_by, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(days => $5)) RETURNING id, expires_at AS "expiresAt"`,
      [hashToken(token), boardId, role, createdBy, INVITE_DAYS],
    );
    return { token, ...rows[0]! };
  }

  /** Links still usable: not revoked, not expired. */
  async invites(boardId: string) {
    const { rows } = await this.pool.query<{ id: string; role: string; createdAt: string; expiresAt: string; uses: number; createdBy: string }>(
      `SELECT i.id, i.role, i.created_at AS "createdAt", i.expires_at AS "expiresAt", i.uses, u.name AS "createdBy"
       FROM invites i JOIN users u ON u.id = i.created_by
       WHERE i.board_id = $1 AND i.revoked_at IS NULL AND i.expires_at > now() ORDER BY i.created_at DESC`,
      [boardId],
    );
    return rows;
  }

  async revokeInvite(boardId: string, inviteId: string): Promise<boolean> {
    const res = await this.pool.query('UPDATE invites SET revoked_at = now() WHERE id = $1 AND board_id = $2 AND revoked_at IS NULL', [inviteId, boardId]);
    return res.rowCount === 1;
  }

  async invite(token: string): Promise<InviteInfo | null> {
    const { rows } = await this.pool.query<InviteInfo>(
      `SELECT i.id, i.board_id AS "boardId", b.name AS "boardName", i.role, u.name AS "invitedBy", i.expires_at AS "expiresAt",
              (i.revoked_at IS NULL AND i.expires_at > now()) AS usable
       FROM invites i JOIN boards b ON b.id = i.board_id JOIN users u ON u.id = i.created_by
       WHERE i.token_hash = $1`,
      [hashToken(token)],
    );
    return rows[0] ?? null;
  }

  /**
   * Adds the user to the invite's board. Someone who already has a higher role keeps it: a
   * viewer link never demotes an editor, and the owner stays owner. Returns the role they now
   * have, or null when the link is unknown, revoked or expired.
   */
  async acceptInvite(token: string, userId: string): Promise<{ boardId: string; role: Role } | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ id: string; boardId: string; role: 'editor' | 'viewer' }>(
        `SELECT id, board_id AS "boardId", role FROM invites
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`,
        [hashToken(token)],
      );
      const invite = rows[0];
      if (!invite) {
        await client.query('ROLLBACK');
        return null;
      }
      const current = await client.query<{ role: Role }>('SELECT role FROM board_members WHERE board_id = $1 AND user_id = $2', [invite.boardId, userId]);
      const had = current.rows[0]?.role;
      let role: Role = invite.role;
      if (had && RANK[had] >= RANK[invite.role]) {
        role = had;
      } else {
        await client.query(
          `INSERT INTO board_members (board_id, user_id, role) VALUES ($1, $2, $3)
           ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
          [invite.boardId, userId, invite.role],
        );
        await client.query('UPDATE invites SET uses = uses + 1 WHERE id = $1', [invite.id]);
      }
      await client.query('COMMIT');
      return { boardId: invite.boardId, role };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
