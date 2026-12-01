import { WorkerRequestSchema, type WorkerResponse } from './protocol';

/** The raw training call (the WASM `Trainer.train`). */
export type TrainFn = (
  brain: string,
  dataset: string,
  budgetMs: number,
) => { brain: string; final_loss: number; epochs: number; samples: number };

/** The raw practice call (the WASM `Practice`). */
export type PracticeFn = (
  brain: string,
  runs: number,
  seed: number,
  courseStart: number,
) => { brain: string; runs: number; delivered: number; trapped: number };

/** Dependencies of the worker message handler. */
export interface HandlerDeps {
  /** Runs one training job. */
  train: TrainFn;
  /** Runs one practice chunk. */
  practice: PracticeFn;
  /** Monotonic clock in ms. */
  now: () => number;
  /** Posts a response to the main thread. */
  post: (msg: WorkerResponse) => void;
}

/** Creates the worker's message handler: validates requests, trains or practises, and replies. */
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
      if (req.type === 'train') {
        const r = deps.train(req.brain, req.dataset, req.budgetMs);
        deps.post({
          type: 'trained',
          id: req.id,
          brain: r.brain,
          finalLoss: r.final_loss,
          epochs: r.epochs,
          samples: r.samples,
          ms: deps.now() - start,
        });
      } else {
        const r = deps.practice(req.brain, req.runs, req.seed, req.courseStart);
        deps.post({ type: 'practiced', id: req.id, ...r, ms: deps.now() - start });
      }
    } catch (e) {
      deps.post({ type: 'error', id: req.id, message: String(e) });
    }
  };
}
