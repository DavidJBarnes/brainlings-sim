import { startPlaying } from './account';
import { expect, test, type Page } from '@playwright/test';

interface Hooks {
  __brainlings?: {
    events: () => { type: string; data: Record<string, unknown> }[];
    pose: () => { x: number; z: number; heading: number };
    hooks: { cellToScreen?: (x: number, z: number) => { x: number; y: number } };
  };
}

const countEvents = (page: Page, type: string) =>
  page.evaluate(
    (t) => (window as unknown as Hooks).__brainlings?.events().filter((e) => e.type === t).length ?? 0,
    type,
  );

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

test('build, teach, train, try', async ({ page }) => {
  await startPlaying(page);

  // Build: a ball ahead of the Brainling and a home pad further on.
  await page.getByRole('button', { name: 'Ball', exact: true }).click();
  await clickCell(page, 12, 10);
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await clickCell(page, 15, 12);
  await expect.poll(() => countEvents(page, 'world_edit')).toBe(2);

  // Teach a short demo by keyboard.
  await page.getByRole('button', { name: 'Teach' }).click();
  await hold(page, 'ArrowUp', 1200);
  await page.keyboard.press('Space');
  await hold(page, 'ArrowLeft', 300);
  await hold(page, 'ArrowUp', 1200);
  await page.keyboard.press('Space');
  // Once the kid stops driving, Teach asks "Did you show it?" (#148).
  const ask = page.getByRole('dialog', { name: 'Did you show it?' });
  await ask.getByRole('button', { name: '✅ Learn it!' }).click({ timeout: 15_000 });
  await expect.poll(() => countEvents(page, 'teach_end')).toBe(1);
  await expect.poll(() => countEvents(page, 'train_complete'), { timeout: 15_000 }).toBe(1);
  const trained = await page.evaluate(() =>
    (window as unknown as Hooks).__brainlings?.events().find((e) => e.type === 'train_complete'),
  );
  console.log('train_complete', JSON.stringify(trained?.data));

  // Try: the Brainling acts on its own.
  await page.getByRole('button', { name: 'Try' }).click();
  await page.waitForTimeout(300);
  const start = await page.evaluate(() => (window as unknown as Hooks).__brainlings?.pose());
  await page.waitForTimeout(3000);
  const later = await page.evaluate(() => (window as unknown as Hooks).__brainlings?.pose());
  expect(start && later).toBeTruthy();
  const movedBy = Math.hypot((later?.x ?? 0) - (start?.x ?? 0), (later?.z ?? 0) - (start?.z ?? 0));
  const turnedBy = Math.abs((later?.heading ?? 0) - (start?.heading ?? 0));
  expect(movedBy + turnedBy).toBeGreaterThan(0.1);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => countEvents(page, 'try_end')).toBe(1);
});
