import { useEffect, useState } from 'react';
import { App } from './App';
import type { AppHandle, Env } from './bootstrap';
import { bootstrap } from './bootstrap';
import type { PlayFailure } from './cloud/backend';
import type { DebugHooks } from './scene/World3D';

/** What the page shows while the kid's things load, or why they couldn't. */
function Waiting({ why, onRetry }: { why: PlayFailure | null; onRetry: () => void }) {
  return (
    <main className="flex min-h-full items-center justify-center bg-sky-100 p-4 font-display">
      <section
        aria-label={why ? "Couldn't load" : 'Loading'}
        className="w-full max-w-md rounded-3xl bg-white/95 p-6 text-center shadow-2xl ring-4 ring-sky-200"
      >
        <h1 className="mb-3 text-3xl font-extrabold text-sky-900">🧠 Brainlings</h1>
        {why ? (
          <>
            <p role="alert" className="mb-4 font-bold text-red-700">
              Can't reach your Brainlings right now. Check the internet and try again.
            </p>
            <button
              type="button"
              className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-lg font-extrabold text-white shadow active:scale-95"
              onClick={onRetry}
            >
              🔄 Try again
            </button>
          </>
        ) : (
          <p className="text-lg font-bold text-sky-800">Fetching your Brainlings…</p>
        )}
      </section>
    </main>
  );
}

/** Loads the playing kid's things from their account, then runs the game; stops saving when the
 *  kid stops playing here. Render it once per kid (key it by profile). */
export function Playing({
  env,
  hooks,
  onReady,
}: {
  env: Env;
  hooks: DebugHooks;
  onReady?: (handle: AppHandle) => void;
}) {
  const [handle, setHandle] = useState<AppHandle | null>(null);
  const [why, setWhy] = useState<PlayFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let started: AppHandle | null = null;
    void bootstrap(env).then((r) => {
      if (!r.ok) {
        if (r.why === 'signed-out') env.reload();
        else if (live) setWhy(r.why);
        return;
      }
      if (!live) return;
      started = r.handle;
      r.handle.start();
      onReady?.(r.handle);
      setHandle(r.handle);
    });
    return () => {
      live = false;
      started?.dispose();
    };
  }, [env, attempt, onReady]);
  if (!handle) {
    return (
      <Waiting
        why={why}
        onRetry={() => {
          setWhy(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  return <App handle={handle} hooks={hooks} />;
}
