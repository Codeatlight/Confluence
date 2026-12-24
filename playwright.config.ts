import { defineConfig } from '@playwright/test';

// Ports of their own, so the tests can run while `npm run dev` is up.
const WEB_PORT = 3200;
const SYNC_PORT = 3201;

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    // The Chrome already installed on the machine (or the CI runner); no browser download.
    channel: process.env.PW_CHANNEL ?? 'chrome',
    trace: 'retain-on-failure',
  },
  webServer: {
    // The service worker only runs in a production build, so the tests use one, built into its
    // own folder with this run's sync server address baked in.
    command: 'npm run build -w @confluence/web && node scripts/dev.mjs --prod --fresh-db',
    url: `http://localhost:${WEB_PORT}`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      WEB_PORT: String(WEB_PORT),
      SYNC_PORT: String(SYNC_PORT),
      PG_PORT: '54339',
      NEXT_DIST_DIR: '.next-e2e',
      NEXT_PUBLIC_SYNC_URL: `http://localhost:${SYNC_PORT}`,
    },
  },
});
