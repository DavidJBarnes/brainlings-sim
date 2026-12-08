import { WorkerRequestSchema, type WorkerResponse } from './protocol';

/** The raw training call (the WASM `Trainer.train`). */
export type TrainFn = (
  brain: string,
  dataset: string,
  budgetMs: number,
  maxEpochs?: number,
) => { brain: string; final_loss: number; epochs: number; samples: number };

/** Dependencies of the worker message handler. */
export interface HandlerDeps {
  /** Runs one training job. */
  train: TrainFn;
  /** Runs the IQ test on a brain (the WASM `iq_test`). */
  iq: (brain: string) => { iq: number; levels: number[] };
  /** Monotonic clock in ms. */
  now: () => number;
  /** Posts a response to the main thread. */
  post: (msg: WorkerResponse) => void;
}

/** Creates the worker's message handler: validates requests, trains, and replies. */
export function createTrainerHandler(deps: HandlerDeps): (data: unknown) => void {
  return (data) => {
    const parsed = WorkerRequestSchema.safeParse(data);
    if (!parsed.success) {
      deps.post({ type: 'error', id: -1, message: 'invalid request' });
      return;
    }
    const req = parsed.data;
    const start = deps.now();
    try {
      if (req.type === 'iq') {
        deps.post({ type: 'iq', id: req.id, ...deps.iq(req.brain) });
        return;
      }
      const r = deps.train(req.brain, req.dataset, req.budgetMs, req.maxEpochs);
      deps.post({
        type: 'trained',
        id: req.id,
        brain: r.brain,
        finalLoss: r.final_loss,
        epochs: r.epochs,
        samples: r.samples,
        ms: deps.now() - start,
      });
    } catch (e) {
      deps.post({ type: 'error', id: req.id, message: String(e) });
    }
  };
}
