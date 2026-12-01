import { expect, test } from '@playwright/test';

interface Hooks {
  __brainlings?: { events: () => { type: string }[]; hooks: { cellToScreen?: unknown } };
}

const count = (page: import('@playwright/test').Page, type: string) =>
  page.evaluate(
    (t) => (window as unknown as Hooks).__brainlings?.events().filter((e) => e.type === t).length ?? 0,
    type,
  );

test('train on a course, watch attempts, help it, and stop', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as Hooks).__brainlings?.hooks.cellToScreen));
  await page.getByRole('button', { name: 'Courses', exact: true }).click();
  await page.getByRole('button', { name: 'Load Fetch' }).click();
  await page.getByRole('button', { name: 'Train', exact: true }).click();
  await expect(page.getByText(/is training/)).toBeVisible();
  await expect.poll(() => count(page, 'practice_chunk'), { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(page.getByLabel('Practice runs')).toContainText('training runs');
  // Help it: steer for a moment, then let go; the correction is learned from.
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(500);
  await page.keyboard.up('ArrowLeft');
  await expect.poll(() => count(page, 'train_correction'), { timeout: 10_000 }).toBe(1);
  await expect(page.getByLabel('Learning from your help')).toBeVisible();
  await page.getByRole('button', { name: '⏸ Stop training' }).click();
  await expect(page.getByRole('button', { name: '▶️ Train more' })).toBeVisible();
  expect(await count(page, 'practice_end')).toBe(1);
});
