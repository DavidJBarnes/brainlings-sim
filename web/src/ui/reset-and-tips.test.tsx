import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, until, withGame } from '../test/harness';
import { MemoryKV } from '../storage/kv';
import { EventLog } from '../log/events';
import { ParentPanel } from './ParentPanel';
import { TOUCH_TIP_MS, Tip } from './Tip';

/** jsdom has no PointerEvent, so set pointerType on a generic event. */
const press = (el: HTMLElement, pointerType: string) => {
  const e = new Event('pointerdown', { bubbles: true });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  act(() => {
    el.dispatchEvent(e);
  });
};

describe('Tip', () => {
  it('shows briefly on touch, not on mouse, and cleans up its timer', () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <Tip text="Does a thing" side="top" align="start">
        <button type="button">x</button>
      </Tip>,
    );
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toBe('Does a thing');
    expect(tip.dataset.open).toBe('false');
    press(screen.getByRole('button'), 'mouse');
    expect(tip.dataset.open).toBe('false');
    press(screen.getByRole('button'), 'touch');
    expect(tip.dataset.open).toBe('true');
    act(() => {
      vi.advanceTimersByTime(TOUCH_TIP_MS - 100);
    });
    press(screen.getByRole('button'), 'touch'); // restarts the timer
    act(() => {
      vi.advanceTimersByTime(TOUCH_TIP_MS - 100);
    });
    expect(tip.dataset.open).toBe('true');
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(tip.dataset.open).toBe('false');
    press(screen.getByRole('button'), 'touch');
    unmount();
    render(
      <Tip text="pad" onTouch={false}>
        <button type="button">y</button>
      </Tip>,
    );
    press(screen.getByRole('button', { name: 'y' }), 'touch');
    expect(screen.getByRole('tooltip').dataset.open).toBe('false');
    vi.useRealTimers();
  });

  it('labels every icon button with a popover', async () => {
    const h = await makeHandle();
    const { TopBar } = await import('./TopBar');
    render(withGame(h, <TopBar />));
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toContain(
      'Teach: drive your Brainling to show it a trick',
    );
  });
});

describe('reset', () => {
  it("erases the kid's Brainlings, courses and settings, then reloads", async () => {
    const h = await makeHandle();
    h.store.setState({ glow: false });
    h.game.saveCourse('Maze');
    await h.saved();
    expect(h.env.play.courses.size).toBe(1);
    render(withGame(h, <ParentPanel />));
    act(() => {
      h.store.setState({ parentOpen: true });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reset everything' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, reset' }));
    expect(screen.getByRole('button', { name: 'Yes, reset' })).toHaveProperty('disabled', true);
    await until(() => (h.env.reload as ReturnType<typeof vi.fn>).mock.calls.length === 1);
    const play = h.env.play;
    expect([play.brainlings.size, play.courses.size, play.settings.glow]).toEqual([0, 0, true]);
    expect(play.current?.layout).not.toContain('"kind":"wall"');
    // Nothing is written back afterwards.
    const calls = play.calls.length;
    h.store.setState({ muted: true });
    await h.saved();
    expect(play.calls).toHaveLength(calls);
  });

  it('a log whose storage fails says so', async () => {
    const kv = new MemoryKV();
    const failing = {
      get: kv.get.bind(kv),
      set: kv.set.bind(kv),
      del: () => Promise.reject(new Error('del')),
    };
    const onPersist = vi.fn();
    await new EventLog(failing, { sessionId: 's', mirror: false, onPersist }).destroy();
    expect(onPersist).toHaveBeenCalledWith(false);
  });
});
