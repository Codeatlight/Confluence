import { expect, test } from '@playwright/test';

test('the system check finds every part working, without an account', async ({ page }) => {
  await page.goto('/status');
  const rows = page.locator('.checks li');
  await expect(rows).toHaveCount(6);
  for (const name of ['Web app', 'Sync server', 'Database', 'Live connection', 'Merging (Yjs)', 'Offline mode']) {
    const row = rows.filter({ has: page.locator('.label-col', { hasText: name }) });
    await expect(row, name).toHaveAttribute('data-state', 'ok');
  }
});
