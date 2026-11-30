import { Canvas } from '@react-three/fiber';
import { World3D, type DebugHooks } from '../scene/World3D';
import { GameContext, type GameHandle } from '../scene/GameContext';

/** The WebGL canvas. The context is re-provided inside because r3f renders in its own React root. */
export function SceneCanvas({ handle, hooks }: { handle: GameHandle; hooks: DebugHooks }) {
  return (
    <Canvas shadows dpr={[1, 2]} camera={{ fov: 45, near: 0.1, far: 200 }} className="absolute inset-0">
      <GameContext.Provider value={handle}>
        <World3D hooks={hooks} />
      </GameContext.Provider>
    </Canvas>
  );
}
