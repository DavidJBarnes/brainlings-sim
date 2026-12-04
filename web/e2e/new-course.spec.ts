import { expect, test } from '@playwright/test';
import { startPlaying } from './account';

interface Hooks {
  __brainlings?: {
    world: () => { objects: unknown[] };
    hooks: { cellToScreen?: (x: number, z: number) => { x: number; y: number } };
  };
}

const objects = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as Hooks).__brainlings?.world().objects.length ?? -1);

test('start a new course from an empty field, asked first when the course is unsaved', async ({ page }) => {
  await startPlaying(page);
  // Build something, so the course isn't saved anywhere.
  await page.getByRole('button', { name: 'Wall', exact: true }).click();
  const p = await page.evaluate(() => (window as unknown as Hooks).__brainlings?.hooks.cellToScreen?.(4, 4));
  if (!p) throw new Error('no cellToScreen hook');
  await page.mouse.click(p.x, p.y);
  expect(await objects(page)).toBeGreaterThan(0);
  await expect(page.getByLabel('Course goal')).toContainText('default goal');

  await page.getByRole('button', { name: 'New course' }).click();
  const ask = page.getByRole('dialog', { name: 'Start a new course?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Start new without saving' }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => objects(page)).toBe(0);
});
