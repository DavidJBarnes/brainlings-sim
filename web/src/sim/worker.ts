/// <reference lib="webworker" />
import { TRAIN_BUDGET_MS } from './protocol';
import { createTrainerHandler } from './trainerHandler';
import { Practice, Trainer, loadSim } from './wasm';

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
    practice: (brain, runs, seed, courseStart, set) => {
      const p = set
        ? Practice.with_courses(brain, seed, `[${set.courses.join(',')}]`, set.dataset, set.shake)
        : new Practice(brain, seed, courseStart);
      const r = p.run(runs);
      const out = { brain: r.brain, runs: r.runs, delivered: r.delivered, trapped: r.trapped };
      r.free();
      p.free();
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
