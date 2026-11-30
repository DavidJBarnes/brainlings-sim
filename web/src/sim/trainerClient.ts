import { TRAIN_BUDGET_MS, WorkerResponseSchema, type Trained } from './protocol';

/** The subset of `Worker` the client needs. */
export interface WorkerLike {
  /** Sends a message to the worker. */
  postMessage(msg: unknown): void;
  /** Receives worker messages. */
  onmessage: ((e: MessageEvent) => void) | null;
}

/** Sends training jobs to the worker and resolves them by id. */
export class TrainerClient {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (t: Trained) => void; reject: (e: Error) => void }>();

  /** Wraps a worker and starts listening for responses. */
  constructor(private readonly worker: WorkerLike) {
    worker.onmessage = (e) => {
      this.receive(e.data);
    };
  }

  /** Validates and dispatches one worker message. */
  receive(data: unknown): void {
    const parsed = WorkerResponseSchema.safeParse(data);
    if (!parsed.success || parsed.data.type === 'ready') return;
    const msg = parsed.data;
    const job = this.pending.get(msg.id);
    if (!job) return;
    this.pending.delete(msg.id);
    if (msg.type === 'trained') job.resolve(msg);
    else job.reject(new Error(msg.message));
  }

  /** Trains `brain` on `dataset` in the worker. */
  train(brain: string, dataset: string): Promise<Trained> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'train', id, brain, dataset, budgetMs: TRAIN_BUDGET_MS });
    });
  }
}

/** Creates the real training worker. */
export function createTrainerWorker(): Worker {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
}
