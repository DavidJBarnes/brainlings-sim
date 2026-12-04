import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Color, Object3D, type InstancedMesh } from 'three';
import { ARENA } from '../sim/types';
import { fromThree } from './coords';
import { useGame, useUi } from './GameContext';
import { BORDER, useSeeThrough } from './seeThrough';

/** Pointer travel (px) beyond which a press is a drag or pinch, not a tap. */
export const TAP_SLOP = 8;

/** One boundary wall that fades when it hides the Brainling. */
function BorderWall({ center, half }: (typeof BORDER)[number]) {
  const material = useSeeThrough(center, half);
  return (
    <mesh position={center} castShadow receiveShadow>
      <boxGeometry args={[half[0] * 2, half[1] * 2, half[2] * 2]} />
      <meshStandardMaterial ref={material} color="#c68b59" roughness={0.8} />
    </mesh>
  );
}

const TILE_A = new Color('#9be37a');
const TILE_B = new Color('#8bd86b');

/** Voxel ground tiles (with checker shading) and the boundary walls; tapping a tile edits the world in Build. */
export function Arena() {
  const { game } = useGame();
  const mode = useUi((s) => s.mode);
  const palette = useUi((s) => s.palette);
  const tiles = useRef<InstancedMesh>(null);
  // Wall tool: press and drag draws (or erases) walls. Nothing changes until the pointer moves to
  // another cell or lifts (a tap), so a second finger (turning the view) can cancel it.
  const stroke = useRef<{ id: number; start: [number, number]; started: boolean } | null>(null);
  const pointers = useRef(new Set<number>());
  const painting = mode === 'build' && palette === 'wall';

  useEffect(() => {
    const up = (e: PointerEvent) => {
      pointers.current.delete(e.pointerId);
      const s = stroke.current;
      if (!s || s.id !== e.pointerId) return;
      stroke.current = null;
      if (s.started) game.paintEnd();
      else if (e.type === 'pointerup') game.tapCell(s.start[0], s.start[1]);
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [game]);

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

  const cellOf = (e: ThreeEvent<PointerEvent>): [number, number] => {
    const [x, z] = fromThree(e.point.x, e.point.z);
    return [Math.floor(x), Math.floor(z)];
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    pointers.current.add(e.pointerId);
    if (pointers.current.size > 1) {
      // A second finger: it's a pinch or a turn, not drawing.
      if (stroke.current?.started) game.paintEnd();
      stroke.current = null;
      return;
    }
    if (!painting || e.button !== 0) return;
    e.stopPropagation();
    stroke.current = { id: e.pointerId, start: cellOf(e), started: false };
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const s = stroke.current;
    if (!s || s.id !== e.pointerId) return;
    const [cx, cz] = cellOf(e);
    if (!s.started) {
      if (cx === s.start[0] && cz === s.start[1]) return;
      s.started = true;
      game.paintStart(s.start[0], s.start[1]);
    }
    game.paintTo(cx, cz);
  };

  const onTap = (e: ThreeEvent<MouseEvent>) => {
    // The Wall tool handles its own taps (as one-cell strokes).
    if (mode !== 'build' || painting || e.delta > TAP_SLOP) return;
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
        onClick={onTap}
        onPointerDown={onDown}
        onPointerMove={onMove}
        name="ground"
      >
        <boxGeometry args={[1, 0.5, 1]} />
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      {BORDER.map((b, i) => (
        <BorderWall key={i} center={b.center} half={b.half} />
      ))}
    </group>
  );
}
