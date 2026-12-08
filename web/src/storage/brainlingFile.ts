import { z } from 'zod';

/** The six slot color presets. */
export const COLORS = ['#ff7a59', '#ffc93c', '#4cd28b', '#3fa7ff', '#a77bff', '#ff6fb5'] as const;

/** Maximum Brainling name length. */
export const MAX_NAME = 12;

/** Schema for one Brainling slot. */
/** The IQ shown is the average of this many latest tests (#198): one training can move a brain's
 *  test score by 20+ either way. The same as the server's. */
export const STEADY_TESTS = 3;

/** The steady IQ of some test results (the average of the latest {@link STEADY_TESTS}). */
export function steadyIq(tests: number[]): number {
  const recent = tests.slice(-STEADY_TESTS);
  return Math.round(recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length));
}

/** Body shapes (#206), as the server knows them. */
export const BODIES = ['round', 'tall', 'chunky'] as const;
/** Eye styles. */
export const EYES = ['big', 'sleepy', 'happy', 'wink'] as const;
/** Hats. */
export const HATS = ['none', 'crown', 'cap', 'bow', 'party', 'antenna'] as const;

/** A Brainling's look (#206): body, eyes and hat (its colour is kept with it as before). Missing
 *  parts are the look every Brainling had before Brainlings Studio. */
export const LookSchema = z.object({
  body: z.enum(BODIES).catch('round'),
  eyes: z.enum(EYES).catch('big'),
  hat: z.enum(HATS).catch('none'),
});
/** A Brainling's look. */
export type Look = z.infer<typeof LookSchema>;
/** Today's look: round body, big eyes, no hat. */
export const DEFAULT_LOOK: Look = { body: 'round', eyes: 'big', hat: 'none' };

export const SlotSchema = z.object({
  name: z.string().min(1).max(MAX_NAME),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  brain: z.string().min(1),
  dataset: z.string(),
  createdAt: z.string(),
  teaches: z.number().int().nonnegative().default(0),
  stars: z.number().int().nonnegative().default(0),
  practiced: z.number().int().nonnegative().default(0),
  /** Its steady IQ (#188, #198): the average of its latest tests. */
  iq: z.number().int().nonnegative().optional(),
  /** Its look (#206); today's when not set. */
  look: LookSchema.optional(),
  /** Courses completed at each IQ level (its skills, #217) in its latest tests, oldest first. */
  levelsRecent: z.array(z.array(z.number().int().nonnegative())).optional(),
  /** Its latest raw IQ test results, oldest first (up to {@link STEADY_TESTS}). */
  iqRecent: z.array(z.number().int().nonnegative()).optional(),
});
/** One Brainling: name, color, brain and dataset. */
export type Slot = z.infer<typeof SlotSchema>;

/** Schema for a `.brainling` export file. */
export const BrainlingFileSchema = z.object({
  format: z.literal('brainling'),
  version: z.literal(1),
  name: z.string().min(1).max(MAX_NAME),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  brain: z.string().min(1),
  dataset: z.string(),
  createdAt: z.string(),
});
/** A `.brainling` export file. */
export type BrainlingFile = z.infer<typeof BrainlingFileSchema>;

/** Serializes a slot to `.brainling` JSON text. */
export function exportSlot(slot: Slot): string {
  const file: BrainlingFile = {
    format: 'brainling',
    version: 1,
    name: slot.name,
    color: slot.color,
    brain: slot.brain,
    dataset: slot.dataset,
    createdAt: slot.createdAt,
  };
  return JSON.stringify(file);
}

/** Parses `.brainling` text into a slot, or returns an error message. */
export function importSlot(text: string): { ok: true; slot: Slot } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not a Brainling file' };
  }
  const parsed = BrainlingFileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'not a Brainling file' };
  const f = parsed.data;
  return {
    ok: true,
    slot: {
      name: f.name,
      color: f.color,
      brain: f.brain,
      dataset: f.dataset,
      createdAt: f.createdAt,
      teaches: 0,
      stars: 0,
      practiced: 0,
    },
  };
}

/** A safe file name for a slot's export. */
export function exportFileName(slot: Slot): string {
  const base = slot.name.replace(/[^a-z0-9_-]+/gi, '_') || 'brainling';
  return `${base}.brainling`;
}
