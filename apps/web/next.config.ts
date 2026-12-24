import { resolve } from 'node:path';

import type { NextConfig } from 'next';

/** One id per build: it names the service worker's cache, so a new build replaces the old files. */
const buildId = process.env.BUILD_ID ?? `b${Date.now().toString(36)}`;

const SYNC_HTTP = (process.env.NEXT_PUBLIC_SYNC_URL ?? 'http://localhost:3101').replace(/\/$/, '');

const nextConfig: NextConfig = {
  // The shared board package is TypeScript source; Next compiles it with the app.
  transpilePackages: ['@confluence/board'],
  // The repository root, where npm installs everything for all workspaces.
  turbopack: { root: resolve(process.cwd(), '../..') },
  poweredByHeader: false,
  // Dev only: lets 127.0.0.1 load the dev scripts, to try a second "device" on one machine.
  allowedDevOrigins: ['127.0.0.1'],
  // The end-to-end tests build into their own folder, with their own sync server address.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  generateBuildId: () => buildId,
  env: { NEXT_PUBLIC_BUILD_ID: buildId },
  // The sync server's API answers at the web app's own address, so the session cookie is
  // first-party (and HttpOnly) even when the two are hosted on different sites.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${SYNC_HTTP}/api/:path*` }];
  },
  async headers() {
    return [
      {
        // The browser must always ask for a fresh worker script, never a cached one.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};

export default nextConfig;
