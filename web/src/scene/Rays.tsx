import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferAttribute, BufferGeometry } from 'three';
import { NUM_RAYS, type Frame, type World } from '../sim/types';
import { lerpPose, toThree } from './coords';
import { useGame, useUi } from './GameContext';

/** Colors of the sense lines: ball (red) and home (yellow). */
const SENSE_COLORS = [
  [1, 0.35, 0.45],
  [1, 0.85, 0.25],
] as const;

/** Sim positions the Brainling senses: the nearest loose ball and the home pad (null when absent). */
export function senseTargets(frame: Frame, world: World): ({ x: number; z: number } | null)[] {
  const b = frame.brainling;
  const balls = frame.balls.filter((o) => o.id !== frame.holding);
  balls.sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z));
  const pads = world.objects.filter((o) => o.kind === 'home_pad');
  pads.sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z));
  const home = pads[0];
  return [balls[0] ?? null, home ?? null];
}

/** The brain glow: translucent rays plus ball and home sense lines, brightness following what the
 *  Brainling relied on (Try mode). */
export function Rays() {
  const { game, store } = useGame();
  const visible = useUi((s) => s.glow && s.mode === 'try');
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(NUM_RAYS * 2 * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(NUM_RAYS * 2 * 4), 4));
    return g;
  }, []);
  const senseGeometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(2 * 2 * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(2 * 2 * 4), 4));
    return g;
  }, []);

  useFrame(() => {
    if (!visible) return;
    const pose = lerpPose(game.prev.brainling, game.curr.brainling, game.alpha);
    const pos = geometry.getAttribute('position') as BufferAttribute;
    const col = geometry.getAttribute('color') as BufferAttribute;
    const [ox, oz] = toThree(pose.x, pose.z);
    for (let i = 0; i < NUM_RAYS; i++) {
      const angle = pose.heading + (2 * Math.PI * i) / NUM_RAYS;
      const d = game.curr.rays[i] ?? 0;
      const [ex, ez] = toThree(pose.x + d * Math.cos(angle), pose.z + d * Math.sin(angle));
      pos.setXYZ(2 * i, ox, 0.6, oz);
      pos.setXYZ(2 * i + 1, ex, 0.6, ez);
      const s = game.curr.saliency[i] ?? 0;
      col.setXYZW(2 * i, 1, 0.85 + 0.15 * s, 0.3 + 0.7 * s, 0.08 + 0.85 * s);
      col.setXYZW(2 * i + 1, 1, 0.6, 0.9, 0.02 + 0.5 * s);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;

    const spos = senseGeometry.getAttribute('position') as BufferAttribute;
    const scol = senseGeometry.getAttribute('color') as BufferAttribute;
    senseTargets(game.curr, store.getState().world).forEach((t, i) => {
      const [tx, tz] = t ? toThree(t.x, t.z) : [ox, oz];
      const s = game.curr.sense[i] ?? 0;
      const [r, g, b] = SENSE_COLORS[i] ?? [1, 1, 1];
      spos.setXYZ(2 * i, ox, 0.3, oz);
      spos.setXYZ(2 * i + 1, tx, 0.3, tz);
      scol.setXYZW(2 * i, r, g, b, 0.45 + 0.55 * s);
      scol.setXYZW(2 * i + 1, r, g, b, 0.25 + 0.6 * s);
    });
    spos.needsUpdate = true;
    scol.needsUpdate = true;
  });

  return (
    <group>
      <lineSegments geometry={geometry} visible={visible} name="rays">
        <lineBasicMaterial vertexColors transparent depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={senseGeometry} visible={visible} name="senses">
        <lineBasicMaterial vertexColors transparent depthWrite={false} />
      </lineSegments>
    </group>
  );
}
