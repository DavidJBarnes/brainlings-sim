import { useEffect } from 'react';
import { attachKeyboard } from './input/controls';
import { GameContext, type GameHandle } from './scene/GameContext';
import type { DebugHooks } from './scene/World3D';
import { ActionBar } from './ui/ActionBar';
import { ControlPad } from './ui/ControlPad';
import { Confetti, Thinking } from './ui/Overlays';
import { ParentPanel } from './ui/ParentPanel';
import { ResultModal } from './ui/ResultModal';
import { SceneCanvas } from './ui/SceneCanvas';
import { SlotPanel } from './ui/SlotPanel';
import { TopBar } from './ui/TopBar';

/** The whole app: 3D scene plus the overlay UI. */
export function App({ handle, hooks }: { handle: GameHandle; hooks: DebugHooks }) {
  useEffect(() => attachKeyboard(window, handle.controls), [handle.controls]);
  return (
    <GameContext.Provider value={handle}>
      <div className="relative h-full w-full overflow-hidden font-display">
        <SceneCanvas handle={handle} hooks={hooks} />
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
          <div>
            <TopBar />
            <Thinking />
          </div>
          <div className="flex items-end justify-between gap-2 p-3">
            <ControlPad who="avatar" />
            <div className="pointer-events-auto">
              <ActionBar />
            </div>
            <ControlPad who="brainling" />
          </div>
        </div>
        <ResultModal />
        <Confetti />
        <SlotPanel />
        <ParentPanel />
      </div>
    </GameContext.Provider>
  );
}
