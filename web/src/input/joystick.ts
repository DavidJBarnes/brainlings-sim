import { Action } from '../sim/types';

/** Stick travel (fraction of its radius) below which it's resting, not steering. */
export const DEADZONE = 0.3;
/** Heading error (radians) within which the Brainling walks instead of turning: half a turn step
 *  (the simulation turns 15° at a time). */
export const ON_COURSE = (7.5 * Math.PI) / 180;

/** Wraps an angle to (-π, π]. */
function wrap(a: number): number {
  let d = a % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** The world heading the stick points at. `sx`, `sy` are screen directions (right, down); `yaw` is
 *  the camera's turn around the arena. Screen-up is "away from the camera". */
export function stickHeading(sx: number, sy: number, yaw: number): number {
  // In world (sim x, z): the camera's right is (cos yaw, sin yaw), its "away" is (-sin yaw, cos yaw).
  const x = sx * Math.cos(yaw) - sy * -Math.sin(yaw);
  const z = sx * Math.sin(yaw) - sy * Math.cos(yaw);
  return Math.atan2(z, x);
}

/** One tick's action toward where the stick points: turn (left raises the heading) until roughly
 *  facing it, then walk. */
export function stickAction(sx: number, sy: number, yaw: number, heading: number): number {
  const off = wrap(stickHeading(sx, sy, yaw) - heading);
  if (Math.abs(off) <= ON_COURSE) return Action.Forward;
  return off > 0 ? Action.TurnLeft : Action.TurnRight;
}
