import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, seedGoal, withGame } from '../test/harness';
import { ActionBar } from './ActionBar';
import { BONUS_FLASH_MS, TryTimer } from './TryTimer';

describe('TryTimer', () => {
  it('shows seconds left, warns near the end and pauses while helping', async () => {
    const h = await makeHandle();
    render(withGame(h, <TryTimer />));
    act(() => {
      h.store.setState({ tryLimit: 600, ticksLeft: 452 });
    });
    const timer = screen.getByRole('timer');
    expect(timer.getAttribute('aria-label')).toBe('46 seconds left');
    expect(timer.className).not.toContain('animate-pulse');
    act(() => {
      h.store.setState({ ticksLeft: 150 });
    });
    expect(screen.getByText('15')).toBeTruthy();
    act(() => {
      h.store.setState({ ticksLeft: 80 });
    });
    expect(screen.getByRole('timer').className).toContain('animate-pulse');
    act(() => {
      h.store.setState({ wheel: true });
    });
    expect(screen.getByRole('timer').getAttribute('aria-label')).toBe('8 seconds left, paused');
    expect(screen.getByText('⏸')).toBeTruthy();
    expect(screen.getByText('The clock waits while you help')).toBeTruthy();
    act(() => {
      h.store.setState({ tryLimit: 0, ticksLeft: 0, wheel: false });
    });
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('flashes "+ time!" when a goal step gives the Try its full time again (#141)', async () => {
    const h = await makeHandle();
    vi.useFakeTimers();
    render(withGame(h, <TryTimer />));
    expect(screen.queryByText('+ time!')).toBeNull();
    act(() => {
      h.store.setState({ tryLimit: 600, ticksLeft: 600, timeBonus: 1 });
    });
    expect(screen.getByRole('status').textContent).toBe('+ time!');
    act(() => {
      vi.advanceTimersByTime(BONUS_FLASH_MS);
    });
    expect(screen.queryByText('+ time!')).toBeNull();
    vi.useRealTimers();
  });

  it('sits next to Stop during a Try', async () => {
    const h = await makeHandle();
    seedGoal(h);
    act(() => {
      h.game.setMode('try');
    });
    render(withGame(h, <ActionBar />));
    expect(screen.getByRole('timer').getAttribute('aria-label')).toBe('60 seconds left');
  });
});
