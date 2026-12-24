import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'sync',
    globalSetup: ['./test/global-setup.ts'],
    // One PostgreSQL for the whole run; starting it takes a few seconds.
    hookTimeout: 60_000,
  },
});
