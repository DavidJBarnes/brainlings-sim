import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Shape, type Group, type Mesh } from 'three';
import type { Colour, PadSymbol, WorldObject } from '../sim/types';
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

/** Ball colours in the scene. */
export const BALL_COLOURS: Record<Colour, string> = {
  red: '#ff4f6d',
  blue: '#3fa7ff',
  green: '#3ecf6e',
  yellow: '#ffc93f',
};

/** A star with `points` tips (a sun is a star with many short tips). */
function starShape(points: number, outer: number, inner: number): Shape {
  const shape = new Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = Math.PI / 2 + (i * Math.PI) / points;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return shape;
}

/** A crescent: the outer disc minus a disc shifted right. */
function moonShape(): Shape {
  const shape = new Shape();
  const r = 0.4;
  const tip = (50 * Math.PI) / 180;
  const cx = 0.18;
  const ix = Math.cos(tip) * r - cx;
  const iz = Math.sin(tip) * r;
  const ir = Math.hypot(ix, iz);
  const ia = Math.atan2(iz, ix);
  shape.absarc(0, 0, r, tip, 2 * Math.PI - tip, false);
  shape.absarc(cx, 0, ir, 2 * Math.PI - ia, ia, true);
  return shape;
}

/** A heart, point down. */
function heartShape(): Shape {
  const shape = new Shape();
  shape.moveTo(0, -0.4);
  shape.bezierCurveTo(-0.15, -0.25, -0.45, -0.05, -0.42, 0.16);
  shape.bezierCurveTo(-0.38, 0.38, -0.08, 0.42, 0, 0.2);
  shape.bezierCurveTo(0.08, 0.42, 0.38, 0.38, 0.42, 0.16);
  shape.bezierCurveTo(0.45, -0.05, 0.15, -0.25, 0, -0.4);
  return shape;
}

/** The outline of a home pad's symbol. */
export function symbolShape(symbol: PadSymbol): Shape {
  switch (symbol) {
    case 'star':
      return starShape(5, 0.45, 0.19);
    case 'moon':
      return moonShape();
    case 'heart':
      return heartShape();
    case 'sun':
      return starShape(10, 0.42, 0.28);
  }
}

/** The flat home pad with its symbol. */
function HomePad({ o }: { o: WorldObject }) {
  const [x, z] = toThree(o.x, o.z);
  const shape = useMemo(() => symbolShape(o.symbol), [o.symbol]);
  return (
    <group position={[x, 0.01, z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[1.5, 1.5]} />
        <meshStandardMaterial color="#ffd23f" />
      </mesh>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.005, 0]}
        scale={[1.3, 1.3, 1]}
        name={`symbol-${o.symbol}`}
      >
        <shapeGeometry args={[shape]} />
        <meshBasicMaterial color="#c2410c" />
      </mesh>
    </group>
  );
}

/** How low an open door sinks (its height as a fraction of a block). */
const DOOR_OPEN_HEIGHT = 0.06;

/** A teal door with a gold knob that sinks into the floor once a goal step opens it. */
function Door({ o }: { o: WorldObject }) {
  const [x, z] = toThree(o.x, o.z);
  const ref = useRef<Group>(null);
  const material = useSeeThrough([x, 0.5, z], BLOCK_HALF);
  const target = o.open ? DOOR_OPEN_HEIGHT : 1;
  // The starting height is fixed at mount; after that only the frame loop moves it, so opening
  // animates instead of snapping on re-render.
  const startHeight = useRef(target);
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    const h = g.scale.y + (target - g.scale.y) * Math.min(1, dt * 6);
    g.scale.y = Math.abs(h - target) < 0.005 ? target : h;
  });
  return (
    <group ref={ref} position={[x, 0, z]} scale={[1, startHeight.current, 1]} name={`door-${o.id}`}>
      <mesh position={[0, 0.5, 0]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial ref={material} color="#2bb3a3" roughness={0.7} />
      </mesh>
      {[0.51, -0.51].map((side) => (
        <mesh key={side} position={[0.25, 0.5, side]}>
          <sphereGeometry args={[0.07, 12, 8]} />
          <meshStandardMaterial color="#ffd23f" metalness={0.4} roughness={0.3} />
        </mesh>
      ))}
    </group>
  );
}

/** A ball whose position follows the live (interpolated) frame. */
function Ball({ id, colour }: { id: number; colour: Colour }) {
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
      <meshStandardMaterial color={BALL_COLOURS[colour]} roughness={0.4} />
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
            return <Ball key={o.id} id={o.id} colour={o.colour} />;
          case 'door':
            return <Door key={o.id} o={o} />;
        }
      })}
    </group>
  );
}
