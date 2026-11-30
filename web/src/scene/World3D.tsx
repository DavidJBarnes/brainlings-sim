import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { Arena } from './Arena';
import { Avatar } from './Avatar';
import { Brainling } from './Brainling';
import { toThree } from './coords';
import { useGame } from './GameContext';
import { Objects } from './Objects';
import { Rays } from './Rays';

/** Debug hooks exposed to the Playwright smoke test. */
export interface DebugHooks {
  /** Screen pixel of a cell center. */
  cellToScreen?: (cx: number, cz: number) => { x: number; y: number };
}

/** Drives the fixed-step simulation from the render loop. */
function Ticker() {
  const { game } = useGame();
  useFrame((_, delta) => {
    game.advance(delta * 1000);
  });
  return null;
}

/** Frames the whole arena for the current aspect ratio and exposes cell→screen for tests. */
function CameraRig({ hooks }: { hooks: DebugHooks }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const aspect = size.width / Math.max(size.height, 1);
    const dist = aspect < 1 ? 26 / aspect : 26;
    camera.position.set(0, dist * 0.85, dist * 0.6);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    hooks.cellToScreen = (cx, cz) => {
      const [x, z] = toThree(cx + 0.5, cz + 0.5);
      const v = new Vector3(x, 0, z).project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
  }, [camera, size, hooks]);
  return null;
}

/** Everything inside the canvas: lights, arena, objects, characters and rays. */
export function World3D({ hooks = {} }: { hooks?: DebugHooks }) {
  return (
    <>
      <CameraRig hooks={hooks} />
      <Ticker />
      <color attach="background" args={['#bfe8ff']} />
      <ambientLight intensity={0.7} />
      <directionalLight
        position={[8, 18, 10]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-14}
        shadow-camera-right={14}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
      />
      <Arena />
      <Objects />
      <Brainling />
      <Avatar />
      <Rays />
    </>
  );
}
