import { expect, test, type Page } from '@playwright/test';
import { addPlayer, gameReady, newEmail, play, signIn } from './account';

/** Waits until everything the game changed is saved to the account. */
const saved = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __brainlings: { saved: () => Promise<void> } }).__brainlings.saved(),
  );

test('two kids race from their own tablets: challenge, accept, countdown, split-screen race, the same winner, trophies, rematch', async ({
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
  // A short race: the shortest Try time (15 s).
  for (let i = 0; i < 3; i++) await avaTablet.getByRole('button', { name: 'Less time' }).click();
  await expect(avaTablet.getByLabel('Try time')).toContainText('15');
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
  await avaTablet.getByRole('button', { name: 'Leo', exact: true }).click();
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
  // The race, split screen, each kid's own Brainling on the left.
  for (const [tablet, me, them] of [
    [avaTablet, 'Ava', 'Leo'],
    [leoTablet, 'Leo', 'Ava'],
  ] as const) {
    const race = tablet.getByRole('region', { name: 'Race', exact: true });
    await expect(race).toBeVisible({ timeout: 10_000 });
    const sides = race.getByRole('region');
    await expect(sides.nth(0)).toHaveAccessibleName(`${me}'s race`);
    await expect(sides.nth(1)).toHaveAccessibleName(`${them}'s race`);
  }
  const results = await Promise.all(
    [avaTablet, leoTablet].map(async (tablet) => {
      const result = tablet.getByRole('dialog', { name: 'Race result' });
      await expect(result).toBeVisible({ timeout: 30_000 });
      return result.getByRole('heading').textContent();
    }),
  );
  expect(results[0]).toMatch(/wins!|tie|Neither/);
  expect(results[1]).toBe(results[0]);
  // The winner's icon shows a trophy (#184); nobody gets a 🏆 0.
  const winner =
    /Ava's/.test(results[0] ?? '') && /wins!/.test(results[0] ?? '')
      ? avaTablet
      : /wins!/.test(results[0] ?? '')
        ? leoTablet
        : null;
  if (winner) await expect(winner.getByRole('img', { name: '1 race win' })).toBeVisible({ timeout: 10_000 });
  for (const tablet of [avaTablet, leoTablet].filter((t) => t !== winner)) {
    await expect(tablet.getByRole('img', { name: /race win/ })).toHaveCount(0);
  }
  // Rematch: Leo asks first and waits; Ava's Rematch then just starts it on both tablets.
  await leoTablet.getByRole('button', { name: '🔁 Rematch' }).click();
  await expect(leoTablet.getByRole('dialog', { name: 'Waiting' })).toContainText('Waiting for Ava…');
  await avaTablet.getByRole('button', { name: '🔁 Rematch' }).click();
  for (const tablet of [avaTablet, leoTablet]) {
    await expect(tablet.getByRole('dialog', { name: 'Race countdown' })).toBeVisible({ timeout: 10_000 });
  }
});

test('a kid runs a time trial on a family course: countdown, full-screen run, the result (#236)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, newEmail());
  await addPlayer(page, 'Ava', ['Dog', 'Cat', 'Fox']);
  await play(page, 'Ava', ['Dog', 'Cat', 'Fox']);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Less time' }).click();
  await page.getByRole('button', { name: 'Courses' }).click();
  await page.getByLabel('Course name').fill('Ava dash');
  await page.getByRole('button', { name: '💾 Save' }).click();
  await expect(page.getByRole('button', { name: 'Rename Ava dash' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await saved(page);
  // No brother or sister: Race goes straight to a time trial.
  await page.getByRole('button', { name: 'Race' }).click();
  await expect(page.getByRole('dialog', { name: 'Pick a race course' })).toContainText('Time trial on…');
  await page.getByRole('button', { name: 'Ava dash' }).click();
  await expect(page.getByRole('dialog', { name: 'Time trial countdown' })).toBeVisible({ timeout: 10_000 });
  const run = page.getByRole('region', { name: 'Race', exact: true });
  await expect(run).toBeVisible({ timeout: 10_000 });
  await expect(run.getByRole('region')).toHaveCount(1);
  await expect(run.getByRole('region')).toHaveAccessibleName("Ava's race");
  const result = page.getByRole('dialog', { name: 'Time trial result' });
  await expect(result).toBeVisible({ timeout: 30_000 });
  await expect(result.getByRole('heading')).toHaveText(/New family best|didn't make it|⏱️/);
  await result.getByRole('button', { name: '👍 OK' }).click();
  await expect(result).toBeHidden();
});

test('a kid hears when a sibling beats their time, and tries again from the note (#243)', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const fs = await import('node:fs');
  const world = fs.readFileSync(new URL('./fixtures/open-field.json', import.meta.url), 'utf8');
  const refs = JSON.parse(
    fs.readFileSync(new URL('../../server/reference/brains.json', import.meta.url), 'utf8'),
  ) as { brain: string }[];
  const email = newEmail();
  const avaTablet = await (await browser.newContext()).newPage();
  const leoTablet = await (await browser.newContext()).newPage();
  await signIn(avaTablet, email);
  await addPlayer(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  await addPlayer(avaTablet, 'Leo', ['Fox', 'Cat', 'Dog']);
  await play(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  await signIn(leoTablet, email);
  await play(leoTablet, 'Leo', ['Fox', 'Cat', 'Dog']);
  await gameReady(leoTablet);
  /** Gives the kid playing on `page` a Brainling with reference brain `i` (stronger is faster). */
  const brainling = async (page: Page, name: string, i: number) => {
    const made = (await (
      await page.request.post('/api/brainlings', { data: { name, colour: '#ff4f6d', brain: refs[i]?.brain } })
    ).json()) as { id: string };
    expect(
      (
        await page.request.put('/api/current/settings', {
          data: { muted: true, glow: true, pads: false, active_brainling: made.id },
        })
      ).status(),
    ).toBe(204);
  };
  // Ava's course; her middling Blip sets the first time, then Leo's faster Zip beats it.
  const course = (await (
    await avaTablet.request.post('/api/courses', { data: { name: 'Speedy', try_ticks: 300, world } })
  ).json()) as { id: string };
  await brainling(avaTablet, 'Blip', 6);
  await brainling(leoTablet, 'Zip', 7);
  const run = async (page: Page) =>
    (await (await page.request.post('/api/trials', { data: { course: course.id } })).json()) as {
      family_best: boolean;
    };
  expect((await run(avaTablet)).family_best).toBe(true);
  expect((await run(leoTablet)).family_best).toBe(true);

  // Ava's tablet hears about it when she next plays.
  await avaTablet.reload();
  await play(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  const note = avaTablet.getByRole('dialog', { name: 'Beaten time' });
  await expect(note).toContainText("📣 Leo's Zip beat your time on Speedy!", { timeout: 15_000 });
  await note.getByRole('button', { name: '⏱️ Try again' }).click();
  await expect(avaTablet.getByRole('dialog', { name: 'Time trial countdown' })).toBeVisible({
    timeout: 10_000,
  });
  const result = avaTablet.getByRole('dialog', { name: 'Time trial result' });
  await expect(result).toBeVisible({ timeout: 45_000 });
  await expect(result.getByRole('list', { name: 'Family best times' })).toContainText('Zip');
  await result.getByRole('button', { name: '👍 OK' }).click();
  // Answered: it doesn't come back.
  await avaTablet.reload();
  await play(avaTablet, 'Ava', ['Dog', 'Cat', 'Fox']);
  await expect(avaTablet.getByRole('button', { name: 'Race' })).toBeVisible();
  await expect(avaTablet.getByRole('dialog', { name: 'Beaten time' })).toHaveCount(0);
});
