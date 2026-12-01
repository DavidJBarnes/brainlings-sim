import { z } from 'zod';
import { SlotSchema } from './brainlingFile';
import { CourseSchema } from './courses';
import type { KV } from './kv';

const STATE_KEY = 'brainlings-state-v1';

/** Schema for everything autosaved. */
export const SavedStateSchema = z.object({
  slots: z.array(SlotSchema.nullable()).length(3),
  activeSlot: z.number().int().min(0).max(2),
  world: z.string(),
  /** Courses the kid saved. */
  courses: z.array(CourseSchema).default([]),
  settings: z.object({
    muted: z.boolean(),
    glow: z.boolean(),
    pads: z.boolean().default(false),
    tryTicks: z.number().int().positive().default(600),
  }),
});
/** The autosaved app state. */
export type SavedState = z.infer<typeof SavedStateSchema>;

/** Loads the saved state; returns null when missing, invalid, or storage fails. */
export async function loadState(kv: KV): Promise<SavedState | null> {
  try {
    const raw = await kv.get(STATE_KEY);
    const parsed = SavedStateSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Deletes the saved state; resolves to false when storage fails. */
export async function clearState(kv: KV): Promise<boolean> {
  try {
    await kv.del(STATE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Saves the state; resolves to false when storage fails. */
export async function saveState(kv: KV, state: SavedState): Promise<boolean> {
  try {
    await kv.set(STATE_KEY, state);
    return true;
  } catch {
    return false;
  }
}
