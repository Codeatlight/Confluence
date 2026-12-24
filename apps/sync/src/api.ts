import type { IncomingMessage, ServerResponse } from 'node:http';

import { Accounts, type Role, type User } from './accounts';
import { DUMMY_HASH, EMAIL, PASSWORD_MIN, Tickets, hashPassword, normaliseEmail, verifyPassword } from './auth';
import type { VersionInfo } from './storage';

export const SESSION_COOKIE = 'confluence_session';

export interface ApiOptions {
  accounts: Accounts;
  tickets: Tickets;
  allowedOrigins: string[];
  /** Adds `Secure` to the session cookie; on whenever the site is served over HTTPS. */
  secureCookies: boolean;
  /** Use the first X-Forwarded-For address as the client's, behind a proxy you trust. */
  trustProxy: boolean;
  /** Tells open sockets that someone's role on a board changed (null: removed). */
  onAccessChanged: (boardId: string, userId: string, role: Role | null) => void;
  /** Attempts allowed per 15 minutes. */
  limits?: Partial<Limits>;
  versions: Versions;
}

/** A board's history, as the server keeps it (see Room.saveVersion and Room.restore). */
export interface Versions {
  list(boardId: string): Promise<VersionInfo[]>;
  get(boardId: string, versionId: string): Promise<(VersionInfo & { state: Uint8Array }) | null>;
  save(boardId: string, name: string, by: User): Promise<VersionInfo | null>;
  restore(boardId: string, versionId: string, by: User): Promise<VersionInfo | null>;
}

export interface Limits {
  signupsPerAddress: number;
  signinsPerAddress: number;
  signinsPerAccount: number;
}

// A whole college lab can share one address, so the per-address limits are generous; the
// per-account one is what stops password guessing.
const DEFAULT_LIMITS: Limits = { signupsPerAddress: 30, signinsPerAddress: 100, signinsPerAccount: 10 };

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  params: string[];
  body: Record<string, unknown>;
  /** The signed-in user; throws 401 when there is none. */
  user: () => Promise<User>;
}

type Handler = (ctx: Ctx) => Promise<unknown>;

const UUID = '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})';
const IS_UUID = new RegExp(`^${UUID}$`);
const TOKEN = '([A-Za-z0-9_-]{20,100})';
const VERSION = '([0-9]{1,18})';

/**
 * The JSON API under /api: accounts, the boards you can open, who else can, and invite links.
 * In the browser it is reached through the web app's own address (Next.js forwards /api/* here),
 * so the session cookie is first-party and HttpOnly; no token is ever visible to page scripts.
 */
