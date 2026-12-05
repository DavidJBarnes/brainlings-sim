import { expect, test } from '@playwright/test';
import { enterCode, gameReady, newEmail, signIn } from './account';

test("a parent adds a kid, the kid's tablet joins from the QR link, and the parent can play as the kid", async ({
  browser,
}) => {
  const laptop = await (await browser.newContext()).newPage();
  await signIn(laptop, newEmail());
  // The laptop opens on Grown-ups; after the new kid's picture code comes the tablet setup.
  await laptop.getByLabel("New player's name").fill('Ava');
  await laptop.getByRole('button', { name: '➕ Add player' }).click();
  await enterCode(laptop, ['Dog', 'Cat', 'Fox']);
  await expect(laptop.getByRole('region', { name: "Set up Ava's tablet" })).toBeVisible();
  await expect(laptop.getByRole('img', { name: "QR code to set up Ava's tablet" })).toBeVisible();
  const code = (await laptop.getByLabel('Family code').textContent()) ?? '';
  expect(code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);

  // The tablet scans the QR code: it opens /pair with the code, taps Join, and is in Ava's game.
  const tablet = await (await browser.newContext()).newPage();
  await tablet.goto(`/pair?code=${code}`);
  await tablet.getByRole('button', { name: '🚀 Join' }).click();
  await gameReady(tablet);
  await expect(tablet.getByRole('button', { name: 'Switch player (Ava)' })).toBeVisible();
  // It's a kid's tablet: switching player shows the picker without grown-up buttons.
  await tablet.getByRole('button', { name: 'Switch player (Ava)' }).click();
  await expect(tablet.getByRole('button', { name: 'Ava', exact: true })).toBeVisible();
  await expect(tablet.getByRole('button', { name: 'Grown-ups' })).toHaveCount(0);
  expect((await tablet.request.get('/api/family/export')).status()).toBe(403);
  // The same code doesn't work twice.
  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  await other.getByRole('button', { name: "🔢 Kid's tablet? Enter a family code" }).click();
  await other.getByLabel('Family code').fill(code.toLowerCase());
  await other.getByRole('button', { name: '🚀 Join' }).click();
  await expect(other.getByRole('alert')).toContainText("That code didn't work");

  // Play now: the parent plays as Ava on the laptop, no picture code.
  await laptop.getByRole('button', { name: '▶️ Play now as Ava (on this device)' }).click();
  await gameReady(laptop);
  await expect(laptop.getByRole('button', { name: 'Switch player (Ava)' })).toBeVisible();
  // The grown-up gets back in one tap, and reopening the laptop lands on Grown-ups, not in Ava's game.
  await laptop.getByRole('button', { name: 'Grown-ups' }).click();
  await expect(laptop.getByRole('region', { name: 'Grown-ups' })).toBeVisible();
  await laptop.getByRole('button', { name: 'Play as Ava' }).click();
  await gameReady(laptop);
  await laptop.reload();
  await expect(laptop.getByRole('region', { name: 'Grown-ups' })).toBeVisible();
  // The tablet stays in Ava's game across visits.
  await tablet.getByRole('button', { name: 'Ava', exact: true }).click();
  await enterCode(tablet, ['Dog', 'Cat', 'Fox']);
  await gameReady(tablet);
  await tablet.reload();
  await gameReady(tablet);
  await expect(tablet.getByRole('button', { name: 'Switch player (Ava)' })).toBeVisible();
});

test('a kid with Try only sees no modes, and picks a course to try', async ({ page }) => {
  const { signIn, newEmail, enterCode } = await import('./account');
  await signIn(page, newEmail());
  await page.getByLabel("New player's name").fill('Mo');
  await page.getByRole('button', { name: '➕ Add player' }).click();
  await enterCode(page, ['Dog', 'Cat', 'Fox']);
  await page.getByRole('button', { name: '▶️ Play now as Mo (on this device)' }).click();
  // Try only: no mode buttons; the blank arena asks for a course, not a goal.
  await expect(page.getByRole('navigation', { name: 'Modes' })).toHaveCount(0);
  await page
    .getByRole('dialog', { name: 'Pick a course' })
    .getByRole('button', { name: '🗺️ Courses' })
    .click();
  await expect(page.getByRole('button', { name: '💾 Save' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Load Fetch' }).click();
  // The Try runs; with nothing switched on there's no Stop, Camera or Sound button.
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Camera' })).toHaveCount(0);
});
