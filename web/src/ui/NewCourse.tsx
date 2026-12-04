import { useState } from 'react';
import { useGame, useUi } from '../scene/GameContext';
import { MAX_COURSE_NAME } from '../storage/courses';

const BIG =
  'rounded-2xl bg-sky-500 px-4 py-2 font-extrabold text-white shadow active:scale-95 disabled:opacity-50';
const LINK = 'text-sm font-bold text-sky-700 underline';

/** Asked before 🆕 clears a course that isn't saved: save it first, drop it, or keep building. */
export function NewCourseDialog() {
  const { game, store } = useGame();
  const open = useUi((s) => s.newCourseOpen);
  const [name, setName] = useState('');
  if (!open) return null;
  const close = () => {
    store.setState({ newCourseOpen: false });
  };
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-sky-900/30 p-4">
      <div
        role="dialog"
        aria-label="Start a new course?"
        className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl"
      >
        <h2 className="mb-2 font-display text-2xl font-extrabold text-sky-900">🆕 Start a new course?</h2>
        <p className="mb-3 text-slate-700">
          This course isn't saved. Save it first, so you can come back to it?
        </p>
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            game.saveCourse(name);
            setName('');
            game.newCourse();
          }}
        >
          <input
            aria-label="Name for this course"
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
        <div className="flex justify-between">
          <button type="button" className={LINK} onClick={close}>
            Keep building
          </button>
          <button
            type="button"
            className="text-sm font-bold text-red-700 underline"
            onClick={() => {
              game.newCourse();
            }}
          >
            Start new without saving
          </button>
        </div>
      </div>
    </div>
  );
}
