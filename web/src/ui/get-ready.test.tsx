import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { GET_READY_STEP_MS, GetReady } from './Overlays';

describe('Get ready countdown (#171)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts 3, 2, 1, Go! over the screen, then starts the next Try, saying "Almost…" while still learning', async () => {
    const h = await makeHandle();
    const go = vi.spyOn(h.game, 'readyToGo');
    render(withGame(h, <GetReady />));
    expect(screen.queryByRole('dialog', { name: 'Get ready' })).toBeNull();
    vi.useFakeTimers();
    act(() => {
      h.store.setState({ getReady: true });
    });
    const shown = () => screen.getByRole('dialog', { name: 'Get ready' }).textContent;
    expect(shown()).toContain('Blip is learning…');
    expect(shown()).toContain('3');
    for (const next of ['2', '1', 'Go!']) {
      act(() => {
        vi.advanceTimersByTime(GET_READY_STEP_MS);
      });
      expect(shown()).toContain(next);
    }
    act(() => {
      vi.advanceTimersByTime(GET_READY_STEP_MS);
    });
    expect(go).toHaveBeenCalledOnce();
    act(() => {
      h.store.setState({ getReady: false, retryAfterTraining: true });
    });
    expect(shown()).toContain('Almost…');
    act(() => {
      h.store.setState({ retryAfterTraining: false, slots: [null, null, null] });
    });
    expect(screen.queryByRole('dialog', { name: 'Get ready' })).toBeNull();
    // Closed early: its timers stop.
    act(() => {
      h.store.setState({ getReady: true });
    });
    expect(shown()).toContain('Your Brainling is learning…');
    act(() => {
      h.store.setState({ getReady: false });
    });
    act(() => {
      vi.advanceTimersByTime(GET_READY_STEP_MS * 5);
    });
    expect(go).toHaveBeenCalledOnce();
  });
});