export function createApi(options: ApiOptions) {
  const { accounts, tickets } = options;
  const limiter = new RateLimiter();
  const limits = { ...DEFAULT_LIMITS, ...options.limits };

  async function owner(ctx: Ctx, boardId: string) {
    const user = await ctx.user();
    const role = await accounts.roleOf(boardId, user.id);
    if (role !== 'owner') throw new HttpError(role ? 403 : 404, role ? 'Only the board’s owner can do that' : 'Board not found');
    return user;
  }

  async function member(ctx: Ctx, boardId: string) {
    const user = await ctx.user();
    const role = await accounts.roleOf(boardId, user.id);
    if (!role) throw new HttpError(404, 'Board not found');
    return { user, role };
  }

  async function editor(ctx: Ctx, boardId: string) {
    const { user, role } = await member(ctx, boardId);
    if (role === 'viewer') throw new HttpError(403, 'You can view this board but not change it');
    return user;
  }

  const routes: [method: string, path: RegExp, handler: Handler][] = [
    [
      'POST',
      /^\/api\/auth\/signup$/,
      async (ctx) => {
        const email = normaliseEmail(text(ctx.body.email, 'Email', 254));
        const name = text(ctx.body.name, 'Name', 60).replace(/\s+/g, ' ');
        const password = text(ctx.body.password, 'Password', 200, false);
        if (!EMAIL.test(email)) throw new HttpError(400, 'That doesn’t look like an email address');
        if (password.length < PASSWORD_MIN) throw new HttpError(400, `Use at least ${PASSWORD_MIN} characters for the password`);
        limiter.check(`signup:${clientIp(ctx.req, options.trustProxy)}`, limits.signupsPerAddress);
        const user = await accounts.createUser(email, name, await hashPassword(password));
        if (!user) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
        await startSession(ctx.res, user.id);
        return { user };
      },
    ],
    [
      'POST',
      /^\/api\/auth\/signin$/,
      async (ctx) => {
        const email = normaliseEmail(text(ctx.body.email, 'Email', 254));
        const password = text(ctx.body.password, 'Password', 200, false);
        // Per address and per account, so one attacker can't lock someone else out entirely.
        limiter.check(`signin:${clientIp(ctx.req, options.trustProxy)}`, limits.signinsPerAddress);
        limiter.check(`signin:${email}`, limits.signinsPerAccount);
        const found = await accounts.userByEmail(email);
        const ok = await verifyPassword(password, found?.passwordHash ?? DUMMY_HASH);
        if (!found || !ok) throw new HttpError(401, 'Wrong email or password');
        await startSession(ctx.res, found.id);
        return { user: { id: found.id, email: found.email, name: found.name } };
      },
    ],
    [
      'POST',
      /^\/api\/auth\/signout$/,
      async (ctx) => {
        const token = readCookie(ctx.req, SESSION_COOKIE);
        if (token) await accounts.deleteSession(token);
        setSessionCookie(ctx.res, '', 0);
        return { ok: true };
      },
    ],
    ['GET', /^\/api\/me$/, async (ctx) => ({ user: await ctx.user() })],
    ['GET', /^\/api\/boards$/, async (ctx) => ({ boards: await accounts.boardsOf((await ctx.user()).id) })],
    [
      'GET',
      new RegExp(`^/api/boards/${UUID}/access$`),
      async (ctx) => {
        // What this person may do with the board, and a ticket for its WebSocket.
        const boardId = ctx.params[0]!;
        const user = await ctx.user();
        const role = await accounts.roleOf(boardId, user.id);
        const claimable = !role && (await accounts.isClaimable(boardId));
        if (!role && !claimable) return { role: null };
        return { role: role ?? 'owner', claimable, ticket: tickets.issue(user.id, boardId) };
      },
    ],
    [
      'GET',
      new RegExp(`^/api/boards/${UUID}/members$`),
      async (ctx) => {
        const boardId = ctx.params[0]!;
        const { user, role } = await member(ctx, boardId);
        return { you: user.id, role, members: await accounts.members(boardId) };
      },
    ],
    [
      'PATCH',
      new RegExp(`^/api/boards/${UUID}/members/${UUID}$`),
      async (ctx) => {
        const [boardId, userId] = ctx.params as [string, string];
        await owner(ctx, boardId);
        const role = ctx.body.role;
        if (role !== 'editor' && role !== 'viewer') throw new HttpError(400, 'Role must be editor or viewer');
        if (!(await accounts.setRole(boardId, userId, role))) throw new HttpError(404, 'That person isn’t on this board');
        options.onAccessChanged(boardId, userId, role);
        return { ok: true };
      },
    ],
    [
      'DELETE',
      new RegExp(`^/api/boards/${UUID}/members/${UUID}$`),
      async (ctx) => {
        // The owner removes people; anyone else may remove only themself (leave the board).
        const [boardId, userId] = ctx.params as [string, string];
        const { user, role } = await member(ctx, boardId);
        if (userId !== user.id && role !== 'owner') throw new HttpError(403, 'Only the board’s owner can remove people');
        if (!(await accounts.removeMember(boardId, userId))) throw new HttpError(400, 'The owner can’t be removed from their own board');
        options.onAccessChanged(boardId, userId, null);
        return { ok: true };
      },
    ],
    [
      'GET',
      new RegExp(`^/api/boards/${UUID}/invites$`),
      async (ctx) => {
        await owner(ctx, ctx.params[0]!);
        return { invites: await accounts.invites(ctx.params[0]!) };
      },
    ],
    [
      'POST',
      new RegExp(`^/api/boards/${UUID}/invites$`),
      async (ctx) => {
        const boardId = ctx.params[0]!;
        const user = await owner(ctx, boardId);
        const role = ctx.body.role;
        if (role !== 'editor' && role !== 'viewer') throw new HttpError(400, 'Role must be editor or viewer');
        limiter.check(`invite:${user.id}`, 60);
        const invite = await accounts.createInvite(boardId, role, user.id);
        return { id: invite.id, token: invite.token, path: `/invite/${invite.token}`, expiresAt: invite.expiresAt };
      },
    ],
    [
      'DELETE',
      new RegExp(`^/api/boards/${UUID}/invites/${UUID}$`),
      async (ctx) => {
        const [boardId, inviteId] = ctx.params as [string, string];
        await owner(ctx, boardId);
        if (!(await accounts.revokeInvite(boardId, inviteId))) throw new HttpError(404, 'No such link');
        return { ok: true };
      },
    ],
    [
      'GET',
      new RegExp(`^/api/boards/${UUID}/versions$`),
      async (ctx) => {
        // Everyone on the board may look back through it; only editors may change it.
        await member(ctx, ctx.params[0]!);
        return { versions: await options.versions.list(ctx.params[0]!) };
      },
    ],
    [
      'GET',
      new RegExp(`^/api/boards/${UUID}/versions/${VERSION}$`),
      async (ctx) => {
        const [boardId, versionId] = ctx.params as [string, string];
        await member(ctx, boardId);
        const found = await options.versions.get(boardId, versionId);
        if (!found) throw new HttpError(404, 'That version doesn’t exist');
        const { state, ...version } = found;
        return { version, state: Buffer.from(state).toString('base64') };
      },
    ],
    [
      'POST',
      new RegExp(`^/api/boards/${UUID}/versions$`),
      async (ctx) => {
        const boardId = ctx.params[0]!;
        const user = await editor(ctx, boardId);
        const name = text(ctx.body.name, 'Name', 80).replace(/\s+/g, ' ');
        limiter.check(`version:${user.id}`, 60);
        return { version: await options.versions.save(boardId, name, user) };
      },
    ],
    [
      'POST',
      new RegExp(`^/api/boards/${UUID}/versions/${VERSION}/restore$`),
      async (ctx) => {
        const [boardId, versionId] = ctx.params as [string, string];
        const user = await editor(ctx, boardId);
        limiter.check(`restore:${user.id}`, 30);
        const version = await options.versions.restore(boardId, versionId, user);
        if (!version) throw new HttpError(404, 'That version doesn’t exist');
        return { version };
      },
    ],
    [
      'GET',
      new RegExp(`^/api/invites/${TOKEN}$`),
      async (ctx) => {
        // A preview for the invite page; anyone holding the link may see the board's name.
        limiter.check(`invite-look:${clientIp(ctx.req, options.trustProxy)}`, 60);
        const invite = await accounts.invite(ctx.params[0]!);
        if (!invite) throw new HttpError(404, 'This invite link doesn’t exist');
        return { boardId: invite.boardId, boardName: invite.boardName, role: invite.role, invitedBy: invite.invitedBy, usable: invite.usable };
      },
    ],
    [
      'POST',
      new RegExp(`^/api/invites/${TOKEN}/accept$`),
      async (ctx) => {
        const user = await ctx.user();
        const result = await accounts.acceptInvite(ctx.params[0]!, user.id);
        if (!result) throw new HttpError(410, 'This invite link has expired or was turned off. Ask for a new one.');
        options.onAccessChanged(result.boardId, user.id, result.role);
        return result;
      },
    ],
  ];

  async function startSession(res: ServerResponse, userId: string) {
    const { token, maxAgeSeconds } = await accounts.createSession(userId);
    setSessionCookie(res, token, maxAgeSeconds);
  }

  function setSessionCookie(res: ServerResponse, value: string, maxAge: number) {
    const parts = [`${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
    if (options.secureCookies) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  /** Handles a request under /api. */
  return async function handle(req: IncomingMessage, res: ServerResponse, path: string) {
    try {
      const method = req.method ?? 'GET';
      let matched: [Handler, string[]] | null = null;
      let pathKnown = false;
      for (const [m, pattern, handler] of routes) {
        const match = pattern.exec(path);
        if (!match) continue;
        pathKnown = true;
        if (m === method) {
          // Board and user ids are compared lower-cased; invite tokens are case-sensitive.
          matched = [handler, match.slice(1).map((p) => (IS_UUID.test(p) ? p.toLowerCase() : p))];
          break;
        }
      }
      if (!matched) throw new HttpError(pathKnown ? 405 : 404, pathKnown ? 'Method not allowed' : 'Not found');
      const [handler, params] = matched;

      let body: Record<string, unknown> = {};
      if (method !== 'GET') {
        // A change is accepted only from the web app's own pages. Browsers always send Origin
        // on these requests, and requiring JSON means another site's form can't send one.
        const origin = req.headers.origin;
        if (origin !== undefined && !options.allowedOrigins.includes(origin)) throw new HttpError(403, 'Requests from other sites are refused');
        body = await readJson(req);
      }

      let cached: User | null | undefined;
      const user = async () => {
        if (cached === undefined) {
          const token = readCookie(req, SESSION_COOKIE);
          cached = token ? await accounts.sessionUser(token) : null;
        }
        if (!cached) throw new HttpError(401, 'Sign in first');
        return cached;
      };

      const result = await handler({ req, res, params, body, user });
      sendJson(res, 200, result);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err.status === 429) res.setHeader('Retry-After', '60');
        sendJson(res, err.status, { error: err.message });
      } else {
        console.error('API error:', err);
        sendJson(res, 500, { error: 'Something went wrong on the server' });
      }
    }
  };
}

function text(value: unknown, field: string, max: number, trim = true): string {
  if (typeof value !== 'string') throw new HttpError(400, `${field} is required`);
  const v = trim ? value.trim() : value;
  if (!v) throw new HttpError(400, `${field} is required`);
  if (v.length > max) throw new HttpError(400, `${field} is too long`);
  return v;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 16 * 1024) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, 'The request body is not valid JSON');
}

export function readCookie(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

function clientIp(req: IncomingMessage, trustProxy: boolean) {
  const forwarded = req.headers['x-forwarded-for'];
  if (trustProxy && typeof forwarded === 'string') return forwarded.split(',')[0]!.trim();
  return req.socket.remoteAddress ?? 'unknown';
}

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** A fixed window per key: at most `limit` attempts in 15 minutes. In memory, per server. */
class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly windowMs = 15 * 60_000;

  check(key: string, limit: number) {
    const now = Date.now();
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    if (++entry.count > limit) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
  }
}
