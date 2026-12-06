import { expect, test } from '@playwright/test';
import { addPlayer, gameReady, newEmail, play, signIn } from './account';

test('the course list scrolls, and opening it shows courses saved on another tablet (#178)', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const email = newEmail();
  const avaTablet = await (await browser.newContext()).newPage();
  const leoTablet = await (
    await browser.newContext({ viewport: { width: 800, height: 600 }, hasTouch: true })
  ).newPage();
  await signIn(avaTablet, email);
  await addPlayer(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  await addPlayer(avaTablet, 'Leo', ['Fox', 'Cat', 'Dog']);
  await play(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  // Leo is already playing on his tablet.
  await signIn(leoTablet, email);
  await play(leoTablet, 'Leo', ['Fox', 'Cat', 'Dog']);
  await gameReady(leoTablet);

  // Ava saves lots of courses.
  await avaTablet.getByRole('button', { name: 'Courses' }).click();
  for (let i = 1; i <= 8; i++) {
    await avaTablet.getByLabel('Course name').fill(`Maze ${i}`);
    await avaTablet.getByRole('button', { name: '💾 Save' }).click();
    await expect(avaTablet.getByRole('button', { name: `Rename Maze ${i}` })).toBeVisible();
  }
  await avaTablet.evaluate(() =>
    (window as unknown as { __brainlings: { saved: () => Promise<void> } }).__brainlings.saved(),
  );

  // Leo opens Courses: Ava's courses are there, no reload needed.
  await leoTablet.getByRole('button', { name: 'Courses' }).click();
  await expect(leoTablet.getByRole('button', { name: 'Load Maze 8' })).toBeAttached({ timeout: 10_000 });
  // The list is taller than the screen and scrolls; the header stays put.
  const list = leoTablet.getByRole('group', { name: 'Course list' });
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await list.evaluate((el) => getComputedStyle(el).touchAction)).toBe('pan-y');
  await list.hover();
  await leoTablet.mouse.wheel(0, 4000);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(leoTablet.getByRole('button', { name: 'Close' })).toBeInViewport();
  await leoTablet.getByRole('button', { name: 'Load Maze 8' }).click();
  await expect(leoTablet.getByRole('dialog', { name: 'Courses' })).toHaveCount(0);
});
