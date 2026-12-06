import { useMemo } from 'react';
import { useAccount } from '../account/Gate';
import { allowedMode } from './TopBar';
import { useGame, useUi } from '../scene/GameContext';
import type { Goal } from '../sim/types';
import { checkCourse, warningText } from '../state/courseCheck';
import {
  DEFAULT_GOAL,
  cycleDoor,
  describeCondition,
  goalIcons,
  joinWithNext,
  removeCondition,
} from '../state/goal';

const LINK = 'text-sm font-bold text-sky-700 underline';

/** The course's goal at a glance, under the logo, while building. Kids playing ignored it, so it's
 *  hidden outside Build (#177). */
export function GoalChip() {
  const goal = useUi((s) => s.world.goal ?? DEFAULT_GOAL);
  const own = useUi((s) => s.world.goal !== undefined);
  const building = useUi((s) => s.mode === 'build');
  const progress = useUi((s) => s.goalProgress);
  if (!building) return null;
  return (
    <div
      className="pointer-events-none ml-3 mt-1 inline-block rounded-full bg-white/85 px-3 py-1 text-sm font-bold text-sky-900 shadow"
      aria-label="Course goal"
      title="This course's goal"
    >
      🎯{' '}
      {goal.rules.map((rule, i) => (
        <span key={i} className={i < progress ? 'opacity-50' : ''}>
          {i > 0 && ' · '}
          {i < progress && '✅'}
          {goalIcons({ rules: [rule] })}
        </span>
      ))}
      {!own && <span className="font-normal"> (default goal: tap 🎯 Set goal to change it)</span>}
    </div>
  );
}

