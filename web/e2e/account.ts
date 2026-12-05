import { expect, type Page } from '@playwright/test';

/** A fresh family email for one test. */
export const newEmail = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/** Signs this browser in to `email`'s family through the emailed link (read from the test mailer). */
export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: '✉️ Email me a link' }).click();
  await expect(page.getByRole('region', { name: 'Check your email' })).toBeVisible();
  const link = await (await page.request.get(`/api/dev/mail?to=${encodeURIComponent(email)}`)).text();
  await page.goto(new URL(link).pathname + new URL(link).search);
  await page.getByRole('button', { name: '✅ Sign in' }).click();
  // A grown-up's device opens on Grown-ups.
  await expect(page.getByRole('region', { name: 'Grown-ups' })).toBeVisible();
}

/** Taps the three pictures of a code. */
export async function enterCode(page: Page, code: string[]): Promise<void> {
  for (const p of code) await page.getByRole('button', { name: p, exact: true }).click();
}

/** Opens the grown-ups area and adds a player with a picture code. */
export async function addPlayer(page: Page, name: string, code: string[]): Promise<void> {
  const area = page.getByRole('region', { name: 'Grown-ups' });
  if (!(await area.isVisible()))
    await page.getByRole('button', { name: /^(Grown-ups|➕ Add a player)$/ }).click();
  await expect(area).toBeVisible();
  await page.getByLabel("New player's name").fill(name);
  await page.getByRole('button', { name: '➕ Add player' }).click();
  await enterCode(page, code);
  // Adding a kid goes on to setting up their tablet; this helper skips that.
  await expect(page.getByRole('region', { name: `Set up ${name}'s tablet` })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByLabel(`Name for ${name}`)).toBeVisible();
  // New kids start with Try only and no Stop, Camera or Sound buttons; these tests use them all, as a
  // parent can turn on (behind ⚙️).
  await page.getByRole('button', { name: `What can ${name} use?` }).click();
  for (const what of [
    'can build courses',
    'can use Teach',
    'sees the Stop button',
    'sees the Camera button',
    'sees the Sound button',
  ]) {
    const toggle = page.getByRole('button', { name: `${name} ${what}` });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  }
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('region', { name: "Who's playing?" })).toBeVisible();
}

/** Waits until the game is on screen. */
export async function gameReady(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    Boolean(
      (window as unknown as { __brainlings?: { hooks: { cellToScreen?: unknown } } }).__brainlings?.hooks
        .cellToScreen,
    ),
  );
}

/** Picks a player on the "Who's playing?" screen and waits for the game. */
export async function play(page: Page, name: string, code: string[]): Promise<void> {
  // A grown-up's device opens on Grown-ups: Done goes to "Who's playing?".
  const area = page.getByRole('region', { name: 'Grown-ups' });
  if (await area.isVisible()) await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name, exact: true }).click();
  await enterCode(page, code);
  await page.waitForFunction(() =>
    Boolean(
      (window as unknown as { __brainlings?: { hooks: { cellToScreen?: unknown } } }).__brainlings?.hooks
        .cellToScreen,
    ),
  );
}

/** A new family with one player, signed in and playing: where every game test starts. */
export async function startPlaying(page: Page): Promise<void> {
  await signIn(page, newEmail());
  await addPlayer(page, 'Tester', ['Dog', 'Cat', 'Fox']);
  await play(page, 'Tester', ['Dog', 'Cat', 'Fox']);
}
