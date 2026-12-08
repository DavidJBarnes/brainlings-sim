import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useAccount } from './account/Gate';
import { allowedMode } from './ui/TopBar';
import { attachKeyboard } from './input/controls';
import { GameContext, type GameHandle } from './scene/GameContext';
import type { DebugHooks } from './scene/World3D';
import { ActionBar } from './ui/ActionBar';
import { RaceProvider } from './race/Races';
import { Joystick } from './ui/Joystick';
import { CoursePanel } from './ui/CoursePanel';
import { CourseCheck, GoalChip, GoalReview, NeedsGoal } from './ui/Goal';
import { Confetti, GetReady, IqUp, Thinking } from './ui/Overlays';
import { NewCourseDialog } from './ui/NewCourse';
import { TeachAsk } from './ui/TeachAsk';
import { Studio } from './ui/Studio';
import { SkillsPanel } from './ui/Skills';
import { Notice } from './ui/Notice';
import { ParentPanel } from './ui/ParentPanel';
import { ResultModal } from './ui/ResultModal';
import { SceneCanvas } from './ui/SceneCanvas';
import { SlotPanel } from './ui/SlotPanel';
import { TopBar } from './ui/TopBar';

/** The whole app: 3D scene plus the overlay UI. */
export function App({ handle, hooks }: { handle: GameHandle; hooks: DebugHooks }) {
  useEffect(() => attachKeyboard(window, handle.controls), [handle.controls]);
  // A kid only uses the modes a grown-up turned on (Try always): out of any other, into Try.
  const account = useAccount();
  const mode = useStore(handle.store, (s) => s.mode);
  useEffect(() => {
    if (!allowedMode(account, mode)) handle.game.setMode('try');
  }, [account, mode, handle.game]);
  return (
    <GameContext.Provider value={handle}>
      <RaceProvider>
        <div className="relative h-full w-full overflow-hidden font-display">
          <SceneCanvas handle={handle} hooks={hooks} />
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            <div>
              <TopBar />
              <GoalChip />
              <CourseCheck />
              <Thinking />
            </div>
            <div className="flex flex-col items-center">
              <div className="pointer-events-auto px-3 pb-3">
                <ActionBar />
              </div>
            </div>
            {/* A bottom corner (left, or right if a grown-up chose it for this kid, #165), above the
                action bar so a wide Build palette never covers it. */}
            <div className={`absolute bottom-24 ${account?.profile.joystick_right ? 'right-3' : 'left-3'}`}>
              <Joystick />
            </div>
          </div>
          <ResultModal />
          <GoalReview />
          <NeedsGoal />
          <Notice />
          <NewCourseDialog />
          <Confetti />
          <GetReady />
          <TeachAsk />
          <IqUp />
          <SlotPanel />
          <CoursePanel />
          <ParentPanel />
          <Studio />
          <SkillsPanel />
        </div>
      </RaceProvider>
    </GameContext.Provider>
  );
}
