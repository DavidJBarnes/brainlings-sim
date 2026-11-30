import { useState } from 'react';
import { EVENT_TYPES, summarize } from '../log/events';
import { useGame, useUi } from '../scene/GameContext';
import { downloadText } from './download';

/** Hidden parent panel: session summary, log export and clear. */
export function ParentPanel() {
  const { store, log, reset } = useGame();
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const open = useUi((s) => s.parentOpen);
  const slots = useUi((s) => s.slots);
  const [, setVersion] = useState(0);
  if (!open) return null;
  const summary = summarize(log.all());
  return (
    <div
      role="dialog"
      aria-label="Parent panel"
      className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="max-h-full w-full max-w-lg overflow-auto rounded-2xl bg-white p-4 text-sm">
        <h2 className="mb-2 text-lg font-bold">Playtest summary</h2>
        <p className="mb-2">
          Tricks taught: <strong data-testid="tricks">{summary.tricks}</strong>
        </p>
        <ul className="mb-2">
          {Object.entries(summary.tricksPerSlot).map(([slot, n]) => (
            <li key={slot}>
              {slots[Number(slot)]?.name ?? `Slot ${slot}`}: {n}
            </li>
          ))}
        </ul>
        <table className="mb-3 w-full">
          <tbody>
            {EVENT_TYPES.map((t) => (
              <tr key={t}>
                <td>{t}</td>
                <td className="text-right">{summary.counts[t]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded bg-sky-600 px-3 py-1 text-white"
            onClick={() => {
              downloadText(`brainlings-log-${new Date().toISOString().slice(0, 10)}.json`, log.toJSON());
            }}
          >
            Export log
          </button>
          <button
            type="button"
            className="rounded bg-red-600 px-3 py-1 text-white"
            onClick={() => {
              log.clear();
              setVersion((v) => v + 1);
            }}
          >
            Clear log
          </button>
          <button
            type="button"
            className="rounded bg-red-900 px-3 py-1 text-white"
            onClick={() => {
              setConfirmReset(true);
            }}
          >
            Reset everything
          </button>
          <button
            type="button"
            className="ml-auto rounded bg-gray-200 px-3 py-1"
            onClick={() => {
              store.setState({ parentOpen: false });
            }}
          >
            Close
          </button>
        </div>
        {confirmReset && (
          <div role="alertdialog" aria-label="Reset everything?" className="mt-3 rounded-xl bg-red-50 p-3">
            <p className="mb-2 font-bold text-red-800">
              Delete all Brainlings, their brains and training, the world, settings and this log? This cannot
              be undone.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={resetting}
                className="rounded bg-red-600 px-3 py-1 text-white disabled:opacity-50"
                onClick={() => {
                  setResetting(true);
                  void reset();
                }}
              >
                Yes, reset
              </button>
              <button
                type="button"
                className="rounded bg-gray-200 px-3 py-1"
                onClick={() => {
                  setConfirmReset(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
