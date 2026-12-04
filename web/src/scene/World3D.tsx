import { CheckPath } from './CheckPath';
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { Arena } from './Arena';
import { Avatar } from './Avatar';
import { Brainling } from './Brainling';
import { lerpPose, toThree } from './coords';
import { useGame } from './GameContext';
import { Objects } from './Objects';
import { Rays } from './Rays';
import { FOLLOW_ZOOM, cameraPosition, damp, fitDistance } from './view';
import { ViewInput, attachViewInput } from './viewInput';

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

/** Follows the Brainling in Teach and Try, frames the arena in Build, and applies the kid's orbit and zoom. */
function CameraRig({ hooks }: { hooks: DebugHooks }) {
  const { camera, size } = useThree();
  const { game, store } = useGame();
  const current = useRef<{ tx: number; tz: number; dist: number } | null>(null);

  useFrame((_, dt) => {
    const s = store.getState();
    const base = fitDistance(size.width / Math.max(size.height, 1));
    let goal = { tx: 0, tz: 0, dist: base * s.view.zoom };
    if (s.mode !== 'build') {
      const pose = lerpPose(game.prev.brainling, game.curr.brainling, game.alpha);
      const [bx, bz] = toThree(pose.x, pose.z);
      goal = { tx: bx, tz: bz, dist: base * FOLLOW_ZOOM * s.view.zoom };
    }
    const c = current.current ?? goal;
    current.current = {
      tx: damp(c.tx, goal.tx, dt),
      tz: damp(c.tz, goal.tz, dt),
      dist: damp(c.dist, goal.dist, dt),
    };
    const { tx, tz, dist } = current.current;
    camera.position.set(...cameraPosition(tx, tz, dist, s.view));
    camera.lookAt(tx, 0, tz);
    camera.updateMatrixWorld();
  });

  useEffect(() => {
    hooks.cellToScreen = (cx, cz) => {
      const [x, z] = toThree(cx + 0.5, cz + 0.5);
      const v = new Vector3(x, 0, z).project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
  }, [camera, size, hooks]);
  return null;
}

/** Wheel / pinch zoom and right-drag / two-finger orbit on the canvas element. */
function ViewControls() {
  const { store } = useGame();
  const el = useThree((s) => s.gl.domElement) as HTMLElement | undefined;
  useEffect(() => {
    if (!el?.addEventListener) return;
    const input = new ViewInput(
      () => store.getState().view,
      (view) => {
        store.setState({ view });
      },
    );
    return attachViewInput(el, input);
  }, [el, store]);
  return null;
}

/** Everything inside the canvas: lights, arena, objects, characters and rays. */
export function World3D({ hooks = {} }: { hooks?: DebugHooks }) {
  return (
    <>
      <CameraRig hooks={hooks} />
      <ViewControls />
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
      <CheckPath />
    </>
  );
}
