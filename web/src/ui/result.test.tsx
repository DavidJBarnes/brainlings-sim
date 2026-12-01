import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, seedGoal, until, withGame } from '../test/harness';
import type { TryResult } from '../state/store';
import { ResultModal } from './ResultModal';

type Handle = Awaited<ReturnType<typeof makeHandle>>;

const show = async (result: TryResult, mode: 'try' | 'build' = 'try'): Promise<Handle> => {
  const h = await makeHandle();
  seedGoal(h);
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
  it('solo trick: Good job! Try again praises, shows Learning…, then retries', async () => {
    const h = await show({
      delivered: true,
      helped: false,
      autonomy: 1,
      stars: 3,
      total: 7,
      timeUp: false,
      trapped: false,
      steps: 1,
      totalSteps: 1,
    });
    expect(screen.getByRole('dialog', { name: 'Goal reached!' })).toBeTruthy();
    expect(screen.getByLabelText('3 of 3 stars')).toBeTruthy();
    expect(screen.getByText('+3 ⭐ · Blip has 7 ⭐')).toBeTruthy();
    expect(screen.getByText('Blip did it all by itself!')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '⭐ Good job! Try again' }));
    expect(h.store.getState().celebrate).toBe(1);
    expect(screen.getByRole('button', { name: '🧠 Learning…' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Try again without praising' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: '🎓 Teach more' })).toHaveProperty('disabled', true);
    await act(async () => {
      await until(() => h.store.getState().tryActive);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('solo trick: can retry without praising', async () => {
    const h = await show({
      delivered: true,
      helped: false,
      autonomy: 1,
      stars: 3,
      total: 3,
      timeUp: false,
      trapped: false,
      steps: 1,
      totalSteps: 1,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again without praising' }));
    expect(h.store.getState()).toMatchObject({ tryActive: true, celebrate: 0 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('helped trick: Try again is the only big action', async () => {
    const h = await show({
      delivered: true,
      helped: true,
      autonomy: 0.4,
      stars: 1,
      total: 1,
      timeUp: false,
      trapped: false,
      steps: 1,
      totalSteps: 1,
    });
    expect(screen.getByLabelText('1 of 3 stars')).toBeTruthy();
    expect(screen.getByText("Blip did it with your help. It's learning from what you did.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Good job/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again without praising' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '▶️ Try again' }));
    expect(h.store.getState().tryActive).toBe(true);
  });

  it('helped without delivery: Thanks for helping! and Teach more', async () => {
    const h = await show({
      delivered: false,
      helped: true,
      autonomy: 0.2,
      stars: 0,
      total: 0,
      timeUp: false,
      trapped: false,
      steps: 0,
      totalSteps: 1,
    });
    expect(screen.getByRole('dialog', { name: 'Thanks for helping!' })).toBeTruthy();
    expect(screen.queryByLabelText(/of 3 stars/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '🎓 Teach more' }));
    expect(h.store.getState().mode).toBe('teach');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('plain stop: Not quite yet', async () => {
    await show({
      delivered: false,
      helped: false,
      autonomy: 1,
      stars: 0,
      total: 0,
      timeUp: false,
      trapped: false,
      steps: 0,
      totalSteps: 1,
    });
    expect(screen.getByRole('dialog', { name: 'Not quite yet' })).toBeTruthy();
    expect(screen.getByText('Try again, or teach Blip some more.')).toBeTruthy();
  });

  it("time's up: explains why the Try ended", async () => {
    const h = await show({
      delivered: false,
      helped: false,
      autonomy: 1,
      stars: 0,
      total: 0,
      timeUp: true,
      trapped: false,
      steps: 0,
      totalSteps: 1,
    });
    expect(screen.getByRole('dialog', { name: "Time's up!" })).toBeTruthy();
    expect(screen.getByText('Try again, or teach Blip some more.')).toBeTruthy();
    act(() => {
      h.store.setState({
        result: {
          delivered: false,
          helped: true,
          autonomy: 0.5,
          stars: 0,
          total: 0,
          timeUp: true,
          trapped: false,
          steps: 0,
          totalSteps: 1,
        },
      });
    });
    expect(screen.getByText('Blip is learning from what you showed it.')).toBeTruthy();
  });

  it('only shows in Try and falls back to a generic name', async () => {
    const h = await show(
      {
        delivered: true,
        helped: false,
        autonomy: 1,
        stars: 3,
        total: 3,
        timeUp: false,
        trapped: false,
        steps: 1,
        totalSteps: 1,
      },
      'build',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      h.store.setState({ mode: 'try', slots: [null, null, null] });
    });
    expect(screen.getByText('Your Brainling did it all by itself!')).toBeTruthy();
  });

  it('shows how many goal steps were done when the goal has several', async () => {
    await show({
      delivered: false,
      helped: false,
      autonomy: 1,
      stars: 0,
      total: 0,
      timeUp: true,
      trapped: false,
      steps: 1,
      totalSteps: 2,
    });
    expect(screen.getByText('Steps done: 1 of 2')).toBeTruthy();
  });
});
