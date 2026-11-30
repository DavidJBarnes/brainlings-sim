import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { useDrag } from './Brainling';
import { lerpPose, toThree } from './coords';
import { useGame } from './GameContext';

/** The kid's avatar: a simple blocky figure in a contrasting color. */
export function Avatar() {
  const { game } = useGame();
  const root = useRef<Group>(null);
  const drag = useDrag('avatar');
  useFrame(({ clock }) => {
    const pose = lerpPose(game.prev.avatar, game.curr.avatar, game.alpha);
    const walking =
      Math.abs(game.prev.avatar.x - game.curr.avatar.x) + Math.abs(game.prev.avatar.z - game.curr.avatar.z) >
      1e-4;
    const [x, z] = toThree(pose.x, pose.z);
    root.current?.position.set(x, walking ? Math.abs(Math.sin(clock.elapsedTime * 12)) * 0.08 : 0, z);
    root.current?.rotation.set(0, pose.heading, 0);
  });
  return (
    <group ref={root} name="avatar" scale={1.4} {...drag}>
      {[-0.12, 0.12].map((lz) => (
        <mesh key={lz} position={[0, 0.2, lz]} castShadow>
          <boxGeometry args={[0.18, 0.4, 0.16]} />
          <meshStandardMaterial color="#27408b" />
        </mesh>
      ))}
      <mesh position={[0, 0.6, 0]} castShadow>
        <boxGeometry args={[0.3, 0.45, 0.5]} />
        <meshStandardMaterial color="#ff3d68" />
      </mesh>
      <mesh position={[0, 1.0, 0]} castShadow>
        <boxGeometry args={[0.34, 0.34, 0.34]} />
        <meshStandardMaterial color="#f2c29b" />
      </mesh>
      <mesh position={[0, 1.2, 0]}>
        <boxGeometry args={[0.36, 0.1, 0.36]} />
        <meshStandardMaterial color="#3b2416" />
      </mesh>
    </group>
  );
}
