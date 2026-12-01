import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { MeshStandardMaterial } from 'three';
import { lerpPose, toThree } from './coords';
import type { World } from '../sim/types';
import { ARENA } from '../sim/types';
import { useGame } from './GameContext';
import { damp, segmentHitsBox } from './view';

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

/** Opacity of a block that hides the Brainling. */
export const SEE_THROUGH_OPACITY = 0.35;
/** Heights of the Brainling's body and head; a block "hides" it if it blocks either. */
export const SIGHT_POINTS = [0.45, 1.05] as const;

/** Returns a ref for a material that fades out while its box hides the Brainling from the camera. */
export function useSeeThrough(
  center: readonly [number, number, number],
  half: readonly [number, number, number],
) {
  const { game } = useGame();
  const camera = useThree((s) => s.camera);
  const material = useRef<MeshStandardMaterial>(null);
  useFrame((_, dt) => {
    const m = material.current;
    if (!m) return;
    const pose = lerpPose(game.prev.brainling, game.curr.brainling, game.alpha);
    const [bx, bz] = toThree(pose.x, pose.z);
    const cam: [number, number, number] = [camera.position.x, camera.position.y, camera.position.z];
    const hides = SIGHT_POINTS.some((y) => segmentHitsBox(cam, [bx, y, bz], center, half));
    m.opacity = damp(m.opacity, hides ? SEE_THROUGH_OPACITY : 1, dt, 10);
    const transparent = m.opacity < 0.99;
    if (transparent !== m.transparent) {
      m.transparent = transparent;
      m.depthWrite = !transparent;
      m.needsUpdate = true; // switching blending needs a shader rebuild
    }
  });
  return material;
}
