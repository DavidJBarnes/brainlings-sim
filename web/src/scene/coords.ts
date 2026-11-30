import { ARENA, type Frame, type Pose } from '../sim/types';

/** Converts sim (x, z) to three.js [x, z]; sim +z points away from the camera. */
export function toThree(x: number, z: number): [number, number] {
  return [x - ARENA / 2, ARENA / 2 - z];
}

/** Converts a three.js ground point back to sim (x, z). */
export function fromThree(px: number, pz: number): [number, number] {
  return [px + ARENA / 2, ARENA / 2 - pz];
}

/** Interpolates angles along the shortest arc. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** Interpolates a pose. */
export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading: lerpAngle(a.heading, b.heading, t) };
}

/** True when the Brainling moved between two frames. */
export function moved(a: Frame, b: Frame): boolean {
  return Math.abs(a.brainling.x - b.brainling.x) + Math.abs(a.brainling.z - b.brainling.z) > 1e-4;
}

/** Index of the largest value. */
export function argmax(values: readonly number[]): number {
  let best = 0;
  values.forEach((v, i) => {
    if (v > (values[best] ?? -Infinity)) best = i;
  });
  return best;
}

/** Where the Brainling's eyes should look, as an angle relative to its heading. */
export function gazeAngle(frame: Frame, mode: 'build' | 'teach' | 'try', prev: Frame): number {
  if (mode === 'try' && frame.saliency.some((v) => v > 0)) {
    return (2 * Math.PI * argmax(frame.saliency)) / frame.saliency.length;
  }
  if (moved(prev, frame)) {
    const dx = frame.brainling.x - prev.brainling.x;
    const dz = frame.brainling.z - prev.brainling.z;
    return Math.atan2(dz, dx) - frame.brainling.heading;
  }
  return 0;
}
