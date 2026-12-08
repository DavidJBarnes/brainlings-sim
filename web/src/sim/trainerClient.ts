import { TRAIN_BUDGET_MS, WorkerResponseSchema, type IqMeasured, type Trained } from './protocol';

/** The subset of `Worker` the client needs. */
export interface WorkerLike {
  /** Sends a message to the worker. */
  postMessage(msg: unknown): void;
  /** Receives worker messages. */
  onmessage: ((e: MessageEvent) => void) | null;
  /** Stops the worker. */
  terminate(): void;
}

/** Sends training jobs to the worker and resolves them by id. */
export class TrainerClient {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (t: Trained | IqMeasured) => void; reject: (e: Error) => void }
  >();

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
    if (msg.type === 'error') job.reject(new Error(msg.message));
    else job.resolve(msg);
  }

  /** Sends a request and resolves with the worker's reply. */
  private request<T extends Trained | IqMeasured>(msg: Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: (r) => {
          resolve(r as T);
        },
        reject,
      });
      this.worker.postMessage({ ...msg, id });
    });
  }

  /** Stops the worker (the kid stopped playing here). */
  dispose(): void {
    this.worker.terminate();
  }

  /** Trains `brain` on `dataset` in the worker. */
  train(brain: string, dataset: string, maxEpochs?: number): Promise<Trained> {
    return this.request<Trained>({ type: 'train', brain, dataset, budgetMs: TRAIN_BUDGET_MS, maxEpochs });
  }

  /** Runs the IQ test on `brain` in the worker (#188). */
  async iq(brain: string): Promise<{ iq: number; levels: number[] }> {
    const r = await this.request<IqMeasured>({ type: 'iq', brain });
    return { iq: r.iq, levels: r.levels };
  }
}

/** Creates the real training worker. */
export function createTrainerWorker(): Worker {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
}
