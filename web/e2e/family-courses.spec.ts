import { expect, test } from '@playwright/test';
import { addPlayer, gameReady, newEmail, signIn } from './account';

test("a course one kid saves is in the whole family's library", async ({ page }) => {
  await signIn(page, newEmail());
  await addPlayer(page, 'Ava', ['Dog', 'Cat', 'Fox']);
  await addPlayer(page, 'Leo', ['Fox', 'Cat', 'Dog']);
  // Ava saves a course.
  await page.getByRole('button', { name: 'Grown-ups' }).click();
  await page.getByRole('button', { name: 'Play as Ava' }).click();
  await gameReady(page);
  await page.getByRole('button', { name: 'Courses' }).click();
  await page.getByLabel('Course name').fill('Ava maze');
  await page.getByRole('button', { name: '💾 Save' }).click();
  await expect(page.getByRole('button', { name: 'Rename Ava maze' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  // Leo sees it, marked as Ava's, can load it but not rename or delete it.
  await page.getByRole('button', { name: 'Grown-ups' }).click();
  await page.getByRole('button', { name: 'Play as Leo' }).click();
  await gameReady(page);
  await page.getByRole('button', { name: 'Courses' }).click();
  await expect(page.getByText('by Ava')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rename Ava maze' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Load Ava maze' }).click();
  await expect(page.getByRole('dialog', { name: 'Courses' })).toHaveCount(0);
});
