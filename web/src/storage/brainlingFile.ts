import { z } from 'zod';

/** The six slot color presets. */
export const COLORS = ['#ff7a59', '#ffc93c', '#4cd28b', '#3fa7ff', '#a77bff', '#ff6fb5'] as const;

/** Maximum Brainling name length. */
export const MAX_NAME = 12;

/** Schema for one Brainling slot. */
export const SlotSchema = z.object({
  name: z.string().min(1).max(MAX_NAME),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  brain: z.string().min(1),
  dataset: z.string(),
  createdAt: z.string(),
  teaches: z.number().int().nonnegative().default(0),
  stars: z.number().int().nonnegative().default(0),
  practiced: z.number().int().nonnegative().default(0),
  /** Its IQ (#188): the server's after loading, then measured after each training. */
  iq: z.number().int().nonnegative().optional(),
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
