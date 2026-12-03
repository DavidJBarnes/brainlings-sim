import { expect, test } from '@playwright/test';
import { addPlayer, newEmail, play, signIn } from './account';

test('a family on two devices: each kid picks their own profile', async ({ browser }) => {
  const email = newEmail();
  const tablet1 = await (await browser.newContext()).newPage();
  const tablet2 = await (await browser.newContext()).newPage();
  // The parent signs the first tablet in and adds both kids.
  await signIn(tablet1, email);
  await addPlayer(tablet1, 'Ava', ['Dog', 'Dog', 'Lion']);
  await addPlayer(tablet1, 'Leo', ['Frog', 'Cat', 'Unicorn']);
  // The second tablet signs in to the same family and sees both.
  await signIn(tablet2, email);
  await tablet2.getByRole('button', { name: 'Done' }).click();
  await expect(tablet2.getByRole('button', { name: 'Ava', exact: true })).toBeVisible();
  await expect(tablet2.getByRole('button', { name: 'Leo', exact: true })).toBeVisible();
  // A wrong code is refused; the right one lets Leo play.
  await tablet2.getByRole('button', { name: 'Leo', exact: true }).click();
  for (const p of ['Dog', 'Dog', 'Dog']) await tablet2.getByRole('button', { name: p, exact: true }).click();
  await expect(tablet2.getByRole('alert')).toContainText('picture code');
  await tablet2.getByRole('button', { name: 'Not me' }).click();
  await play(tablet2, 'Leo', ['Frog', 'Cat', 'Unicorn']);
  await play(tablet1, 'Ava', ['Dog', 'Dog', 'Lion']);
  await expect(tablet1.getByRole('button', { name: 'Switch player (Ava)' })).toBeVisible();
  await expect(tablet2.getByRole('button', { name: 'Switch player (Leo)' })).toBeVisible();
  // Switching player goes back to the picker. (These devices were signed in by email, so they're
  // grown-ups' devices: reopening one lands on Grown-ups rather than a kid's game.)
  await tablet2.getByRole('button', { name: 'Switch player (Leo)' }).click();
  await expect(tablet2.getByRole('region', { name: "Who's playing?" })).toBeVisible();
  await tablet2.reload();
  await expect(tablet2.getByRole('region', { name: 'Grown-ups' })).toBeVisible();
});
