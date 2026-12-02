import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addPlayer, newEmail, signIn } from './account';

test("a parent reads the privacy page, downloads the family's data, and deletes it all", async ({ page }) => {
  const email = newEmail();
  await signIn(page, email);
  await addPlayer(page, 'Ava', ['Dog', 'Cat', 'Fox']);
  // Open the grown-ups area again (addPlayer closes it).
  const hold = page.getByRole('button', { name: 'Grown-ups (hold)' });
  await hold.hover();
  await page.mouse.down();
  await page.waitForTimeout(1700);
  await page.mouse.up();
  await expect(page.getByRole('region', { name: "Your family's data" })).toBeVisible();

  // Download: a JSON file with the family in it.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '⬇️ Download everything' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('brainlings-family-data.json');
  const data = JSON.parse(await readFile(await download.path(), 'utf8')) as {
    parent_email: string;
    kids: { name: string }[];
  };
  expect(data.parent_email).toBe(email);
  expect(data.kids.map((k) => k.name)).toEqual(['Ava']);

  // Delete: needs the email typed; then the device is signed out and the family is gone.
  await page.getByRole('button', { name: 'Delete our family…' }).click();
  await page.getByLabel("Type the family's email to confirm").fill(email);
  await page.getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.getByRole('region', { name: 'Grown-ups: sign in' })).toBeVisible();
  expect((await page.request.get('/api/family')).status()).toBe(401);

  // The privacy page is linked from sign-in and served as is.
  const href = await page.getByRole('link', { name: 'Privacy' }).getAttribute('href');
  await page.goto(href ?? '');
  await expect(page.getByRole('heading', { name: '🧠 Brainlings privacy' })).toBeVisible();
  await expect(page.getByText('Nothing about a kid is public.')).toBeVisible();
});
