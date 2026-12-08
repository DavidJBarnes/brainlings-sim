import { describe, expect, it, vi } from 'vitest';
import { makeHandle, until } from '../test/harness';
import { FINE_TUNE_EPOCHS } from '../sim/protocol';
import { createTrainerHandler } from '../sim/trainerHandler';

describe('Lessons after practice are a short fine-tune', () => {
  it('trains fully before practice and briefly after', async () => {
    const h = await makeHandle();
    const trainer = (h.game as unknown as { d: { trainer: { train: (...a: unknown[]) => unknown } } }).d
      .trainer;
    const train = vi.spyOn(trainer, 'train');
    h.game.requestTraining();
    await until(() => !h.store.getState().training);
    expect(train).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), undefined);
    const slot = h.store.getState().slots[0];
    h.store.setState({ slots: [slot ? { ...slot, practiced: 200 } : null, null, null] });
    h.game.requestTraining();
    await until(() => !h.store.getState().training);
    expect(train).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), FINE_TUNE_EPOCHS);
  });

  it('passes the epoch cap through the worker handler', () => {
    const train = vi.fn(() => ({ brain: 'b', final_loss: 0, epochs: 3, samples: 1 }));
    createTrainerHandler({ train, iq: () => ({ iq: 0, levels: [] }), now: () => 0, post: vi.fn() })({
      type: 'train',
      id: 1,
      brain: 'b',
      dataset: 'd',
      budgetMs: 100,
      maxEpochs: 3,
    });
    expect(train).toHaveBeenCalledWith('b', 'd', 100, 3);
  });
});
