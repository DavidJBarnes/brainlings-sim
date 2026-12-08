import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileSchema } from '../account/api';
import { AccountContext } from '../account/Gate';
import type { WorkerLike } from '../sim/trainerClient';
import { FakeWorker, makeHandle, withGame } from '../test/harness';
import { IQ_UP_MS, IqUp } from '../ui/Overlays';
import { TopBar } from '../ui/TopBar';

/** A worker that trains for real but answers IQ tests with `iqs`, in order. */
function iqWorker(iqs: (number | Error)[], delayMs = 0): WorkerLike {
  const inner = new FakeWorker();
  const outer: WorkerLike = {
    onmessage: null,
    postMessage(msg: unknown) {
      const m = msg as { type: string; id: number };
      if (m.type !== 'iq') {
        inner.postMessage(msg);
        return;
      }
      const next = iqs.shift() ?? 0;
      const data =
        next instanceof Error
          ? { type: 'error', id: m.id, message: next.message }
          : { type: 'iq', id: m.id, iq: next, levels: [next % 7, 1, 0, 0, 0, 0] };
      setTimeout(() => outer.onmessage?.({ data } as MessageEvent), delayMs);
    },
    terminate() {
      inner.terminate();
    },
  };
  inner.onmessage = (e) => outer.onmessage?.(e);
  return outer;
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 5));
  });

afterEach(() => {
  vi.useRealTimers();
});

describe('IQ after training (#188)', () => {
  it('shows a steady IQ (the average of the latest tests): the first quietly, a rise with a cheer, a wobble quietly (#198)', async () => {
    const h = await makeHandle({ makeWorker: () => iqWorker([30, 42, 35, new Error('boom')]) });
    const play = vi.spyOn(h.sfx, 'play');
    const iq = () => h.store.getState().slots[0]?.iq;
    const train = async () => {
      h.game.requestTraining();
      await settle();
    };
    await train();
    expect(iq()).toBe(30);
    expect(h.store.getState().iqUp).toBeNull();
    await train();
    // Tests of 30 then 42: the steady IQ is their average, 36.
    expect(iq()).toBe(36);
    expect(h.store.getState().iqUp).toEqual({ from: 30, to: 36 });
    expect(play).toHaveBeenCalledWith('goal-complete');
    h.store.setState({ iqUp: null });
    await train();
    // A lower test (35) barely moves it: (30 + 42 + 35) / 3 = 36, no banner.
    expect(iq()).toBe(36);
    expect(h.store.getState().slots[0]?.iqRecent).toEqual([30, 42, 35]);
    expect(h.store.getState().iqUp).toBeNull();
    // A failed test leaves the IQ as it was.
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await train();
    expect(iq()).toBe(36);
    expect(err).toHaveBeenCalledWith('IQ test failed', expect.any(Error));
    expect(h.log.all().filter((e) => e.type === 'iq_measured')).toHaveLength(3);
  });

  it("ignores a measurement for a brain that's since changed", async () => {
    const h = await makeHandle({ makeWorker: () => iqWorker([50], 200) });
    h.game.requestTraining();
    await act(async () => {
      while (h.store.getState().training) await new Promise((r) => setTimeout(r, 5));
    });
    // Trained; its IQ is still on the way when the brain changes again.
    const s = h.store.getState().slots[0];
    if (!s) throw new Error('no slot');
    h.store.setState({ slots: [{ ...s, brain: 'a newer brain' }, null, null] });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(h.store.getState().slots[0]?.iq).toBeUndefined();
  });

  it('shows the IQ on the kid\'s icon, and "IQ 35 → 42!" for a moment', async () => {
    const h = await makeHandle();
    const s = h.store.getState().slots[0];
    if (s) h.store.setState({ slots: [{ ...s, iq: 42 }, null, null] });
    vi.useFakeTimers();
    const account = {
      profile: ProfileSchema.parse({ id: 'p1', name: 'Ava', colour: '#3fa7ff' }),
      switchPlayer: vi.fn(),
      grownUp: false,
      toGrownUps: vi.fn(),
    };
    render(
      <AccountContext.Provider value={account}>
        {withGame(
          h,
          <>
            <TopBar />
            <IqUp />
          </>,
        )}
      </AccountContext.Provider>,
    );
    expect(screen.getByRole('button', { name: `${s?.name ?? ''}'s IQ is 42: see skills` }).textContent).toBe(
      '🧠42',
    );
    expect(screen.queryByRole('status', { name: 'IQ went up' })).toBeNull();
    act(() => {
      h.store.setState({ iqUp: { from: 35, to: 42 } });
    });
    expect(screen.getByRole('status', { name: 'IQ went up' }).textContent).toContain('🧠 IQ 35 → 42!');
    act(() => {
      vi.advanceTimersByTime(IQ_UP_MS);
    });
    expect(screen.queryByRole('status', { name: 'IQ went up' })).toBeNull();
  });
});
