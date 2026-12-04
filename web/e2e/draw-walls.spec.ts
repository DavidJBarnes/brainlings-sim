import { expect, test, type Page } from '@playwright/test';
import { startPlaying } from './account';

interface Hooks {
  __brainlings?: {
    world: () => { objects: { kind: string; x: number; z: number }[] };
    hooks: { cellToScreen?: (x: number, z: number) => { x: number; y: number } };
  };
}

const screenOf = async (page: Page, cx: number, cz: number) => {
  const p = await page.evaluate(
    ([x, z]) => (window as unknown as Hooks).__brainlings?.hooks.cellToScreen?.(x, z),
    [cx, cz] as const,
  );
  if (!p) throw new Error('no cellToScreen hook');
  return p;
};

const walls = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as Hooks).__brainlings?.world().objects ?? [])
      .filter((o) => o.kind === 'wall')
      .map((o) => `${Math.floor(o.x)},${Math.floor(o.z)}`)
      .sort(),
  );

test('drag with the Wall tool to draw a wall, and from a wall to erase', async ({ page }) => {
  await startPlaying(page);
  await page.getByRole('button', { name: 'Wall', exact: true }).click();
  // Press on one cell, move across to another, release: every cell between is a wall. (Row 4 is
  // clear of the Brainling, which walls are never drawn on.)
  const a = await screenOf(page, 4, 4);
  const b = await screenOf(page, 11, 4);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 3 }); // fast: few samples, but no gaps
  await page.mouse.up();
  await expect.poll(() => walls(page)).toEqual(['10,4', '11,4', '4,4', '5,4', '6,4', '7,4', '8,4', '9,4']);
  // Starting on a wall erases.
  const c = await screenOf(page, 6, 4);
  const d = await screenOf(page, 9, 4);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(d.x, d.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => walls(page)).toEqual(['10,4', '11,4', '4,4', '5,4']);
  // A plain click still places one.
  const e = await screenOf(page, 2, 2);
  await page.mouse.click(e.x, e.y);
  await expect.poll(async () => (await walls(page)).length).toBe(5);
});
