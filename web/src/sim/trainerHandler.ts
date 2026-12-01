import { WorkerRequestSchema, type WorkerResponse } from './protocol';

/** The raw training call (the WASM `Trainer.train`). */
export type TrainFn = (
  brain: string,
  dataset: string,
  budgetMs: number,
  maxEpochs?: number,
) => { brain: string; final_loss: number; epochs: number; samples: number };

/** Practice on the kid's courses instead of generated ones. */
export interface CourseSet {
  /** World JSON of each course, the chosen one first. */
  courses: string[];
  /** Lessons (dataset base64). */
  dataset: string;
  /** Shake-up level: 0 none, 1 jitter, 2 full. */
  shake: number;
}

/** The raw practice call (the WASM `Practice`). */
export type PracticeFn = (
  brain: string,
  runs: number,
  seed: number,
  courseStart: number,
  set?: CourseSet,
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
      } else {
        const set = req.courses
          ? { courses: req.courses, dataset: req.dataset ?? '', shake: req.shake ?? 2 }
          : undefined;
        const r = deps.practice(req.brain, req.runs, req.seed, req.courseStart, set);
        deps.post({ type: 'practiced', id: req.id, ...r, ms: deps.now() - start });
      }
    } catch (e) {
      deps.post({ type: 'error', id: req.id, message: String(e) });
    }
  };
}
