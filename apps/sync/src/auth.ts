import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// ---- Passwords -----------------------------------------------------------------------------

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 32 };

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions) {
  return new Promise<Buffer>((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, keylen, { ...options, maxmem: 128 * options.N! * options.r! * 2 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

/** scrypt (memory-hard, built into Node), stored with its parameters so they can be raised later. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(key, expected);
}

/**
 * Checked against when the email is unknown, so "no such account" takes as long as "wrong
 * password" and the timing does not reveal who has an account.
 */
export const DUMMY_HASH = await hashPassword(randomBytes(12).toString('base64'));

// ---- Random tokens (sessions, invite links) -------------------------------------------------

/** 32 random bytes, URL-safe. The browser or link holds this; the database holds its hash. */
export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest();

// ---- Tickets: a signed pass for one WebSocket connection ----------------------------------

/**
 * The web app and the sync server are on different sites when hosted (Vercel and Render), so
 * the session cookie cannot reach the WebSocket. Instead the browser asks the API, which can
 * see the cookie, for a ticket: "user U may connect to board B until time T", signed with the
 * server's secret. Tickets are short-lived and only prove who is connecting; what they may do
 * is looked up when the socket opens.
 */
export class Tickets {
  constructor(
    private readonly secret: Buffer,
    private readonly ttlMs = 5 * 60_000,
  ) {}

  issue(userId: string, boardId: string, now = Date.now()): string {
    const body = `${userId}.${boardId}.${now + this.ttlMs}`;
    return `${Buffer.from(body).toString('base64url')}.${this.sign(body)}`;
  }

  /** The user id, or null when the ticket is forged, expired or for another board. */
  verify(ticket: string, boardId: string, now = Date.now()): string | null {
    const [encoded, signature] = ticket.split('.');
    if (!encoded || !signature) return null;
    const body = Buffer.from(encoded, 'base64url').toString();
    const expected = Buffer.from(this.sign(body));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const [userId, forBoard, expires] = body.split('.');
    if (forBoard !== boardId || !(Number(expires) > now) || !userId) return null;
    return userId;
  }

  private sign(body: string) {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }
}

// ---- Input checks --------------------------------------------------------------------------

export const normaliseEmail = (email: string) => email.trim().toLowerCase();
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 10;
