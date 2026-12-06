import { expect, test, type Page } from '@playwright/test';
import { addPlayer, gameReady, newEmail, play, signIn } from './account';

/** Waits until everything the game changed is saved to the account. */
const saved = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __brainlings: { saved: () => Promise<void> } }).__brainlings.saved(),
  );

test('two kids race from their own tablets: challenge, accept, the same countdown and winner', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const email = newEmail();
  const avaTablet = await (await browser.newContext()).newPage();
  const leoTablet = await (await browser.newContext()).newPage();
  // Ava's tablet: the family, two kids, and a course of Ava's.
  await signIn(avaTablet, email);
  await addPlayer(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  await addPlayer(avaTablet, 'Leo', ['Fox', 'Cat', 'Dog']);
  await play(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  await avaTablet.getByRole('button', { name: 'Courses' }).click();
  await avaTablet.getByLabel('Course name').fill('Ava maze');
  await avaTablet.getByRole('button', { name: '💾 Save' }).click();
  await expect(avaTablet.getByRole('button', { name: 'Rename Ava maze' })).toBeVisible();
  await avaTablet.getByRole('button', { name: 'Close' }).click();
  await saved(avaTablet);
  // Leo's tablet, in the same family.
  await signIn(leoTablet, email);
  await play(leoTablet, 'Leo', ['Fox', 'Cat', 'Dog']);
  await gameReady(leoTablet);
  await saved(leoTablet);

  // Ava challenges Leo on her course.
  await avaTablet.getByRole('button', { name: 'Race' }).click();
  await avaTablet.getByRole('button', { name: 'Ava maze' }).click();
  await expect(avaTablet.getByRole('dialog', { name: 'Waiting' })).toContainText('Waiting for Leo…');
  // Leo's tablet pops up the challenge; he says yes.
  const challenge = leoTablet.getByRole('dialog', { name: 'Race challenge' });
  await expect(challenge).toContainText('Ava wants to race you on Ava maze!', { timeout: 10_000 });
  await challenge.getByRole('button', { name: '🏁 Race!' }).click();
  // Both count down, then show the same official result.
  for (const tablet of [avaTablet, leoTablet]) {
    await expect(tablet.getByRole('dialog', { name: 'Race countdown' })).toBeVisible({ timeout: 10_000 });
  }
  const results = await Promise.all(
    [avaTablet, leoTablet].map(async (tablet) => {
      const result = tablet.getByRole('dialog', { name: 'Race result' });
      await expect(result).toBeVisible({ timeout: 15_000 });
      return result.getByRole('heading').textContent();
    }),
  );
  expect(results[0]).toMatch(/wins!|tie|Neither/);
  expect(results[1]).toBe(results[0]);
  await avaTablet.getByRole('button', { name: '👍 OK' }).click();
  await expect(avaTablet.getByRole('dialog', { name: 'Race result' })).toHaveCount(0);
});
