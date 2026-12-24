import { expect, test, type Page } from '@playwright/test';

import { addCard, cardTitles, device, newBoard, person, signIn, signUp, status, waitForOfflineSupport } from './helpers';

test('two devices edit offline, reconnect, and end up with the same board', async ({ browser }) => {
  // One person, two devices: the same account signed in on each.
  const aanya = person('Aanya Gupta');
  const laptop = await device(browser);
  const phone = await device(browser);
  await signUp(laptop.page, aanya);
  await signIn(phone.page, aanya);

  // The laptop makes a board; the phone opens it from its link.
  const link = await newBoard(laptop.page, 'Spring fest');
  await expect(status(laptop.page)).toHaveText('Synced');

  await phone.page.goto(link);
  await expect(phone.page.getByRole('region', { name: 'Doing' })).toBeVisible();
  await expect(status(phone.page)).toHaveText('Synced');
  // Exactly one set of columns: the phone waited for the real board instead of making its own.
  await expect(phone.page.locator('section.column')).toHaveCount(3);

  await waitForOfflineSupport(laptop.page);
  await waitForOfflineSupport(phone.page);

  // Both lose the network.
  await laptop.context.setOffline(true);
  await phone.context.setOffline(true);
  await expect(status(laptop.page)).toHaveText('Offline, saved on this device');
  await expect(laptop.page.locator('.conn-chip')).toContainText('Offline');

  // Each edits on its own.
  await addCard(laptop.page, 'To do', 'Book the auditorium');
  await addCard(laptop.page, 'Doing', 'Sponsor deck');
  await addCard(phone.page, 'To do', 'Print the posters');
  await expect(status(laptop.page)).toHaveText('Offline, 2 changes not sent yet');
  await expect(laptop.page.locator('.conn-count')).toHaveText('2 waiting');
  await expect(status(phone.page)).toHaveText('Offline, 1 change not sent yet');

  // Still offline, the laptop reloads: the app and the board come back from the device.
  await laptop.page.reload();
  await expect(laptop.page.getByRole('region', { name: 'Doing' }).getByText('Sponsor deck')).toBeVisible();
  await expect(status(laptop.page)).toHaveText('Offline, 2 changes not sent yet');

  // A board made while offline opens too, from the page the service worker keeps for that.
  await newBoard(laptop.page, 'Made on the train');
  await expect(laptop.page.getByRole('region', { name: 'To do' })).toBeVisible();
  await laptop.page.goto(link);
  await expect(laptop.page.getByText('Sponsor deck')).toBeVisible();

  // Back online: both send what they have and receive the other's edits.
  await laptop.context.setOffline(false);
  await phone.context.setOffline(false);
  const expected = ['Book the auditorium', 'Print the posters', 'Sponsor deck'];
  await expect.poll(() => cardTitles(laptop.page)).toEqual(expected);
  await expect.poll(() => cardTitles(phone.page)).toEqual(expected);
  await expect(status(laptop.page)).toHaveText('Synced');
  await expect(status(phone.page)).toHaveText('Synced');
  await expect(laptop.page.locator('.conn-chip')).toHaveCount(0);

  // Same board, card for card and column for column.
  const layout = (page: Page) =>
    page.locator('section.column').evaluateAll((columns) =>
      columns.map((c) => [c.querySelector('h2, h3')?.textContent, [...c.querySelectorAll('.card-title')].map((t) => t.textContent)]),
    );
  expect(await layout(phone.page)).toEqual(await layout(laptop.page));

  // A third device opening the link now gets everything from the server.
  const tablet = await device(browser);
  await signIn(tablet.page, aanya, new URL(link).pathname);
  await tablet.page.goto(link);
  await expect.poll(() => cardTitles(tablet.page)).toEqual(expected);
});

test('the sample board opens with no network after one visit to its link', async ({ browser }) => {
  const visitor = await device(browser);
  await visitor.page.goto('/demo');
  await expect(visitor.page.getByRole('region', { name: 'Doing' })).toBeVisible();
  await waitForOfflineSupport(visitor.page);
  // The link turns into the board's own address, so that is the page the device has to keep.
  await visitor.page.waitForURL(/\/b\/[0-9a-f-]{36}$/);
  await expect.poll(() => visitor.page.evaluate(async () => (await caches.match(location.pathname)) !== undefined)).toBe(true);

  await visitor.context.setOffline(true);
  await visitor.page.reload();
  await expect(visitor.page.getByRole('region', { name: 'Doing' })).toBeVisible();
  await expect(visitor.page.locator('.cards .card')).toHaveCount(14);

  // The description editor is a file of its own, loaded when a card opens. None was opened yet.
  await visitor.page.locator('.card-title', { hasText: 'Sponsor deck' }).click();
  const description = visitor.page.getByRole('dialog', { name: 'Card' }).getByRole('textbox', { name: 'Description' });
  await description.click();
  await visitor.page.keyboard.type('Written on the train.');
  await expect(description).toContainText('Written on the train.');
});
