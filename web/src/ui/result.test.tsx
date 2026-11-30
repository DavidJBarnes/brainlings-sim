import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, until, withGame } from '../test/harness';
import type { TryResult } from '../state/store';
import { ResultModal } from './ResultModal';

type Handle = Awaited<ReturnType<typeof makeHandle>>;

const show = async (result: TryResult, mode: 'try' | 'build' = 'try'): Promise<Handle> => {
  const h = await makeHandle();
  act(() => {
    h.game.setMode('try');
    h.game.tick();
    h.game.tick();
  });
  render(withGame(h, <ResultModal />));
  act(() => {
    h.store.setState({ mode, result, tryActive: false });
  });
  return h;
};

describe('ResultModal', () => {
  it('celebrates a solo trick and offers Good job! as the call to action', async () => {
    const h = await show({ delivered: true, helped: false, autonomy: 1, stars: 3, total: 7 });
    expect(screen.getByRole('dialog', { name: 'Trick completed!' })).toBeTruthy();
    expect(screen.getByLabelText('3 of 3 stars')).toBeTruthy();
    expect(screen.getByText('+3 ⭐ · Blip has 7 ⭐')).toBeTruthy();
    expect(screen.getByText('Blip did it all by itself!')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '⭐ Good job! Learn from this' }));
    expect(h.store.getState().celebrate).toBe(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    await until(() => !h.store.getState().training);
  });

  it('can skip the praise and try again', async () => {
    const h = await show({ delivered: true, helped: false, autonomy: 1, stars: 3, total: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Try again without praising' }));
    expect(h.store.getState().tryActive).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('uses the same modal after the kid helped', async () => {
    const h = await show({ delivered: true, helped: true, autonomy: 0.4, stars: 1, total: 1 });
    expect(screen.getByLabelText('1 of 3 stars')).toBeTruthy();
    expect(screen.getByText("Blip did it with your help. It's learning from what you did.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Good job/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '▶️ Try again' }));
    expect(h.store.getState().tryActive).toBe(true);
  });

  it('thanks the kid when they helped but the trick was not finished', async () => {
    const h = await show({ delivered: false, helped: true, autonomy: 0.2, stars: 0, total: 0 });
    expect(screen.getByRole('dialog', { name: 'Thanks for helping!' })).toBeTruthy();
    expect(screen.queryByLabelText(/of 3 stars/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.store.getState().result).toBeNull();
  });

  it('only shows in Try and falls back to a generic name', async () => {
    const h = await show({ delivered: true, helped: false, autonomy: 1, stars: 3, total: 3 }, 'build');
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      h.store.setState({ mode: 'try', slots: [null, null, null] });
    });
    expect(screen.getByText('Your Brainling did it all by itself!')).toBeTruthy();
  });
});
