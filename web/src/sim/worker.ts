/// <reference lib="webworker" />
import { TRAIN_BUDGET_MS } from './protocol';
import { createTrainerHandler } from './trainerHandler';
import { Trainer, iq_test, loadSim } from './wasm';

declare const self: DedicatedWorkerGlobalScope;

void loadSim().then(() => {
  const trainer = new Trainer(Date.now() >>> 0);
  const handle = createTrainerHandler({
    train: (brain, dataset, budget, maxEpochs) => {
      const ms = Math.min(budget, TRAIN_BUDGET_MS);
      const r =
        maxEpochs === undefined
          ? trainer.train(brain, dataset, ms)
          : trainer.train_for(brain, dataset, ms, maxEpochs);
      const out = { brain: r.brain, final_loss: r.final_loss, epochs: r.epochs, samples: r.samples };
      r.free();
      return out;
    },
    iq: (brain) => {
      const r = iq_test(brain);
      const out = { iq: r.iq, levels: Array.from(r.levels) };
      r.free();
      return out;
    },
    now: () => performance.now(),
    post: (msg) => {
      self.postMessage(msg);
    },
  });
  self.onmessage = (e: MessageEvent) => {
    handle(e.data);
  };
  self.postMessage({ type: 'ready' });
});