/** Shown instead of a Try when the course lacks what its goal needs. */
export function NeedsGoal() {
  const { game, store } = useGame();
  const needsGoal = useUi((s) => s.needsGoal);
  const name = useUi((s) => s.slots[s.activeSlot]?.name ?? 'your Brainling');
  const canBuild = allowedMode(useAccount(), 'build');
  if (!needsGoal) return null;
  if (!canBuild) {
    // A kid who can't build picks a ready-made course instead.
    return (
      <div className="pointer-events-none fixed inset-0 flex items-center justify-center p-4">
        <div
          role="dialog"
          aria-label="Pick a course"
          className="pointer-events-auto w-full max-w-xs rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-amber-300"
        >
          <h2 className="font-display text-2xl font-extrabold text-sky-900">🗺️ Pick a course</h2>
          <p className="my-3 text-slate-700">Choose a course for {name} to try!</p>
          <button
            type="button"
            className="w-full rounded-2xl bg-amber-400 px-4 py-3 text-lg font-extrabold text-amber-950 shadow active:scale-95"
            onClick={() => {
              store.setState({ needsGoal: false, coursesOpen: true });
            }}
          >
            🗺️ Courses
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="pointer-events-none fixed inset-0 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Set a goal first"
        className="pointer-events-auto w-full max-w-xs rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-amber-300"
      >
        <h2 className="font-display text-2xl font-extrabold text-sky-900">🎯 Set a goal first</h2>
        <p className="my-3 text-slate-700">
          This course doesn't have what its goal needs. Show {name} what to do here!
        </p>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            className="w-full rounded-2xl bg-amber-400 px-4 py-3 text-lg font-extrabold text-amber-950 shadow active:scale-95"
            onClick={() => {
              store.setState({ needsGoal: false });
              game.setMode('build');
              game.startGoal();
            }}
          >
            🎯 Set goal
          </button>
          <button
            type="button"
            className={LINK}
            onClick={() => {
              store.setState({ needsGoal: false });
              game.setMode('build');
            }}
          >
            Back to Build
          </button>
        </div>
      </div>
    </div>
  );
}

/** Review of a demonstrated goal: the steps in plain words, editable, then saved to the course. */
export function GoalReview() {
  const { game } = useGame();
  const review = useUi((s) => s.goalReview);
  const objects = useUi((s) => s.world.objects);
  const doors = objects.filter((o) => o.kind === 'door').map((o) => o.id);
  if (!review) return null;
  const { goal } = review;
  const doorName = (id: number) => `door ${doors.indexOf(id) + 1}`;

  return (
    <div className="pointer-events-none fixed inset-0 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-label="Your goal"
        className="pointer-events-auto w-full max-w-md rounded-3xl bg-white/95 p-5 shadow-2xl ring-4 ring-amber-300"
      >
        <h2 className="text-center font-display text-2xl font-extrabold text-sky-900">🎯 Your goal</h2>
        {goal ? (
          <ol className="my-3 flex flex-col gap-3">
            {goal.rules.map((rule, r) => {
              const last = r === goal.rules.length - 1;
              return (
                <li key={r} className="rounded-2xl bg-sky-50 p-3">
                  <p className="mb-1 text-xs font-extrabold uppercase text-sky-700">Step {r + 1}</p>
                  <ul className="flex flex-col gap-1">
                    {rule.when.map((c, i) => (
                      <li key={i} className="flex items-center justify-between gap-2 text-slate-800">
                        <span>{describeCondition(c)}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${describeCondition(c)}`}
                          className="rounded-full px-2 text-lg active:scale-90"
                          onClick={() => {
                            game.editGoal(removeCondition(goal, r, i));
                          }}
                        >
                          🗑️
                        </button>
                      </li>
                    ))}
                  </ul>
                  {last ? (
                    <p className="mt-1 font-extrabold text-amber-700">→ 🏆 You win!</p>
                  ) : (
                    rule.then.type === 'open_door' && (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-teal-700">
                          → 🚪 opens {doorName(rule.then.door)}
                        </span>
                        {doors.length > 1 && (
                          <button
                            type="button"
                            className={LINK}
                            onClick={() => {
                              game.editGoal(cycleDoor(goal, r, doors));
                            }}
                          >
                            another door
                          </button>
                        )}
                        <button
                          type="button"
                          className={LINK}
                          onClick={() => {
                            game.editGoal(joinWithNext(goal, r));
                          }}
                        >
                          no door
                        </button>
                      </div>
                    )
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="my-3 text-center text-slate-700">
            Nothing landed on a home. Drive a ball onto a home pad, then press ✅.
          </p>
        )}
        {goal && <Warnings goal={goal} />}
        <div className="flex flex-col items-center gap-2">
          {goal && (
            <button
              type="button"
              className="w-full rounded-2xl bg-amber-400 px-4 py-3 text-lg font-extrabold text-amber-950 shadow active:scale-95"
              onClick={() => {
                game.saveGoal();
              }}
            >
              ✅ Save goal
            </button>
          )}
          <button
            type="button"
            className={
              goal
                ? LINK
                : 'w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow active:scale-95'
            }
            onClick={() => {
              game.startGoal();
            }}
          >
            🔁 Show it again
          </button>
          <button
            type="button"
            className={LINK}
            onClick={() => {
              game.closeGoalReview();
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** The course check's messages for `goal` on the current course (nothing when all is well). */
function Warnings({ goal }: { goal: Goal | undefined }) {
  const world = useUi((s) => s.world);
  const warnings = useMemo(() => checkCourse(world, goal), [world, goal]);
  if (warnings.length === 0) return null;
  return (
    <ul aria-label="Things to check" className="mb-3 flex flex-col gap-2">
      {warnings.map((w, i) => (
        <li key={i} className="rounded-2xl bg-amber-50 p-2 text-sm font-bold text-amber-900">
          ⚠️ {warningText(w)}
        </li>
      ))}
    </ul>
  );
}

/** In Build, for a course with its own goal: a chip saying whether the goal can work as built, which
 *  opens the course check's messages (and shows any way around a door on the arena). */
export function CourseCheck() {
  const { store } = useGame();
  const building = useUi((s) => s.mode === 'build');
  const world = useUi((s) => s.world);
  const open = useUi((s) => s.checkOpen);
  const warnings = useMemo(() => (world.goal ? checkCourse(world) : []), [world]);
  if (!building || !world.goal) return null;
  const toggle = () => {
    store.setState({ checkOpen: !open });
  };
  if (warnings.length === 0) {
    return (
      <p className="pointer-events-none ml-3 mt-1 inline-block rounded-full bg-emerald-100/90 px-3 py-1 text-sm font-bold text-emerald-900 shadow">
        ✅ This goal can work
      </p>
    );
  }
  return (
    <div className="pointer-events-auto ml-3 mt-1 max-w-sm">
      <button
        type="button"
        aria-expanded={open}
        className="rounded-full bg-amber-300 px-3 py-1 text-sm font-extrabold text-amber-950 shadow active:scale-95"
        onClick={toggle}
      >
        ⚠️ {warnings.length === 1 ? '1 thing to check' : `${warnings.length} things to check`}
      </button>
      {open && (
        <div className="mt-2 rounded-2xl bg-white/95 p-3 shadow-xl">
          <Warnings goal={world.goal} />
          <button type="button" className="text-sm font-bold text-sky-700 underline" onClick={toggle}>
            Got it
          </button>
        </div>
      )}
    </div>
  );
}
