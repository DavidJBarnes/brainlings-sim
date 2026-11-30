/** User-adjustable camera view: orbit angles and zoom. */
export interface View {
  /** Rotation around the arena (radians, 0 = looking from the near side). */
  yaw: number;
  /** Elevation above the ground (radians). */
  pitch: number;
  /** Zoom factor applied to the framing distance (smaller is closer). */
  zoom: number;
}

/** The default 3D view (the original camera angle). */
export const DEFAULT_VIEW: View = { yaw: 0, pitch: Math.atan2(0.85, 0.6), zoom: 1 };

/** View limits: never under the floor, never lose the arena. */
export const LIMITS = { pitchMin: 0.45, pitchMax: 1.45, zoomMin: 0.45, zoomMax: 1.6 } as const;

/** How much closer the camera sits while following the Brainling in Teach and Try. */
export const FOLLOW_ZOOM = 0.6;

/** Keeps a view within limits. */
export function clampView(v: View): View {
  return {
    yaw: v.yaw,
    pitch: Math.min(LIMITS.pitchMax, Math.max(LIMITS.pitchMin, v.pitch)),
    zoom: Math.min(LIMITS.zoomMax, Math.max(LIMITS.zoomMin, v.zoom)),
  };
}

/** Camera distance that frames the whole arena for an aspect ratio. */
export function fitDistance(aspect: number): number {
  const base = 26 * Math.hypot(0.85, 0.6);
  return aspect < 1 ? base / aspect : base;
}

/** Camera position orbiting a ground target. */
export function cameraPosition(tx: number, tz: number, dist: number, v: View): [number, number, number] {
  const flat = dist * Math.cos(v.pitch);
  return [tx + flat * Math.sin(v.yaw), dist * Math.sin(v.pitch), tz + flat * Math.cos(v.yaw)];
}

/** Frame-rate independent exponential smoothing toward a goal. */
export function damp(current: number, goal: number, dt: number, rate = 4): number {
  return current + (goal - current) * (1 - Math.exp(-rate * dt));
}

/** True when the segment a→b passes through the box (center ± half), excluding the end points. */
export function segmentHitsBox(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  center: readonly [number, number, number],
  half: readonly [number, number, number],
): boolean {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const o = a[i] ?? 0;
    const d = (b[i] ?? 0) - o;
    const lo = (center[i] ?? 0) - (half[i] ?? 0);
    const hi = (center[i] ?? 0) + (half[i] ?? 0);
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return false;
      continue;
    }
    const ta = (lo - o) / d;
    const tb = (hi - o) / d;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
    if (t0 > t1) return false;
  }
  return t0 > 0.001 && t0 < 0.999;
}
