import { loadConfig } from './config';
import { createPool, migrate } from './db';
import { createSyncServer } from './server';

const config = loadConfig();
const pool = createPool(config.databaseUrl);

const applied = await migrate(pool);
if (applied.length > 0) console.log(`Applied migrations: ${applied.join(', ')}`);

const server = createSyncServer({
  pool,
  allowedOrigins: config.allowedOrigins,
  authSecret: config.authSecret,
  secureCookies: config.secureCookies,
  trustProxy: config.trustProxy,
});
server.listen(config.port, () => {
  if (config.authSecretGenerated) console.log('AUTH_SECRET is not set: using a random one, so sign-in tickets reset on restart');
  console.log(`Sync server on http://localhost:${config.port} (allowing ${config.allowedOrigins.join(', ')})`);
});

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: saving open boards and closing`);
  await server.shutdown().catch((err: Error) => console.error(err.message));
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));
