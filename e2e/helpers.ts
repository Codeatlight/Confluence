import { randomUUID } from 'node:crypto';

import { expect, type Browser, type Page } from '@playwright/test';

/**
 * A device: a browser context with its own storage and cookies, so the only way an edit gets
 * from one device to another is through the sync server.
 */
export async function device(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page };
}

/** A made-up person for one test run; nothing here is a real account. */
export function person(name: string) {
  return { name, email: `${name.split(' ')[0]!.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`, password: 'e2e river stone board' };
}
export type Person = ReturnType<typeof person>;

export async function signUp(page: Page, who: Person, next = '/') {
  await page.goto(`/signin?mode=signup&next=${encodeURIComponent(next)}`);
  await page.getByRole('textbox', { name: 'Your name' }).fill(who.name);
  await page.getByRole('textbox', { name: 'Email' }).fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await expect(page.locator('.account-text strong, .auth-actions')).toBeVisible();
}

export async function signIn(page: Page, who: Person, next = '/') {
  await page.goto(`/signin?next=${encodeURIComponent(next)}`);
  await page.getByRole('textbox', { name: 'Email' }).fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).last().click();
  await page.waitForURL((url) => !url.pathname.startsWith('/signin'));
}

export async function newBoard(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'New board name' }).fill(title);
  await page.getByRole('button', { name: 'New board' }).click();
  await page.waitForURL(/\/b\/[0-9a-f-]{36}$/);
  return page.url();
}

/** The sidebar line that says whether the board is synced and how many edits are waiting. */
export const status = (page: Page) => page.locator('.saved-state');

/** Waits until the service worker controls the page, so it will open with no network. */
export async function waitForOfflineSupport(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

export async function addCard(page: Page, column: string, title: string) {
  const region = page.getByRole('region', { name: column });
  const box = region.getByRole('textbox', { name: `New card in ${column}` });
  if (!(await box.isVisible())) await region.getByRole('button', { name: 'Add a card' }).click();
  await box.fill(title);
  await box.press('Enter');
  await expect(region.getByText(title, { exact: true })).toBeVisible();
}

export async function cardTitles(page: Page) {
  const titles = await page.locator('.cards .card-title').allTextContents();
  return titles.sort();
}

/** The owner makes an invite link from the Share dialog and reads it back. */
export async function inviteLink(page: Page, role: 'Can edit' | 'Can view') {
  await page.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog', { name: /^Share/ });
  await dialog.getByRole('group', { name: /What people who use the link can do/ }).getByRole('button', { name: role }).click();
  await dialog.getByRole('button', { name: 'Create link' }).click();
  const link = await dialog.getByRole('textbox', { name: 'Invite link' }).inputValue();
  await dialog.getByRole('button', { name: 'Close' }).click();
  return link;
}

/** Someone with no account opens the link, signs up from it, and joins. */
export async function join(page: Page, link: string, name: string) {
  await page.goto(link);
  await page.getByRole('link', { name: 'Create an account to join' }).click();
  await signUp(page, person(name), new URL(link).pathname);
  await page.getByRole('button', { name: /^Join as/ }).click();
  await page.waitForURL(/\/b\/[0-9a-f-]{36}$/);
}
