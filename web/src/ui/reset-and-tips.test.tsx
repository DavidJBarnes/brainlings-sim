import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryKV, makeHandle, until, withGame } from '../test/harness';
import { EventLog } from '../log/events';
import { clearState, saveState } from '../storage/persist';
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
  it('clears saved state and the log, then reloads', async () => {
    const h = await makeHandle();
    h.store.setState({ glow: false });
    await until(() => h.env.kv.data.has('brainlings-state-v1'));
    await h.log.flush();
    expect(h.env.kv.data.has('brainlings-log-v1')).toBe(true);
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
    expect(h.env.kv.data.has('brainlings-state-v1')).toBe(false);
    expect(h.env.kv.data.has('brainlings-log-v1')).toBe(false);
    // Nothing is written back afterwards.
    h.store.setState({ muted: true });
    h.log.log('mode_change', 0);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.env.kv.data.size).toBe(0);
  });

  it('tolerates storage failures', async () => {
    const kv = new MemoryKV();
    expect(
      await saveState(kv, {
        slots: [null, null, null],
        activeSlot: 0,
        world: '{}',
        courses: [],
        settings: { muted: false, glow: true, pads: false, tryTicks: 600 },
      }),
    ).toBe(true);
    expect(await clearState(kv)).toBe(true);
    const failing = {
      ...kv,
      get: kv.get.bind(kv),
      set: kv.set.bind(kv),
      del: () => Promise.reject(new Error('del')),
    };
    expect(await clearState(failing)).toBe(false);
    const onPersist = vi.fn();
    await new EventLog(failing, { sessionId: 's', mirror: false, onPersist }).destroy();
    expect(onPersist).toHaveBeenCalledWith(false);
  });
});
