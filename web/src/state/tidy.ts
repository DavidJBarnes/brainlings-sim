/** Where the Brainling was for a recorded frame (when its observation was taken), and whether it
 *  held a ball. */
export interface Spot {
  x: number;
  z: number;
  holding: boolean;
}

/** Back within this far of somewhere it was is "back where it was" (world units). */
export const TIDY_RADIUS = 0.5;
/** Only loops at least this long are cut (2 s): shorter ones are aiming and small corrections. */
export const TIDY_MIN_FRAMES = 20;

/** Tidy lessons (#250): the frames of a demonstration worth learning from. Wherever it comes back
 *  within {@link TIDY_RADIUS} of a spot it was at {@link TIDY_MIN_FRAMES} frames or more earlier,
 *  holding the same thing, the loop in between taught nothing about the goal: Brainlings copy kids
 *  wandering off and back, and then double back themselves (#248). Returns the kept frames' indices,
 *  in order. */
export function tidyFrames(spots: Spot[]): number[] {
  const kept: number[] = [];
  spots.forEach((s, i) => {
    const back = kept.findIndex((k) => {
      const t = spots[k];
      return t !== undefined && t.holding === s.holding && Math.hypot(t.x - s.x, t.z - s.z) < TIDY_RADIUS;
    });
    if (back >= 0 && kept.length - back >= TIDY_MIN_FRAMES) kept.length = back;
    kept.push(i);
  });
  return kept;
}
