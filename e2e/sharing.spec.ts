import { expect, test } from '@playwright/test';

import { addCard, cardTitles, device, inviteLink, join, newBoard, person, signUp, status } from './helpers';

test('an owner shares a board: an editor edits with them, a viewer only watches, and removing someone cuts them off', async ({ browser }) => {
  const owner = await device(browser);
  const editor = await device(browser);
  const viewer = await device(browser);
  const stranger = await device(browser);

  await signUp(owner.page, person('Aanya Gupta'));
  const boardUrl = await newBoard(owner.page, 'Fest volunteers');
  await expect(status(owner.page)).toHaveText('Synced');

  // Without an invite, the board stays closed even to a signed-in person holding its address.
  await signUp(stranger.page, person('Mallory'));
  await stranger.page.goto(boardUrl);
  await expect(stranger.page.getByRole('heading', { name: 'This board hasn’t been shared with you' })).toBeVisible();

  // An editor joins from a "Can edit" link and works alongside the owner.
  await join(editor.page, await inviteLink(owner.page, 'Can edit'), 'Kabir Mehta');
  await expect(status(editor.page)).toHaveText('Synced');
  await addCard(editor.page, 'Doing', 'Print the ID badges');
  await expect(owner.page.getByRole('region', { name: 'Doing' }).getByText('Print the ID badges')).toBeVisible();

  // A viewer joins from a "Can view" link: sees everything live, can change nothing.
  await join(viewer.page, await inviteLink(owner.page, 'Can view'), 'Riya Sharma');
  await expect(viewer.page.getByText('View only')).toBeVisible();
  await expect(viewer.page.getByRole('button', { name: 'Add a card' })).toHaveCount(0);
  await expect(viewer.page.getByRole('button', { name: 'New card' })).toHaveCount(0);
  await addCard(owner.page, 'To do', 'Volunteer briefing at 5pm');
  await expect.poll(() => cardTitles(viewer.page)).toEqual(['Print the ID badges', 'Volunteer briefing at 5pm']);
  // Opening a card shows it, with every field locked.
  await viewer.page.getByText('Volunteer briefing at 5pm').click();
  const card = viewer.page.getByRole('dialog', { name: 'Card (view only)' });
  await expect(card.getByRole('textbox', { name: 'Title' })).toBeDisabled();
  await card.getByRole('button', { name: 'Close' }).click();

  // The owner sees everyone in the Share dialog.
  await owner.page.getByRole('button', { name: 'Share' }).click();
  const dialog = owner.page.getByRole('dialog', { name: /^Share/ });
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Kabir Mehta' })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'What Riya Sharma can do' })).toHaveValue('viewer');

  // Removing the editor closes their connection at once; their screen says so.
  await dialog.getByRole('button', { name: 'Remove Kabir Mehta' }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Kabir Mehta' })).toHaveCount(0);
  await expect(status(editor.page)).toHaveText('Not shared with you, not syncing');
  await expect(editor.page.getByRole('button', { name: 'Remove from this device' })).toBeVisible();
  await expect(editor.page.getByRole('button', { name: 'Add a card' })).toHaveCount(0);

  // Upgrading the viewer applies without a reload.
  await dialog.getByRole('combobox', { name: 'What Riya Sharma can do' }).selectOption('editor');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(viewer.page.getByText('View only')).toHaveCount(0);
  await addCard(viewer.page, 'Done', 'Book the hall');
  await expect(owner.page.getByRole('region', { name: 'Done' }).getByText('Book the hall')).toBeVisible();
});

test('boards work without an account, and move into it on signing in', async ({ browser }) => {
  const laptop = await device(browser);
  const url = await newBoard(laptop.page, 'Hostel move-in');
  await expect(status(laptop.page)).toHaveText(/on this device only\. Sign in to sync$/);
  await addCard(laptop.page, 'To do', 'Collect room keys');

  await laptop.page.getByRole('link', { name: 'Sign in to sync and share' }).click();
  await laptop.page.getByRole('button', { name: 'Create account' }).first().click();
  const dev = person('Dev Malhotra');
  await laptop.page.getByRole('textbox', { name: 'Your name' }).fill(dev.name);
  await laptop.page.getByRole('textbox', { name: 'Email' }).fill(dev.email);
  await laptop.page.getByLabel('Password').fill(dev.password);
  await laptop.page.getByRole('button', { name: 'Create account' }).last().click();
  // Back on the board, which now syncs to the new account.
  await laptop.page.waitForURL(url);
  await expect(status(laptop.page)).toHaveText('Synced');

  // Another device signed in to the same account finds it in the list and opens it.
  const phone = await device(browser);
  await phone.page.goto(`/signin`);
  await phone.page.getByRole('textbox', { name: 'Email' }).fill(dev.email);
  await phone.page.getByLabel('Password').fill(dev.password);
  await phone.page.getByRole('button', { name: 'Sign in' }).last().click();
  await phone.page.getByRole('link', { name: 'Hostel move-in' }).click();
  await expect(phone.page.getByText('Collect room keys')).toBeVisible();
});
