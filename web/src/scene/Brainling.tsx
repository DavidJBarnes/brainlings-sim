import { useRef } from 'react';
import { RoundedBox } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { GreaterDepth, Plane, Vector3, type Group } from 'three';
import { fromThree, gazeAngle, lerpPose, moved, toThree } from './coords';
import { brainlingHidden } from './seeThrough';
import { useGame, useUi } from './GameContext';

const GROUND = new Plane(new Vector3(0, 1, 0), 0);

/** Mutable animation state for the eyes and body. */
interface Anim {
  nextBlink: number;
  blinkUntil: number;
  celebrateSeen: number;
  celebrateUntil: number;
}

/** Returns the ground point under a pointer ray in sim units. */
export function groundPoint(e: ThreeEvent<PointerEvent>): [number, number] | null {
  const hit = e.ray.intersectPlane(GROUND, new Vector3());
  return hit ? fromThree(hit.x, hit.z) : null;
}

/** Drag handlers that move a character in Build mode. */
export function useDrag(who: 'brainling' | 'avatar') {
  const { game } = useGame();
  const mode = useUi((s) => s.mode);
  const dragging = useRef(false);
  const move = (e: ThreeEvent<PointerEvent>, final: boolean) => {
    const p = groundPoint(e);
    if (p) game.moveBody(who, p[0], p[1], final);
  };
  return {
    onPointerDown: (e: ThreeEvent<PointerEvent>) => {
      if (mode !== 'build') return;
      e.stopPropagation();
      dragging.current = true;
      (e.target as { setPointerCapture?: (id: number) => void } | null)?.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      if (dragging.current) move(e, false);
    },
    onPointerUp: (e: ThreeEvent<PointerEvent>) => {
      if (!dragging.current) return;
      dragging.current = false;
      move(e, true);
    },
  };
}

/** The body and head boxes (size, position), shared by the Brainling and its silhouette. */
const SILHOUETTE: [[number, number, number], [number, number, number]][] = [
  [
    [0.7, 0.45, 0.7],
    [0, 0.35, 0],
  ],
  [
    [0.55, 0.4, 0.6],
    [0.05, 0.75, 0],
  ],
];

/** The Brainling: rounded body and head, stubby legs and big expressive eyes. */
export function Brainling() {
  const { game, store } = useGame();
  const color = useUi((s) => s.slots[s.activeSlot]?.color ?? '#3fa7ff');
  const root = useRef<Group>(null);
  const body = useRef<Group>(null);
  const eyes = useRef<Group>(null);
  const pupils = useRef<Group[]>([]);
  const xray = useRef<Group>(null);
  const anim = useRef<Anim>({ nextBlink: 3, blinkUntil: 0, celebrateSeen: 0, celebrateUntil: 0 });
  const drag = useDrag('brainling');

  useFrame(({ clock, camera }) => {
    const t = clock.elapsedTime;
    const s = store.getState();
    const a = anim.current;
    const pose = lerpPose(game.prev.brainling, game.curr.brainling, game.alpha);
    const [x, z] = toThree(pose.x, pose.z);
    const walking = moved(game.prev, game.curr);
    if (s.celebrate !== a.celebrateSeen) {
      a.celebrateSeen = s.celebrate;
      a.celebrateUntil = t + 1.2;
    }
    const happy = t < a.celebrateUntil;
    if (t > a.nextBlink) {
      a.blinkUntil = t + 0.12;
      a.nextBlink = t + 3 + Math.random() * 3;
    }
    const hop = walking ? Math.abs(Math.sin(t * 14)) * 0.15 : 0;
    root.current?.position.set(x, hop, z);
    if (xray.current) {
      const cam = [camera.position.x, camera.position.y, camera.position.z] as const;
      xray.current.visible = brainlingHidden(cam, x, z, s.world);
    }
    root.current?.rotation.set(0, pose.heading + (happy ? Math.sin(t * 25) * 0.3 : 0), 0);
    body.current?.scale.set(1, 1 - hop * 0.6, 1 + hop * 0.4);

    const eyeOpen = t < a.blinkUntil ? 0.1 : s.wheel ? 0.45 : happy ? 1.3 : 1;
    eyes.current?.scale.set(1, eyeOpen, happy ? 1.3 : 1);

    const rel = gazeAngle(game.curr, s.mode, game.prev);
    const thinking = s.training;
    const look = thinking ? t * 8 : rel;
    const px = thinking ? Math.cos(look) * 0.05 : 0;
    const pz = thinking ? Math.sin(look) * 0.05 : -Math.sin(rel) * 0.07;
    for (const p of pupils.current) p.position.set(0.02, 0.0 + px, pz);
  });

  return (
    <group ref={root} name="brainling" scale={1.4} {...drag}>
      <group ref={body}>
        {/* While a wall hides the Brainling, its silhouette shows through, only where hidden (#173):
            walls and doors stay solid, and a closed door never looks like a glass box. */}
        <group ref={xray} visible={false} name="xray">
          {SILHOUETTE.map(([args, position]) => (
            <RoundedBox key={position[1]} args={args} radius={0.15} position={position} renderOrder={10}>
              <meshBasicMaterial
                color={color}
                transparent
                opacity={0.6}
                depthWrite={false}
                depthFunc={GreaterDepth}
              />
            </RoundedBox>
          ))}
        </group>
        <RoundedBox args={[0.7, 0.45, 0.7]} radius={0.15} position={[0, 0.35, 0]} castShadow>
          <meshStandardMaterial color={color} roughness={0.5} />
        </RoundedBox>
        <RoundedBox args={[0.55, 0.4, 0.6]} radius={0.15} position={[0.05, 0.75, 0]} castShadow>
          <meshStandardMaterial color={color} roughness={0.5} />
        </RoundedBox>
        {[
          [-0.18, -0.2],
          [-0.18, 0.2],
          [0.18, -0.2],
          [0.18, 0.2],
        ].map(([lx, lz]) => (
          <mesh key={`${lx}${lz}`} position={[lx ?? 0, 0.08, lz ?? 0]} castShadow>
            <boxGeometry args={[0.16, 0.16, 0.16]} />
            <meshStandardMaterial color={color} roughness={0.6} />
          </mesh>
        ))}
        <group ref={eyes} position={[0.33, 0.8, 0]}>
          {[-0.14, 0.14].map((ez, i) => (
            <group key={ez} position={[0, 0, ez]}>
              <mesh rotation={[0, Math.PI / 2, 0]}>
                <circleGeometry args={[0.12, 20]} />
                <meshBasicMaterial color="white" />
              </mesh>
              <group
                ref={(g) => {
                  if (g) pupils.current[i] = g;
                }}
              >
                <mesh rotation={[0, Math.PI / 2, 0]} position={[0.005, 0, 0]}>
                  <circleGeometry args={[0.055, 16]} />
                  <meshBasicMaterial color="#111" />
                </mesh>
              </group>
            </group>
          ))}
        </group>
      </group>
    </group>
  );
}
