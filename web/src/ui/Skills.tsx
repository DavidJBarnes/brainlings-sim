import { useGame, useUi } from '../scene/GameContext';
import { SKILLS, skillStars, weakestSkill } from '../state/skills';

/** "Blip's skills" (#217): what the IQ test found it can do, skill by skill, as stars, and which
 *  skill to teach next. */
export function SkillsPanel() {
  const { store } = useGame();
  const open = useUi((s) => s.skillsOpen);
  const slot = useUi((s) => s.slots[s.activeSlot]);
  if (!open || !slot) return null;
  const close = () => {
    store.setState({ skillsOpen: false });
  };
  const tested = (slot.levelsRecent ?? []).length > 0;
  const stars = skillStars(slot.levelsRecent ?? []);
  const next = weakestSkill(stars);
  const nextSkill = next === null ? null : SKILLS[next];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-sky-900/30 p-4" onClick={close}>
      <div
        role="dialog"
        aria-label={`${slot.name}'s skills`}
        className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl ring-4 ring-sky-300"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <h2 className="mb-3 font-display text-2xl font-extrabold text-sky-900">
          🧠 {slot.name}'s skills{' '}
          {slot.iq !== undefined && <span className="text-sky-600">· IQ {slot.iq}</span>}
        </h2>
        {tested ? (
          <ul className="mb-3 flex flex-col gap-1">
            {SKILLS.map((s, i) => (
              <li
                key={s.name}
                aria-label={`${s.name}: ${String(stars[i])} of 3 stars`}
                className="flex items-center justify-between rounded-xl bg-sky-50 px-3 py-1 text-lg font-bold text-slate-800"
              >
                <span>
                  {s.pic} {s.name}
                </span>
                <span aria-hidden>{'⭐'.repeat(stars[i] ?? 0) + '☆'.repeat(3 - (stars[i] ?? 0))}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-slate-700">Teach {slot.name} something and its skills show up here!</p>
        )}
        {tested && (
          <p role="note" className="mb-3 rounded-xl bg-amber-100 p-2 font-bold text-amber-900">
            {nextSkill
              ? `Next: show ${slot.name} how to ${nextSkill.hint}! ${nextSkill.pic}`
              : `${slot.name} has every skill! 🏆`}
          </p>
        )}
        <button
          type="button"
          className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow active:scale-95"
          onClick={close}
        >
          👍 OK
        </button>
      </div>
    </div>
  );
}
