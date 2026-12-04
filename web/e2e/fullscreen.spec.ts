import { expect, test } from '@playwright/test';
import { startPlaying } from './account';

test('the full screen button fills the screen; the home-screen app files are served', async ({ page }) => {
  const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as { display: string };
  expect(manifest.display).toBe('fullscreen');
  expect((await page.request.get('/icon-192.png')).status()).toBe(200);
  expect((await page.request.get('/apple-touch-icon.png')).status()).toBe(200);
  await startPlaying(page);
  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await page.getByRole('button', { name: 'Leave full screen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
});
