import { expect, test, type Page } from '@playwright/test';

import { addCard, device, inviteLink, join, newBoard, person, signUp, status } from './helpers';

const river = (page: Page) => page.getByRole('listbox', { name: 'Versions, newest first' });
const titlesOnBoard = (page: Page) => page.locator('.cards .card-title').allTextContents();

async function openHistory(page: Page) {
  await page.getByRole('button', { name: 'History' }).click();
  await expect(river(page)).toBeVisible();
}

test('someone walks back through the board’s history, restores a version for everyone, and takes it back', async ({ browser }) => {
  const owner = await device(browser);
  const editor = await device(browser);
  await signUp(owner.page, person('Aanya Gupta'));
  await newBoard(owner.page, 'Fest volunteers');
  await expect(status(owner.page)).toHaveText('Synced');
  await addCard(owner.page, 'To do', 'Book the hall');
  await addCard(owner.page, 'To do', 'Print posters');
  await join(editor.page, await inviteLink(owner.page, 'Can edit'), 'Kabir Mehta');
  await expect(status(editor.page)).toHaveText('Synced');

  // Aanya names the board as it is now.
  await openHistory(owner.page);
  await owner.page.getByRole('textbox', { name: 'Name the board as it is now' }).fill('Plan agreed');
  await owner.page.getByRole('button', { name: 'Save' }).click();
  await expect(river(owner.page).getByRole('option', { name: /Plan agreed/ })).toBeVisible();
  await owner.page.getByRole('button', { name: 'Back to the board' }).click();

  // Kabir adds a card that turns out to be a mistake.
  await addCard(editor.page, 'Doing', 'Mistake');
  await expect(owner.page.getByText('Mistake', { exact: true })).toBeVisible();

  // Aanya walks back to "Plan agreed": the board as it was, and what restoring would do.
  await openHistory(owner.page);
  await river(owner.page).getByRole('option', { name: /Plan agreed/ }).click();
  const stage = owner.page.getByRole('region', { name: /^The board / });
  await expect(stage.getByText('Restoring would remove 1 card.')).toBeVisible();
  await expect(stage.getByText('Leaves: “Mistake”.')).toBeVisible();
  await expect(stage.locator('.card-title')).toHaveText(['Book the hall', 'Print posters']);

  // The arrow keys walk the river: up is back to now.
  await river(owner.page).focus();
  await owner.page.keyboard.press('Home');
  await expect(owner.page.getByText(/This is the board now/)).toBeVisible();
  await owner.page.keyboard.press('ArrowDown');
  await expect(stage.getByText('Restoring would remove 1 card.')).toBeVisible();

  // Restore asks first, then changes the board for everyone.
  await stage.getByRole('button', { name: 'Restore this version' }).click();
  await stage.getByRole('button', { name: 'Restore for everyone' }).click();
  await expect(owner.page.locator('.toast')).toContainText('Went back to the board “Plan agreed”, for everyone.');
  for (const page of [owner.page, editor.page]) await expect.poll(() => titlesOnBoard(page)).toEqual(['Book the hall', 'Print posters']);

  // Undo takes the restore back, again for everyone.
  await owner.page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  for (const page of [owner.page, editor.page]) await expect.poll(async () => (await titlesOnBoard(page)).sort()).toEqual(['Book the hall', 'Mistake', 'Print posters']);

  // The river shows the restore, by who made it.
  await openHistory(editor.page);
  await expect(river(editor.page).getByRole('option', { name: /Aanya went back to/ }).first()).toBeVisible();
});

test('a viewer can look back through the history but not restore it', async ({ browser }) => {
  const owner = await device(browser);
  const viewer = await device(browser);
  await signUp(owner.page, person('Aanya Gupta'));
  await newBoard(owner.page, 'Fest volunteers');
  await expect(status(owner.page)).toHaveText('Synced');
  await addCard(owner.page, 'To do', 'Book the hall');
  await openHistory(owner.page);
  await owner.page.getByRole('textbox', { name: 'Name the board as it is now' }).fill('First draft');
  await owner.page.getByRole('button', { name: 'Save' }).click();
  await expect(river(owner.page).getByRole('option', { name: /First draft/ })).toBeVisible();
  await owner.page.getByRole('button', { name: 'Back to the board' }).click();

  await join(viewer.page, await inviteLink(owner.page, 'Can view'), 'Kabir Mehta');
  await openHistory(viewer.page);
  await river(viewer.page).getByRole('option', { name: /First draft/ }).click();
  await expect(viewer.page.getByRole('region', { name: /^The board / }).locator('.card-title')).toHaveText(['Book the hall']);
  await expect(viewer.page.getByRole('button', { name: 'Restore this version' })).toHaveCount(0);
  await expect(viewer.page.getByRole('textbox', { name: 'Name the board as it is now' })).toHaveCount(0);
});
