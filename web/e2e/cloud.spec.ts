import { expect, test, type Page } from '@playwright/test';
import { addPlayer, newEmail, play, signIn } from './account';

interface Hooks {
  __brainlings?: {
    events: () => { type: string }[];
    world: () => { objects: { kind: string; x: number; z: number }[] };
    slots: () => ({ name: string; teaches: number; lessons: number } | null)[];
    saved: () => Promise<void>;
    hooks: { cellToScreen?: (x: number, z: number) => { x: number; y: number } };
  };
}

const bl = (page: Page) =>
  page.evaluate(() => {
    const b = (window as unknown as Hooks).__brainlings;
    return {
      world: b?.world().objects ?? [],
      slots: b?.slots() ?? [],
      events: b?.events().map((e) => e.type) ?? [],
    };
  });

const clickCell = async (page: Page, cx: number, cz: number) => {
  const p = await page.evaluate(
    ([x, z]) => (window as unknown as Hooks).__brainlings?.hooks.cellToScreen?.(x, z),
    [cx, cz] as const,
  );
  if (!p) throw new Error('no cellToScreen hook');
  await page.mouse.click(p.x, p.y);
};

const hold = async (page: Page, key: string, ms: number) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
};

test('a kid trains on one tablet and carries on on another', async ({ browser }) => {
  const email = newEmail();
  const code = ['Fox', 'Cat', 'Fox'];
  const tablet1 = await (await browser.newContext()).newPage();
  await signIn(tablet1, email);
  await addPlayer(tablet1, 'Ava', code);
  await play(tablet1, 'Ava', code);

  // Build, teach one lesson, and save the course to the library.
  await tablet1.getByRole('button', { name: 'Wall', exact: true }).click();
  await clickCell(tablet1, 4, 4);
  await tablet1.getByRole('button', { name: 'Teach' }).click();
  await hold(tablet1, 'ArrowUp', 1000);
  // Once the kid stops driving, Teach asks "Did you show it?" (#148).
  const ask = tablet1.getByRole('dialog', { name: 'Did you show it?' });
  await ask.getByRole('button', { name: '✅ Learn it!' }).click({ timeout: 15_000 });
  await expect
    .poll(async () => (await bl(tablet1)).events.filter((t) => t === 'train_complete').length, {
      timeout: 20_000,
    })
    .toBe(1);
  // The trained Brainling's IQ is measured and shown on the kid's icon (#188).
  const iqBadge = (page: typeof tablet1) =>
    page.getByRole('button', { name: /^Blip's IQ is \d+: see skills$/ });
  await expect(iqBadge(tablet1)).toBeVisible({ timeout: 20_000 });
  const iq = await iqBadge(tablet1).textContent();
  await tablet1.getByRole('button', { name: 'Courses' }).click();
  await tablet1.getByLabel('Course name').fill('Ava maze');
  await tablet1.getByRole('button', { name: '💾 Save' }).click();
  await tablet1.evaluate(() => (window as unknown as Hooks).__brainlings?.saved());
  const before = await bl(tablet1);
  expect(before.slots[0]).toMatchObject({ name: 'Blip', teaches: 1 });
  expect(before.slots[0]?.lessons).toBeGreaterThan(0);
  expect(before.world.some((o) => o.kind === 'wall')).toBe(true);
  // Nothing about the game is kept in the browser.
  expect(await tablet1.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(await tablet1.evaluate(() => localStorage.length)).toBe(0);

  // Another tablet, same family and kid: everything is there.
  const tablet2 = await (await browser.newContext()).newPage();
  await signIn(tablet2, email);
  await play(tablet2, 'Ava', code);
  const after = await bl(tablet2);
  expect(after.slots).toEqual(before.slots);
  expect(after.world.filter((o) => o.kind === 'wall')).toEqual(before.world.filter((o) => o.kind === 'wall'));
  // The server tested the same brain: the same IQ on the other tablet.
  await expect(iqBadge(tablet2)).toHaveText(iq ?? '');
  // Tapping it shows Blip's skills, from the server's IQ tests (#217).
  await iqBadge(tablet2).click();
  const skills = tablet2.getByRole('dialog', { name: "Blip's skills" });
  await expect(skills.getByRole('listitem')).toHaveCount(7);
  if (process.env.SHOTS) await tablet2.screenshot({ path: `${process.env.SHOTS}/skills.png` });
  await skills.getByRole('button', { name: '👍 OK' }).click();
  await tablet2.getByRole('button', { name: 'Courses' }).click();
  await expect(tablet2.getByText('Ava maze')).toBeVisible();
});
