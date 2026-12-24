import { expect, test } from '@playwright/test';

import { addCard, device, inviteLink, join, newBoard, person, signUp, status } from './helpers';

test('people on a board see who else is here, where their pointer is, and which card they have open', async ({ browser }) => {
  const owner = await device(browser);
  const editor = await device(browser);

  await signUp(owner.page, person('Aanya Gupta'));
  await newBoard(owner.page, 'Fest volunteers');
  await expect(status(owner.page)).toHaveText('Synced');
  await addCard(owner.page, 'To do', 'Book the hall');
  await join(editor.page, await inviteLink(owner.page, 'Can edit'), 'Kabir Mehta');
  await expect(status(editor.page)).toHaveText('Synced');

  // Each sees the other beside Share, under the name the server knows.
  await expect(owner.page.getByRole('button', { name: 'Here now: Kabir Mehta' })).toBeVisible();
  await expect(editor.page.getByRole('button', { name: 'Here now: Aanya Gupta' })).toBeVisible();

  // Kabir's pointer moves over the board; Aanya sees it, labelled with his first name.
  const box = (await editor.page.getByRole('region', { name: 'Doing' }).boundingBox())!;
  await editor.page.mouse.move(box.x + 40, box.y + 60);
  await editor.page.mouse.move(box.x + 60, box.y + 80);
  await expect(owner.page.locator('.cursor').filter({ hasText: 'Kabir' })).toBeVisible();
  // The list says what he is doing, and "Go to" works.
  await owner.page.getByRole('button', { name: 'Here now: Kabir Mehta' }).click();
  const list = owner.page.getByRole('dialog', { name: 'On this board now' });
  await expect(list).toContainText('Kabir Mehta');
  await expect(list).toContainText('Looking around the board');
  await list.getByRole('button', { name: 'Go to Kabir Mehta' }).click();
  await expect(list).toHaveCount(0);
  // It goes when his pointer leaves the board.
  await editor.page.mouse.move(2, 2);
  await expect(owner.page.locator('.cursor')).toHaveCount(0);

  // While Kabir drags a card, Aanya sees where it will land, in his colour.
  const card = (await editor.page.locator('.card', { hasText: 'Book the hall' }).boundingBox())!;
  const doing = (await editor.page.locator('[data-column-body]').nth(1).boundingBox())!;
  await editor.page.mouse.move(card.x + 20, card.y + 20);
  await editor.page.mouse.down();
  await editor.page.mouse.move(card.x + 40, card.y + 30, { steps: 4 });
  await editor.page.mouse.move(doing.x + 40, doing.y + 20, { steps: 8 });
  await expect(owner.page.getByRole('region', { name: 'Doing' }).locator('.slot-landing')).toContainText('Kabir is moving “Book the hall” here');
  await expect(owner.page.locator('.card[data-others="moving"]')).toContainText('Book the hall');
  await editor.page.keyboard.press('Escape');
  await editor.page.mouse.up();
  await expect(owner.page.locator('.slot-landing')).toHaveCount(0);

  // Kabir opens a card: Aanya sees it ringed, and opening it herself says he has it open.
  await editor.page.locator('.card-title', { hasText: 'Book the hall' }).click();
  const ringed = owner.page.locator('.card[data-others="editing"]');
  await expect(ringed).toContainText('Book the hall');
  await expect(ringed).toContainText('Kabir Mehta is editing this card');
  await ringed.locator('.card-title').click();
  await expect(owner.page.getByRole('dialog', { name: 'Card' }).getByRole('status')).toContainText('Kabir has this card open too.');
  await expect(editor.page.getByRole('dialog', { name: 'Card' }).getByRole('status')).toContainText('Aanya has this card open too.');
  await owner.page.getByRole('dialog', { name: 'Card' }).getByRole('button', { name: 'Close' }).click();

  // Closing the card clears the ring; closing the tab clears him from the board.
  await editor.page.getByRole('dialog', { name: 'Card' }).getByRole('button', { name: 'Close' }).click();
  await expect(ringed).toHaveCount(0);
  await editor.context.close();
  await expect(owner.page.getByRole('button', { name: /^Here now/ })).toHaveCount(0);
});
