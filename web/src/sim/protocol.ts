import { z } from 'zod';

/** Main thread → worker: train a brain on a dataset. */
export const TrainRequestSchema = z.object({
  type: z.literal('train'),
  id: z.number().int(),
  brain: z.string(),
  dataset: z.string(),
  budgetMs: z.number().positive(),
  /** Stop after this many epochs (a short fine-tune once the Brainling has practised). */
  maxEpochs: z.number().int().positive().optional(),
});
/** Epochs for a lesson once the Brainling has practised (the sim's FINE_TUNE_EPOCHS, #94): a
 *  longer retrain erases what practice learned. */
export const FINE_TUNE_EPOCHS = 3;

/** A training request. */
export type TrainRequest = z.infer<typeof TrainRequestSchema>;

/** Main thread → worker: run the IQ test on a brain (#188). */
export const IqRequestSchema = z.object({ type: z.literal('iq'), id: z.number().int(), brain: z.string() });

/** Any request the worker accepts. */
export const WorkerRequestSchema = z.discriminatedUnion('type', [TrainRequestSchema, IqRequestSchema]);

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
    type: z.literal('iq'),
    id: z.number().int(),
    iq: z.number().int(),
    /** Courses completed at each level: the skills (#217). */
    levels: z.array(z.number().int()).default([]),
  }),
  z.object({ type: z.literal('error'), id: z.number().int(), message: z.string() }),
]);
/** A worker response. */
export type WorkerResponse = z.infer<typeof WorkerResponseSchema>;
/** A successful training response. */
export type Trained = Extract<WorkerResponse, { type: 'trained' }>;
/** An IQ test's response. */
export type IqMeasured = Extract<WorkerResponse, { type: 'iq' }>;

/** The training budget passed to `Trainer.train`. */
export const TRAIN_BUDGET_MS = 1500;
