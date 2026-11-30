import { useLayoutEffect, useMemo, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Color, Object3D, type InstancedMesh } from 'three';
import { ARENA } from '../sim/types';
import { fromThree } from './coords';
import { useGame, useUi } from './GameContext';

const TILE_A = new Color('#9be37a');
const TILE_B = new Color('#8bd86b');

/** Voxel ground tiles (with checker shading) and the boundary walls; tapping a tile edits the world in Build. */
export function Arena() {
  const { game } = useGame();
  const mode = useUi((s) => s.mode);
  const tiles = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = tiles.current;
    if (!mesh) return;
    const o = new Object3D();
    for (let i = 0; i < ARENA * ARENA; i++) {
      const cx = i % ARENA;
      const cz = Math.floor(i / ARENA);
      o.position.set(cx - ARENA / 2 + 0.5, -0.25, ARENA / 2 - cz - 0.5);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, (cx + cz) % 2 === 0 ? TILE_A : TILE_B);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, []);

  const border = useMemo(() => {
    const h = ARENA / 2 + 0.5;
    return [
      { pos: [0, 0.5, -h] as const, size: [ARENA + 2, 1, 1] as const },
      { pos: [0, 0.5, h] as const, size: [ARENA + 2, 1, 1] as const },
      { pos: [-h, 0.5, 0] as const, size: [1, 1, ARENA] as const },
      { pos: [h, 0.5, 0] as const, size: [1, 1, ARENA] as const },
    ];
  }, []);

  const onTap = (e: ThreeEvent<PointerEvent>) => {
    if (mode !== 'build') return;
    e.stopPropagation();
    const [x, z] = fromThree(e.point.x, e.point.z);
    game.tapCell(Math.floor(x), Math.floor(z));
  };

  return (
    <group>
      <instancedMesh
        ref={tiles}
        args={[undefined, undefined, ARENA * ARENA]}
        receiveShadow
        onPointerDown={onTap}
        name="ground"
      >
        <boxGeometry args={[1, 0.5, 1]} />
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      {border.map((b, i) => (
        <mesh key={i} position={[...b.pos]} castShadow receiveShadow>
          <boxGeometry args={[...b.size]} />
          <meshStandardMaterial color="#c68b59" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}
