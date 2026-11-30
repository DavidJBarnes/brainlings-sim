import { useState } from 'react';
import { COLORS, MAX_NAME, exportFileName, importSlot, type Slot } from '../storage/brainlingFile';
import { useGame, useUi } from '../scene/GameContext';
import { downloadText } from './download';
import { Tip } from './Tip';

/** Shown when a file parses but its brain or training data don't fit this version. */
export const OLD_FILE = 'This Brainling is from an older version and can’t be used here.';

/** Form for creating a new Brainling in an empty slot. */
function CreateForm({ index }: { index: number }) {
  const { game } = useGame();
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(COLORS[index % COLORS.length] ?? COLORS[0]);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) game.createSlot(index, name.trim(), color);
      }}
    >
      <input
        aria-label={`Name for slot ${index + 1}`}
        className="rounded-xl border-2 border-sky-300 px-3 py-2 text-lg"
        maxLength={MAX_NAME}
        placeholder="Name"
        value={name}
        onChange={(e) => {
          setName(e.target.value.slice(0, MAX_NAME));
        }}
      />
      <div className="flex gap-1" role="radiogroup" aria-label="Color">
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === color}
            aria-label={c}
            className={`h-8 w-8 rounded-full border-4 ${c === color ? 'border-sky-900' : 'border-white'}`}
            style={{ background: c }}
            onClick={() => {
              setColor(c);
            }}
          />
        ))}
      </div>
      <Tip text="Hatch a new Brainling with this name and color" side="top">
        <button
          type="submit"
          className="w-full rounded-xl bg-sky-500 py-2 text-xl font-bold text-white"
          aria-label="Hatch"
        >
          🥚 ✨
        </button>
      </Tip>
    </form>
  );
}

/** One slot card: switch, export, import. */
function SlotCard({ index, slot, active }: { index: number; slot: Slot | null; active: boolean }) {
  const { game } = useGame();
  const [pending, setPending] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File) => {
    const result = importSlot(await file.text());
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    if (slot) setPending(result.slot);
    else if (!game.importSlot(index, result.slot)) setError(OLD_FILE);
  };

  return (
    <div
      data-testid={`slot-${index}`}
      className={`flex flex-col gap-2 rounded-2xl bg-white p-3 shadow ${active ? 'ring-4 ring-amber-400' : ''}`}
    >
      {slot ? (
        <button
          type="button"
          className="flex items-center gap-2 text-left"
          aria-label={`Play with ${slot.name}`}
          onClick={() => {
            game.switchSlot(index);
          }}
        >
          <span className="h-10 w-10 rounded-full" style={{ background: slot.color }} />
          <span className="font-display text-xl font-bold">{slot.name}</span>
          <span className="ml-auto text-sm font-bold text-amber-700" aria-label={`${slot.stars} stars`}>
            ⭐ {slot.stars}
          </span>
        </button>
      ) : (
        <CreateForm index={index} />
      )}
      <div className="flex gap-2">
        {slot && (
          <Tip text="Save this Brainling to a file">
            <button
              type="button"
              aria-label={`Export slot ${index + 1}`}
              className="rounded-xl bg-sky-100 px-3 py-1 text-2xl"
              onClick={() => {
                const text = game.exportSlot(index);
                if (text) downloadText(exportFileName(slot), text);
              }}
            >
              💾
            </button>
          </Tip>
        )}
        <Tip
          text={
            slot
              ? 'Load a Brainling file into this slot (replaces it)'
              : 'Load a Brainling file into this slot'
          }
        >
          <label className="cursor-pointer rounded-xl bg-sky-100 px-3 py-1 text-2xl">
            📂
            <input
              aria-label={`Import into slot ${index + 1}`}
              type="file"
              accept=".brainling,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void onFile(file);
              }}
            />
          </label>
        </Tip>
      </div>
      {error && <p className="text-sm font-bold text-red-600">{error}</p>}
      {pending && (
        <div role="alertdialog" aria-label="Replace?" className="flex items-center gap-2">
          <span>Replace {slot?.name}?</span>
          <button
            type="button"
            className="rounded-lg bg-red-500 px-2 py-1 text-white"
            onClick={() => {
              if (!game.importSlot(index, pending)) setError(OLD_FILE);
              setPending(null);
            }}
          >
            Yes
          </button>
          <button
            type="button"
            className="rounded-lg bg-gray-200 px-2 py-1"
            onClick={() => {
              setPending(null);
            }}
          >
            No
          </button>
        </div>
      )}
    </div>
  );
}

/** The slot picker: three Brainlings, each with its own name, color, brain and dataset. */
export function SlotPanel() {
  const { store } = useGame();
  const open = useUi((s) => s.slotsOpen);
  const slots = useUi((s) => s.slots);
  const active = useUi((s) => s.activeSlot);
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-label="Brainlings"
      className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-sky-900/40 p-4"
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-auto rounded-3xl bg-sky-50 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {slots.map((slot, i) => (
            <SlotCard key={i} index={i} slot={slot} active={i === active} />
          ))}
        </div>
        <button
          type="button"
          aria-label="Close"
          className="self-center rounded-xl bg-sky-500 px-6 py-2 text-2xl text-white"
          onClick={() => {
            store.setState({ slotsOpen: false });
          }}
        >
          ✖
        </button>
      </div>
    </div>
  );
}
