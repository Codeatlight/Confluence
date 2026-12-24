import { expect, test, type Page } from '@playwright/test';

import { addCard, device, inviteLink, join, newBoard, person, signUp, status } from './helpers';

const cardDialog = (page: Page) => page.getByRole('dialog', { name: /^Card/ });
const description = (page: Page) => cardDialog(page).getByRole('textbox', { name: 'Description' });

async function openCard(page: Page, title: string) {
  await page.locator('.card-title', { hasText: title }).click();
  await expect(description(page)).toBeVisible();
}

test('two people write one card description together, see each other’s carets, and share a checklist', async ({ browser }) => {
  const owner = await device(browser);
  const editor = await device(browser);
  await signUp(owner.page, person('Aanya Gupta'));
  await newBoard(owner.page, 'Fest volunteers');
  await expect(status(owner.page)).toHaveText('Synced');
  await addCard(owner.page, 'To do', 'Book the hall');
  await join(editor.page, await inviteLink(owner.page, 'Can edit'), 'Kabir Mehta');
  await expect(status(editor.page)).toHaveText('Synced');

  await openCard(owner.page, 'Book the hall');
  await openCard(editor.page, 'Book the hall');

  // Kabir types; Aanya sees the words arrive and his caret, named, where he is typing.
  await description(editor.page).click();
  await editor.page.keyboard.type('Main auditorium seats 400.');
  await expect(description(owner.page)).toContainText('Main auditorium seats 400.');
  await expect(cardDialog(owner.page).locator('.caret')).toContainText('Kabir');

  // Aanya writes a second paragraph while he is still in the text; both keep everything.
  await description(owner.page).click();
  await owner.page.keyboard.press('Control+End');
  await owner.page.keyboard.press('Enter');
  await owner.page.keyboard.type('Ask the office about the projector.');
  for (const page of [owner.page, editor.page]) {
    await expect(description(page)).toContainText('Main auditorium seats 400.');
    await expect(description(page)).toContainText('Ask the office about the projector.');
  }

  // A checklist: Kabir adds items, Aanya ticks one, both see the count.
  const add = cardDialog(editor.page).getByRole('textbox', { name: 'Add a checklist item' });
  await add.fill('Call the estate office');
  await add.press('Enter');
  await add.fill('Pay the deposit');
  await add.press('Enter');
  await cardDialog(owner.page).getByRole('checkbox', { name: 'Call the estate office' }).check();
  await expect(cardDialog(editor.page).getByRole('checkbox', { name: 'Call the estate office' })).toBeChecked();
  await expect(cardDialog(editor.page).getByText('1 of 2 done')).toBeVisible();

  // Closed, the card says what is inside it.
  await cardDialog(owner.page).getByRole('button', { name: 'Close' }).click();
  const face = owner.page.locator('.card', { hasText: 'Book the hall' });
  await expect(face).toContainText('Has a description');
  await expect(face).toContainText('Checklist 1 of 2 done');
});

test('description edits made offline on two devices merge into one text', async ({ browser }) => {
  const owner = await device(browser);
  const editor = await device(browser);
  await signUp(owner.page, person('Aanya Gupta'));
  await newBoard(owner.page, 'Fest volunteers');
  await expect(status(owner.page)).toHaveText('Synced');
  await addCard(owner.page, 'To do', 'Sound check');
  await join(editor.page, await inviteLink(owner.page, 'Can edit'), 'Kabir Mehta');
  await openCard(owner.page, 'Sound check');
  await openCard(editor.page, 'Sound check');
  await description(owner.page).click();
  await owner.page.keyboard.type('Mics on stage by 4pm.');
  await expect(description(editor.page)).toContainText('Mics on stage by 4pm.');

  // Both go offline and each adds a line.
  await owner.context.setOffline(true);
  await editor.context.setOffline(true);
  await expect(status(owner.page)).toHaveText(/Offline/);
  await owner.page.keyboard.press('Control+End');
  await owner.page.keyboard.type(' Two spare batteries.');
  await description(editor.page).click();
  await editor.page.keyboard.press('Control+End');
  await editor.page.keyboard.press('Enter');
  await editor.page.keyboard.type('Test the hall speakers first.');

  // Back online: one text with both lines, the same on each device.
  await owner.context.setOffline(false);
  await editor.context.setOffline(false);
  for (const page of [owner.page, editor.page]) {
    await expect(description(page)).toContainText('Mics on stage by 4pm. Two spare batteries.');
    await expect(description(page)).toContainText('Test the hall speakers first.');
  }
  // The same text on both (each sees the other's caret, so compare without carets).
  const text = (page: Page) =>
    description(page).evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.caret').forEach((c) => c.remove());
      return copy.textContent;
    });
  expect(await text(owner.page)).toBe(await text(editor.page));
});
