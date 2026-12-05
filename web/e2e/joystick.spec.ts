import { expect, test } from '@playwright/test';
import { startPlaying } from './account';

interface Hooks {
  __brainlings?: { pose: () => { x: number; z: number; heading: number } };
}
const pose = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as Hooks).__brainlings?.pose() ?? { x: 0, z: 0, heading: 0 });

test('one thumb joystick drives the Brainling the way it points', async ({ page }) => {
  await startPlaying(page);
  await expect(page.getByRole('button', { name: /Show controls/ })).toHaveCount(0);
  const stick = page.getByRole('application', { name: /Joystick/ });
  const box = await stick.boundingBox();
  if (!box) throw new Error('no joystick');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const start = await pose(page);
  // Push straight up (away from the camera) and hold: it turns to face that way, then walks.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - box.height / 2, { steps: 4 });
  // Hold until it has walked a square (game ticks run in real time, slower on a busy machine).
  await expect.poll(async () => (await pose(page)).z - start.z, { timeout: 15_000 }).toBeGreaterThan(1);
  await page.mouse.up();
  const end = await pose(page);
  expect(Math.sin(end.heading)).toBeGreaterThan(0.95); // facing +z
});
