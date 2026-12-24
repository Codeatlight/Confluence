import { defineProject } from 'vitest/config';

// Unit tests for the web app's plain helpers (src/lib/*.test.ts); the screens are covered by
// the Playwright tests in e2e/.
export default defineProject({
  test: { name: 'web', include: ['src/**/*.test.ts'] },
});
