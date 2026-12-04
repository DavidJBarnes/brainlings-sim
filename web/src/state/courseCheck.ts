import { z } from 'zod';
import { ColourSchema, PadSymbolSchema, type Goal, type World } from '../sim/types';
import { check_course } from '../sim/wasm';
import { colourOf, symbolOf } from './goal';

const NeedSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ball'), colour: ColourSchema }),
  z.object({ type: z.literal('pad'), symbol: PadSymbolSchema }),
]);
/** Something a goal step needs. */
export type Need = z.infer<typeof NeedSchema>;

const WarningSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('leaky_door'),
    step: z.number(),
    door: z.number(),
    path: z.array(z.tuple([z.number(), z.number()])),
  }),
  z.object({ kind: z.literal('missing'), step: z.number(), need: NeedSchema }),
  z.object({ kind: z.literal('unreachable'), step: z.number(), need: NeedSchema }),
  z.object({ kind: z.literal('shared_symbol'), symbol: PadSymbolSchema, pads: z.number() }),
]);
/** One thing to check about a course (from the simulation's course check). */
export type CourseWarning = z.infer<typeof WarningSchema>;

/** Checks a course with `goal` (its own if not given) using the simulation: the same walking grid
 *  as the goal recorder, so the warnings match what happens in play. Nothing for an unreadable course. */
export function checkCourse(world: World, goal: Goal | undefined = world.goal): CourseWarning[] {
  try {
    return z.array(WarningSchema).parse(JSON.parse(check_course(JSON.stringify({ ...world, goal }))));
  } catch {
    // A course the simulation can't read has nothing to say here (the game refuses it elsewhere).
    return [];
  }
}

function needName(need: Need): string {
  if (need.type === 'ball') {
    const c = colourOf(need.colour);
    return `a ${c.icon} ${c.label} ball`;
  }
  const s = symbolOf(need.symbol);
  return `a ${s.icon} ${s.label} home`;
}

/** A warning in plain words for the kid (or parent) building the course. */
export function warningText(w: CourseWarning): string {
  switch (w.kind) {
    case 'leaky_door':
      return `The door from step ${w.step + 1} doesn't lock anything in: your Brainling can get to step ${w.step + 2} without it. Is there a gap in the wall? The orange path shows the way around.`;
    case 'missing':
      return `Step ${w.step + 1} needs ${needName(w.need)}, but there isn't one on the course.`;
    case 'unreachable':
      return `Step ${w.step + 1} needs ${needName(w.need)}, but your Brainling can't get to it, even with the doors open.`;
    case 'shared_symbol': {
      const s = symbolOf(w.symbol);
      return `There are ${w.pads} ${s.icon} ${s.label} homes, so a ball on either one counts. Give them different symbols if that's not what you want.`;
    }
  }
}

/** The cells to show on the arena for a set of warnings (the ways around leaky doors). */
export function warningCells(warnings: CourseWarning[]): [number, number][] {
  return warnings.flatMap((w) => (w.kind === 'leaky_door' ? w.path : []));
}
