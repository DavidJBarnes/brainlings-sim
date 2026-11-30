import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group, Mesh } from 'three';
import type { WorldObject } from '../sim/types';
import { toThree } from './coords';
import { useGame, useUi } from './GameContext';
import { useSeeThrough } from './seeThrough';

const BLOCK_HALF = [0.5, 0.5, 0.5] as const;

/** A solid wall block. */
function Wall({ o }: { o: WorldObject }) {
  const [x, z] = toThree(o.x, o.z);
  const material = useSeeThrough([x, 0.5, z], BLOCK_HALF);
  return (
    <mesh position={[x, 0.5, z]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial ref={material} color="#b0703f" roughness={0.85} />
    </mesh>
  );
}

/** A purple Spooky block with wobbly eyes. */
function Spooky({ o }: { o: WorldObject }) {
  const [x, z] = toThree(o.x, o.z);
  const eyes = useRef<Group>(null);
  const material = useSeeThrough([x, 0.5, z], BLOCK_HALF);
  useFrame(({ clock }) => {
    const g = eyes.current;
    if (g) g.rotation.z = Math.sin(clock.elapsedTime * 5 + o.id) * 0.25;
  });
  return (
    <group position={[x, 0.5, z]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial ref={material} color="#8e44ec" roughness={0.6} />
      </mesh>
      <group ref={eyes} position={[0, 0.15, 0.51]}>
        {[-0.2, 0.2].map((ex) => (
          <group key={ex} position={[ex, 0, 0]}>
            <mesh>
              <circleGeometry args={[0.15, 16]} />
              <meshBasicMaterial color="white" />
            </mesh>
            <mesh position={[0, -0.04, 0.01]}>
              <circleGeometry args={[0.07, 12]} />
              <meshBasicMaterial color="#1b1030" />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

/** The flat home pad. */
function HomePad({ o }: { o: WorldObject }) {
  const [x, z] = toThree(o.x, o.z);
  return (
    <group position={[x, 0.01, z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[1.5, 1.5]} />
        <meshStandardMaterial color="#ffd23f" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <ringGeometry args={[0.35, 0.5, 5]} />
        <meshBasicMaterial color="#ff8c42" />
      </mesh>
    </group>
  );
}

/** A ball whose position follows the live (interpolated) frame. */
function Ball({ id }: { id: number }) {
  const { game } = useGame();
  const ref = useRef<Mesh>(null);
  useFrame(() => {
    const mesh = ref.current;
    const b = game.curr.balls.find((v) => v.id === id);
    if (!mesh || !b) return;
    const a = game.prev.balls.find((v) => v.id === id) ?? b;
    const t = game.alpha;
    const [x, z] = toThree(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
    mesh.position.set(x, game.curr.holding === id ? 0.55 : 0.3, z);
  });
  return (
    <mesh ref={ref} castShadow name={`ball-${id}`}>
      <sphereGeometry args={[0.3, 20, 16]} />
      <meshStandardMaterial color="#ff4f6d" roughness={0.4} />
    </mesh>
  );
}

/** All placed objects from the current world. */
export function Objects() {
  const objects = useUi((s) => s.world.objects);
  return (
    <group>
      {objects.map((o) => {
        switch (o.kind) {
          case 'wall':
            return <Wall key={o.id} o={o} />;
          case 'spooky':
            return <Spooky key={o.id} o={o} />;
          case 'home_pad':
            return <HomePad key={o.id} o={o} />;
          case 'ball':
            return <Ball key={o.id} id={o.id} />;
        }
      })}
    </group>
  );
}
