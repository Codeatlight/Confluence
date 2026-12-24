import { randomBytes } from 'node:crypto';

export interface Config {
  port: number;
  databaseUrl: string;
  /** Browser origins allowed to call the server; the web app's address. */
  allowedOrigins: string[];
  /** Signs WebSocket tickets; must be the same on every copy of the server. */
  authSecret: Buffer;
  /** True when AUTH_SECRET was not set and a random one was made for this run. */
  authSecretGenerated: boolean;
  secureCookies: boolean;
  trustProxy: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. Run `npm run dev` from the project root to start a local database.');
  }
  const port = Number(env.PORT ?? 3101);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PORT must be a port number, got "${env.PORT}"`);
  }
  const secret = env.AUTH_SECRET;
  if (secret !== undefined && secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters');
  if (!secret && env.NODE_ENV === 'production') throw new Error('Set AUTH_SECRET (32+ random characters) in production');
  return {
    port,
    authSecret: secret ? Buffer.from(secret) : randomBytes(32),
    authSecretGenerated: !secret,
    // The session cookie travels only over HTTPS when the site is served over HTTPS.
    secureCookies: (env.COOKIE_SECURE ?? (env.NODE_ENV === 'production' ? '1' : '0')) === '1',
    trustProxy: env.TRUST_PROXY === '1',
    databaseUrl,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? 'http://localhost:3100')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}
