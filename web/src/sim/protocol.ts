import { z } from 'zod';

/** Main thread → worker: train a brain on a dataset. */
export const TrainRequestSchema = z.object({
  type: z.literal('train'),
  id: z.number().int(),
  brain: z.string(),
  dataset: z.string(),
  budgetMs: z.number().positive(),
});
/** A training request. */
export type TrainRequest = z.infer<typeof TrainRequestSchema>;

/** Main thread → worker: practise the fetch objective on generated courses. */
export const PracticeRequestSchema = z.object({
  type: z.literal('practice'),
  id: z.number().int(),
  brain: z.string(),
  runs: z.number().int().positive(),
  seed: z.number().int().nonnegative(),
  courseStart: z.number().int().nonnegative(),
});
/** A practice request. */
export type PracticeRequest = z.infer<typeof PracticeRequestSchema>;

/** Any request the worker accepts. */
export const WorkerRequestSchema = z.discriminatedUnion('type', [TrainRequestSchema, PracticeRequestSchema]);

/** Worker → main thread messages. */
export const WorkerResponseSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('trained'),
    id: z.number().int(),
    brain: z.string(),
    finalLoss: z.number(),
    epochs: z.number().int(),
    samples: z.number().int(),
    ms: z.number(),
  }),
  z.object({
    type: z.literal('practiced'),
    id: z.number().int(),
    brain: z.string(),
    runs: z.number().int(),
    delivered: z.number().int(),
    trapped: z.number().int(),
    ms: z.number(),
  }),
  z.object({ type: z.literal('error'), id: z.number().int(), message: z.string() }),
]);
/** A worker response. */
export type WorkerResponse = z.infer<typeof WorkerResponseSchema>;
/** A successful training response. */
export type Trained = Extract<WorkerResponse, { type: 'trained' }>;
/** A successful practice response. */
export type Practiced = Extract<WorkerResponse, { type: 'practiced' }>;

/** The training budget passed to `Trainer.train`. */
export const TRAIN_BUDGET_MS = 1500;
