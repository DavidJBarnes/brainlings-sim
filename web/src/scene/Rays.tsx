import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferAttribute, BufferGeometry } from 'three';
import { NUM_RAYS } from '../sim/types';
import { lerpPose, toThree } from './coords';
import { useGame, useUi } from './GameContext';

/** Color of the nose line (gold). */
const NOSE_COLOR = [1, 0.8, 0.2] as const;

/** The brain glow: translucent rays plus the nose line (to what the current goal step needs),
 *  brightness following what the Brainling relied on (Try mode). */
export function Rays() {
  const { game } = useGame();
  // Always on in Try (the eye toggle is gone, #9): the glow is the window into its thinking.
  const visible = useUi((s) => s.mode === 'try');
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(NUM_RAYS * 2 * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(NUM_RAYS * 2 * 4), 4));
    return g;
  }, []);
  const senseGeometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(2 * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(2 * 4), 4));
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
    const t = game.curr.nose;
    const [tx, tz] = t ? toThree(t.x, t.z) : [ox, oz];
    const s = game.curr.sense[0] ?? 0;
    const [r, g, b] = NOSE_COLOR;
    spos.setXYZ(0, ox, 0.3, oz);
    spos.setXYZ(1, tx, 0.3, tz);
    scol.setXYZW(0, r, g, b, 0.45 + 0.55 * s);
    scol.setXYZW(1, r, g, b, 0.25 + 0.6 * s);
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
