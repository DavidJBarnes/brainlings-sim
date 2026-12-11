import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Arena } from '../scene/Arena';
import { Brainling } from '../scene/Brainling';
import { lerpPose, toThree } from '../scene/coords';
import { GameContext, type GameHandle } from '../scene/GameContext';
import { Objects } from '../scene/Objects';
import { FOLLOW_ZOOM, cameraPosition, fitDistance } from '../scene/view';
import type { Racer, RaceView } from './api';
import { RaceRunner } from './runner';
import { LookSchema } from '../storage/brainlingFile';

/** How long both finished Brainlings stay on screen before the result. */
export const END_PAUSE_MS = 1500;
/** After the first Brainling finishes, how long the other has to finish too before the result
 *  shows (#221): kids shouldn't wait out the clock. The server's official result is the full run,
 *  so a later finish still shows its real time in the result. */
export const LAST_CHANCE_MS = 5000;
/** If a race somehow never ends on this tablet, the result shows this long after its time limit. */
const GRACE_MS = 3000;

/** The game-shaped handle the arena drawing reads: the runner's frames and store. */
function raceHandle(runner: RaceRunner): GameHandle {
  // The drawing only reads `game.prev/curr/alpha` (plus Build-only calls the runner ignores) and
  // the store; nothing else of a real game is touched in a race.
  return { game: runner, store: runner.store } as unknown as GameHandle;
}

/** Runs the race to "now" every frame and follows the Brainling. */
function RaceRig({ runner, start, clock }: { runner: RaceRunner; start: number; clock: () => number }) {
  const { camera, size } = useThree();
  useFrame(() => {
    runner.advanceTo(clock() - start);
    const pose = lerpPose(runner.prev.brainling, runner.curr.brainling, runner.alpha);
    const [x, z] = toThree(pose.x, pose.z);
    const dist = fitDistance(size.width / Math.max(size.height, 1)) * FOLLOW_ZOOM;
    camera.position.set(...cameraPosition(x, z, dist, runner.store.getState().view));
    camera.lookAt(x, 0, z);
  });
  return null;
}

/** One racer's arena: lights, the course, and their Brainling racing on it. */
export function RaceWorld({
  runner,
  start,
  clock,
}: {
  runner: RaceRunner;
  start: number;
  clock: () => number;
}) {
  return (
    <GameContext.Provider value={raceHandle(runner)}>
      <RaceRig runner={runner} start={start} clock={clock} />
      <color attach="background" args={['#bfe8ff']} />
      <ambientLight intensity={0.8} />
      <directionalLight position={[8, 18, 10]} intensity={1.5} />
      <Arena />
      <Objects />
      <Brainling />
    </GameContext.Provider>
  );
}

/** A racer's runner, or null when their race can't be played here (e.g. its copy was pruned). */
function makeRunner(view: RaceView, r: Racer): RaceRunner | null {
  if (!view.course || !r.brain) return null;
  try {
    const look = LookSchema.parse({ body: r.brainling_body, eyes: r.brainling_eyes, hat: r.brainling_hat });
    return new RaceRunner(
      view.course.world,
      r.brain,
      view.seed,
      view.limit_ticks,
      r.brainling_colour ?? r.colour,
      look,
    );
  } catch {
    return null;
  }
}

function seconds(ticks: number): string {
  return `${(ticks / 10).toFixed(1)} s`;
}

/** The race on this tablet: two arenas side by side, the kid's own Brainling on the left (#169);
 *  or one, full-screen, for a time trial (#236).
 *  Nobody steers: both Brainlings race on their own, in step with the shared start. Calls `onDone`
 *  with the race's id a moment after both have finished. `now` re-renders it (for the timers). */
export function RaceScreen({
  view,
  start,
  me,
  now,
  clock = Date.now,
  onDone,
}: {
  view: RaceView;
  start: number;
  me: string | undefined;
  now: number;
  clock?: () => number;
  onDone: (id: string) => void;
}) {
  // The kid's own racer first (left).
  const racers = useMemo(
    () => (view.racers[1]?.profile === me ? [...view.racers].reverse() : view.racers),
    [view, me],
  );
  const runners = useMemo(() => racers.map((r) => makeRunner(view, r)), [view, racers]);
  useEffect(
    () => () => {
      for (const r of runners) r?.dispose();
    },
    [runners],
  );
  // Up to date on every redraw too (not only on 3D frames), so the timers show the race's own time.
  for (const r of runners) r?.advanceTo(clock() - start);
  // The first to finish, if anyone has: their side and race time in ticks.
  const leader = runners.reduce<{ side: number; ticks: number } | null>((best, r, side) => {
    const o = r?.outcome;
    return o?.complete && (!best || o.ticks < best.ticks) ? { side, ticks: o.ticks } : best;
  }, null);
  const lastChanceLeft = leader ? start + leader.ticks * 100 + LAST_CHANCE_MS - now : Infinity;
  const allDone = runners.every((r) => !r || r.done);
  const finished = allDone || lastChanceLeft <= 0 || now - start > view.limit_ticks * 100 + GRACE_MS;
  const winner = leader ? racers[leader.side] : undefined;
  const reported = useRef(false);
  useEffect(() => {
    if (!finished || reported.current) return;
    reported.current = true;
    const t = setTimeout(() => {
      onDone(view.id);
    }, END_PAUSE_MS);
    return () => {
      clearTimeout(t);
      reported.current = false;
    };
  }, [finished, onDone, view.id]);

  return (
    <div
      role="region"
      aria-label="Race"
      className={`fixed inset-0 z-40 grid gap-1 bg-sky-900 ${racers.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}
    >
      {winner && !allDone && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 bottom-6 z-10 mx-auto w-fit rounded-3xl bg-white/90 px-6 py-3 text-center text-2xl font-extrabold text-sky-900 shadow-lg"
        >
          🏁 {winner.name}'s {winner.brainling ?? 'Brainling'} finished!{' '}
          <span aria-label="seconds left">{Math.max(0, Math.ceil(lastChanceLeft / 1000))}</span>
        </div>
      )}
      {racers.map((r, i) => {
        const runner = runners[i] ?? null;
        let status = '';
        if (runner?.outcome.complete) status = `🏁 ${seconds(runner.outcome.ticks)}`;
        else if (runner?.done) status = runner.outcome.trapped ? '😵 Stuck' : '⏰ Time!';
        else if (runner) status = `⏱️ ${seconds(runner.ticks)}`;
        return (
          <section
            key={r.side}
            aria-label={`${r.name}'s race`}
            className="relative overflow-hidden bg-sky-200"
          >
            {runner && (
              <Canvas dpr={[1, 2]} camera={{ fov: 45, near: 0.1, far: 200 }} className="absolute inset-0">
                <RaceWorld runner={runner} start={start} clock={clock} />
              </Canvas>
            )}
            <div
              className="absolute left-2 right-2 top-2 flex items-center justify-between rounded-2xl px-3 py-1 font-extrabold text-white shadow"
              style={{ backgroundColor: r.colour }}
            >
              <span>
                {r.name}'s {r.brainling ?? 'Brainling'}
              </span>
              <span aria-label={`${r.name}'s time`}>{status}</span>
            </div>
          </section>
        );
      })}
    </div>
  );
}
