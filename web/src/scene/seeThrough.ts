import { toThree } from './coords';
import type { World } from '../sim/types';
import { ARENA } from '../sim/types';
import { segmentHitsBox } from './view';

const H = ARENA / 2 + 0.5;

/** The four boundary walls: center and half extents in three.js units. */
export const BORDER: { center: [number, number, number]; half: [number, number, number] }[] = [
  { center: [0, 0.5, -H], half: [ARENA / 2 + 1, 0.5, 0.5] },
  { center: [0, 0.5, H], half: [ARENA / 2 + 1, 0.5, 0.5] },
  { center: [-H, 0.5, 0], half: [0.5, 0.5, ARENA / 2] },
  { center: [H, 0.5, 0], half: [0.5, 0.5, ARENA / 2] },
];

/** True when any wall, spooky block, closed door or boundary wall sits between the camera and the Brainling at (bx, bz). */
export function brainlingHidden(
  cam: readonly [number, number, number],
  bx: number,
  bz: number,
  world: World,
): boolean {
  const blocks = world.objects
    .filter((o) => o.kind === 'wall' || o.kind === 'spooky' || (o.kind === 'door' && !o.open))
    .map((o) => ({ center: [...toThree(o.x, o.z)] as [number, number], half: [0.5, 0.5, 0.5] as const }))
    .map((b) => ({ center: [b.center[0], 0.5, b.center[1]] as const, half: b.half }));
  return [...blocks, ...BORDER].some((b) =>
    SIGHT_POINTS.some((y) => segmentHitsBox(cam, [bx, y, bz], b.center, b.half)),
  );
}

/** Heights of the Brainling's body and head; a block "hides" it if it blocks either. */
export const SIGHT_POINTS = [0.45, 1.05] as const;
