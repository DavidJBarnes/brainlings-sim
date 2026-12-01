import { expect, test, type Page } from '@playwright/test';

interface Hooks {
  __brainlings?: {
    events: () => { type: string }[];
    pose: () => { x: number; z: number; heading: number };
    world: () => { objects: { kind: string; x: number; z: number }[] };
    hooks: { cellToScreen?: (x: number, z: number) => { x: number; y: number } };
  };
}

const clickCell = async (page: Page, cx: number, cz: number) => {
  const p = await page.evaluate(
    ([x, z]) => (window as unknown as Hooks).__brainlings?.hooks.cellToScreen?.(x, z),
    [cx, cz] as const,
  );
  if (!p) throw new Error('no cellToScreen hook');
  await page.mouse.click(p.x, p.y);
};

const pose = async (page: Page) => {
  const p = await page.evaluate(() => (window as unknown as Hooks).__brainlings?.pose());
  if (!p) throw new Error('no pose');
  return p;
};

const placed = async (page: Page, kind: string) => {
  const o = await page.evaluate(
    (k) => (window as unknown as Hooks).__brainlings?.world().objects.find((x) => x.kind === k),
    kind,
  );
  if (!o) throw new Error(`no ${kind}`);
  return o;
};

/** Steers the Brainling with the arrow keys until it is within `near` of (tx, tz). */
const driveTo = async (page: Page, tx: number, tz: number, near: number) => {
  for (let i = 0; i < 400; i++) {
    const p = await pose(page);
    if (Math.hypot(tx - p.x, tz - p.z) < near) return;
    let err = Math.atan2(tz - p.z, tx - p.x) - p.heading;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    const key = Math.abs(err) > 0.25 ? (err > 0 ? 'ArrowLeft' : 'ArrowRight') : 'ArrowUp';
    await page.keyboard.down(key);
    await page.waitForTimeout(key === 'ArrowUp' ? 120 : 60);
    await page.keyboard.up(key);
  }
  throw new Error(`could not reach (${tx}, ${tz})`);
};

test('set a goal by demonstrating it', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as Hooks).__brainlings?.hooks.cellToScreen));
  const tool = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await tool('Ball');
  await tool('Blue ball');
  await clickCell(page, 13, 4);
  await tool('Home');
  await tool('Moon home');
  await clickCell(page, 5, 15);
  await tool('Set goal');
  await expect(page.getByText(/Show the goal/)).toBeVisible();
  // Teach rounds shuffle the course a little: aim at where things are now.
  const ball = await placed(page, 'ball');
  const pad = await placed(page, 'home_pad');
  await driveTo(page, ball.x, ball.z, 0.15); // walking over a ball picks it up
  await driveTo(page, pad.x, pad.z, 0.2); // a home pad catches a carried ball
  await page.getByRole('button', { name: "That's the goal" }).click();
  const review = page.getByRole('dialog', { name: 'Your goal' });
  await expect(review.getByText('Blue ball on the 🌙 Moon home')).toBeVisible();
  await review.getByRole('button', { name: '✅ Save goal' }).click();
  await expect(page.getByLabel('Course goal')).toHaveText('🎯 🔵→🌙 🏆');
});
