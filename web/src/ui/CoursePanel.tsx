import { useEffect, useState } from 'react';
import { useAccount } from '../account/Gate';
import { useGame, useUi } from '../scene/GameContext';
import { allowedMode } from './TopBar';
import { parseWorld } from '../sim/types';
import { courseGoal, goalIcons } from '../state/goal';
import { MAX_COURSE_NAME, STARTERS, type Course } from '../storage/courses';

const BIG = 'rounded-xl bg-sky-500 px-3 py-2 font-bold text-white shadow active:scale-95 disabled:opacity-40';
const SMALL = 'rounded-full px-2 text-lg active:scale-90';

/** The goal of a course layout as icons, or nothing when it can't be read. */
function goalOf(layout: string): string {
  try {
    return goalIcons(courseGoal(parseWorld(layout)));
  } catch {
    return '';
  }
}

/** One course row: name, goal, Load; saved courses can be renamed and deleted. */
/** "🧠 40", or "🧠 102+" when even the strongest reference Brainling couldn't (#189). */
export function suggestedIqText(course: Course): string | null {
  if (course.suggestedIq === undefined) return null;
  return `🧠 ${String(course.suggestedIq)}${course.suggestedPlus ? '+' : ''}`;
}

function CourseRow({ course, starter }: { course: Course; starter: boolean }) {
  const { game } = useGame();
  const slot = useUi((s) => s.slots[s.activeSlot]);
  const suggested = suggestedIqText(course);
  // A friendly hint, never a block: the kid can still try it.
  const tooHard =
    slot?.iq !== undefined &&
    course.suggestedIq !== undefined &&
    (slot.iq < course.suggestedIq || (course.suggestedPlus === true && slot.iq <= course.suggestedIq));
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(course.name);
  const [error, setError] = useState(false);
  return (
    <li className="flex items-center gap-2 rounded-2xl bg-sky-50 p-2">
      <div className="min-w-0 flex-1">
        {editing ? (
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              game.renameCourse(course.id, name);
              setEditing(false);
            }}
          >
            <input
              aria-label={`New name for ${course.name}`}
              className="min-w-0 flex-1 rounded-lg border-2 border-sky-300 px-2"
              maxLength={MAX_COURSE_NAME}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <button type="submit" aria-label="Save name" className={SMALL}>
              ✔️
            </button>
          </form>
        ) : (
          <p className="truncate font-bold text-sky-900">
            {starter && '⭐ '}
            {course.name}
          </p>
        )}
        {course.mine === false && course.by && (
          <p className="text-xs font-bold text-sky-700">by {course.by}</p>
        )}
        <p className="text-sm text-slate-600">
          🎯 {goalOf(course.layout)}
          {suggested && (
            <span className="ml-2 font-bold text-sky-700" aria-label={`Needs IQ ${suggested.slice(3)}`}>
              {suggested}
            </span>
          )}
        </p>
        {tooHard && (
          <p className="text-sm font-bold text-amber-700">
            {slot.name} might need more training for this one!
          </p>
        )}
        {error && <p className="text-sm font-bold text-red-600">This course can’t be loaded.</p>}
      </div>
      {!starter && course.mine !== false && !editing && (
        <>
          <button
            type="button"
            aria-label={`Rename ${course.name}`}
            className={SMALL}
            onClick={() => {
              setName(course.name);
              setEditing(true);
            }}
          >
            ✏️
          </button>
          <button
            type="button"
            aria-label={`Delete ${course.name}`}
            className={SMALL}
            onClick={() => {
              game.deleteCourse(course.id);
            }}
          >
            🗑️
          </button>
        </>
      )}
      <button
        type="button"
        aria-label={`Load ${course.name}`}
        className={BIG}
        onClick={() => {
          setError(!game.loadCourse(course.id));
        }}
      >
        ▶️
      </button>
    </li>
  );
}

/** The course library: save the current course, load a starter or a saved one. */
export function CoursePanel() {
  const handle = useGame();
  const { game, store } = handle;
  const open = useUi((s) => s.coursesOpen);
  const courses = useUi((s) => s.courses);
  const [name, setName] = useState('');
  // Saving and new courses are building; a kid without Build only picks courses.
  const canBuild = allowedMode(useAccount(), 'build');
  // Opening the library fetches the family's latest courses (#178): ones saved on another tablet
  // appear without reloading the page. What's here shows at once and updates when they arrive.
  useEffect(() => {
    if (open) void handle.refreshCourses?.();
  }, [open, handle]);
  if (!open) return null;
  const close = () => {
    store.setState({ coursesOpen: false });
  };
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-sky-900/30 p-4" onClick={close}>
      <div
        role="dialog"
        aria-label="Courses"
        className="flex max-h-full w-full max-w-md flex-col rounded-3xl bg-white p-5 shadow-2xl"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-2xl font-extrabold text-sky-900">🗺️ Courses</h2>
          <button type="button" aria-label="Close" className="text-2xl" onClick={close}>
            ✖️
          </button>
        </div>
        {canBuild && (
          <form
            className="mb-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              game.saveCourse(name);
              setName('');
            }}
          >
            <input
              aria-label="Course name"
              className="min-w-0 flex-1 rounded-xl border-2 border-sky-300 px-3 py-2"
              maxLength={MAX_COURSE_NAME}
              placeholder="Name this course"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <button type="submit" className={BIG} disabled={!name.trim()}>
              💾 Save
            </button>
          </form>
        )}
        {canBuild && (
          <button
            type="button"
            className="mb-4 w-full rounded-2xl bg-sky-100 px-3 py-2 font-bold text-sky-900 active:scale-95"
            onClick={() => {
              game.askNewCourse();
            }}
          >
            🆕 New course (an empty field)
          </button>
        )}
        {/* The lists scroll under the header (touch too: the page itself never pans). */}
        <div
          aria-label="Course list"
          role="group"
          className="-mx-1 min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-1"
        >
          <h3 className="mb-1 text-sm font-extrabold uppercase text-sky-700">Your courses</h3>
          {courses.length === 0 ? (
            <p className="mb-3 text-sm text-slate-500">None yet. Build one, then save it here.</p>
          ) : (
            <ul className="mb-3 flex flex-col gap-2">
              {courses.map((c) => (
                <CourseRow key={c.id} course={c} starter={false} />
              ))}
            </ul>
          )}
          <h3 className="mb-1 text-sm font-extrabold uppercase text-sky-700">Starter courses</h3>
          <ul className="flex flex-col gap-2">
            {STARTERS.map((c) => (
              <CourseRow key={c.id} course={c} starter />
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
