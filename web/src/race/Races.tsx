import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount } from '../account/Gate';
import { useGame, useUi } from '../scene/GameContext';
import { IconButton } from '../ui/IconButton';
import { suggestedIqText } from '../ui/CoursePanel';
import { RaceScreen } from './RaceScreen';
import {
  NO_BRAINLING,
  useRaceBackend,
  type RaceRecord,
  type Notice,
  type Place,
  type RaceSummary,
  type RaceView,
  type Sibling,
  type Trial,
} from './api';

/** How often a tablet asks the server what race it's in. */
export const POLL_MS = 2000;
/** How often the countdown redraws. */
const TICK_MS = 100;
/** The countdown shows 3, 2, 1 over its last this many ms (before: "Get ready"). */
const COUNT_MS = 3000;
/** How long "Go!" shows over the start of the race. */
export const GO_MS = 1000;

/** Picking a race: who against (or the clock, for a time trial: `opponent` null), then a course. */
type Picking = null | { step: 'who' } | { step: 'course'; opponent: Sibling | null };

/** How long the time trial's countdown lasts. */
export const TRIAL_COUNTDOWN_MS = 3000;

/** A time trial played back like a one-Brainling race (#236). */
function trialView(t: Trial, id: string, kid: { id: string; name: string; colour: string }): RaceView {
  return {
    id,
    status: 'racing',
    seed: t.seed,
    limit_ticks: t.limit_ticks,
    course: t.course,
    course_name: t.course.name,
    racers: [
      {
        side: 0,
        profile: kid.id,
        name: kid.name,
        colour: kid.colour,
        brainling: t.runner.name,
        brainling_colour: t.runner.colour,
        brainling_body: t.runner.body,
        brainling_eyes: t.runner.eyes,
        brainling_hat: t.runner.hat,
        brain: t.brain,
        outcome: t.outcome,
      },
    ],
    winner: null,
    starts_in_ms: TRIAL_COUNTDOWN_MS,
  };
}

/** A time in seconds, as kids see it. */
function secs(ticks: number): string {
  return `${(ticks / 10).toFixed(1)} s`;
}

/** What a time trial's result says (#236). */
export function trialText(t: Trial): string {
  if (!t.outcome.complete) return `😅 ${t.runner.name} didn't make it this time!`;
  return t.family_best ? '🏆 New family best!' : `⏱️ ${t.runner.name}: ${secs(t.outcome.ticks)}`;
}

interface Races {
  /** Other kids to race. */
  siblings: Sibling[];
  /** A kid is playing with the race server (the Race button shows: a time trial needs no one else). */
  signedIn: boolean;
  /** The kid's races and wins (null until known). */
  record: RaceRecord | null;
  pick: () => void;
}

const RacesContext = createContext<Races | null>(null);

/** A kid's initial in their colour: how the race screens show who's who. */
function Face({ name, colour, big = false }: { name: string; colour: string; big?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-flex items-center justify-center rounded-full font-extrabold text-white shadow ${big ? 'h-16 w-16 text-3xl' : 'h-10 w-10 text-xl'}`}
      style={{ backgroundColor: colour }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function Card({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-sky-900/30 p-4">
      <div
        role="dialog"
        aria-label={label}
        className="pointer-events-auto w-full max-w-sm rounded-3xl bg-white/95 p-5 text-center shadow-2xl ring-4 ring-amber-300"
      >
        {children}
      </div>
    </div>
  );
}

const BIG = 'w-full rounded-2xl px-4 py-3 text-lg font-extrabold shadow active:scale-95';

/** Who won, in words, from the server's official result. */
export function resultText(race: RaceView): { title: string; lines: string[] } {
  const who = (side: number) => {
    const r = race.racers[side];
    return r ? `${r.name}'s ${r.brainling ?? 'Brainling'}` : '';
  };
  const lines = race.racers.map((r, side) => {
    const o = r.outcome;
    return `${who(side)}: ${o?.complete ? `${(o.ticks / 10).toFixed(1)} s` : "didn't make it"}`;
  });
  if (race.winner === 0 || race.winner === 1) return { title: `🏆 ${who(race.winner)} wins!`, lines };
  const anyDone = race.racers.some((r) => r.outcome?.complete);
  return { title: anyDone ? "🤝 It's a tie!" : '🤝 Neither made it this time!', lines };
}

/** Races between kids in the family (#168): the 🏁 Race button, picking a sibling and a course,
 *  waiting for them, the "wants to race you!" pop-up, and the countdown both tablets show at the
 *  same moment. The server is the one source of truth: each tablet asks it every couple of seconds
 *  what race it's in. */
export function RaceProvider({ children }: { children: ReactNode }) {
  const backend = useRaceBackend();
  const account = useAccount();
  const me = account?.profile.id;
  const courses = useUi((s) => s.courses);
  const handle = useGame();
  const [siblings, setSiblings] = useState<Sibling[]>([]);
  const [picking, setPicking] = useState<Picking>(null);
  const [current, setCurrent] = useState<RaceSummary | null>(null);
  const [race, setRace] = useState<{ view: RaceView; start: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [problem, setProblem] = useState<string | null>(null);
  // The race this tablet has watched to the end (then its result shows).
  const [ended, setEnded] = useState<string | null>(null);
  const [record, setRecord] = useState<RaceRecord | null>(null);
  // The time trial being played back, and its result (#236).
  const [trial, setTrial] = useState<{ view: RaceView; result: Trial; start: number } | null>(null);
  const trials = useRef(0);
  // "Ava beat your time!" (#243): the latest, until the kid answers it.
  const [notices, setNotices] = useState<Notice[]>([]);
  // Races this tablet is done with (answered, cancelled, or watched to the end).
  const done = useRef(new Set<string>());

  useEffect(() => {
    if (!backend || !me) return;
    let live = true;
    void backend.siblings(me).then((s) => {
      if (live && s) setSiblings(s);
    });
    return () => {
      live = false;
    };
  }, [backend, me]);

  // Bumped by every action on this tablet (#203): an answer to a request sent before it is out of
  // date (e.g. the finished race, after Rematch made a new challenge) and is ignored.
  const generation = useRef(0);

  const show = useCallback((view: RaceView) => {
    generation.current += 1;
    setRace({ view, start: Date.now() + (view.starts_in_ms ?? 0) });
  }, []);

  const refresh = useCallback(async () => {
    if (!backend) return;
    const asked = generation.current;
    const c = await backend.current();
    if (c === undefined || asked !== generation.current) return; // couldn't ask, or out of date
    const fresh = c && !done.current.has(c.id) ? c : null;
    setCurrent(fresh);
    if (fresh?.status === 'racing') {
      const view = await backend.race(fresh.id);
      if (view && asked === generation.current)
        setRace((r) => (r?.view.id === view.id ? r : { view, start: Date.now() + (view.starts_in_ms ?? 0) }));
    }
  }, [backend]);

  useEffect(() => {
    if (!backend || !me) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const loop = () => {
      void refresh().finally(() => {
        if (live) timer = setTimeout(loop, POLL_MS);
      });
    };
    loop();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [backend, me, refresh]);

  // The countdown's clock.
  useEffect(() => {
    if (!race && !trial) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    setNow(Date.now());
    return () => {
      clearInterval(id);
    };
  }, [race, trial]);

  // Cheering when a race ends (a time trial: when it's a new family best).
  useEffect(() => {
    if (ended && (trial?.view.id !== ended || trial.result.family_best)) handle.sfx?.play('goal-complete');
  }, [ended, handle, trial]);

  // The kid's trophies: when they start playing, and after each race.
  useEffect(() => {
    if (!backend || !me) return;
    let live = true;
    void backend.record().then((r) => {
      if (live && r) setRecord(r);
    });
    return () => {
      live = false;
    };
  }, [backend, me, ended]);

  // Beaten times: when they start playing, and after each race or time trial.
  useEffect(() => {
    if (!backend || !me) return;
    let live = true;
    void backend.notices().then((n) => {
      if (live && n) setNotices(n);
    });
    return () => {
      live = false;
    };
  }, [backend, me, ended]);

  /** Runs a time trial on course `course` (its id on the server, or null when it couldn't get there). */
  const startTrial = (course: Promise<string | null>) => {
    if (!backend) return;
    void course
      .then((c) => (c ? backend.trial(c) : null))
      .then((t) => {
        if (t === NO_BRAINLING) setProblem('You need a Brainling to race!');
        else if (!t || !account) setProblem("Couldn't start the time trial. Try again!");
        else {
          trials.current += 1;
          const view = trialView(t, `trial-${String(trials.current)}`, account.profile);
          setTrial({ view, result: t, start: Date.now() + TRIAL_COUNTDOWN_MS });
        }
      });
  };

  /** The kid has answered a notice: it (and any others on that course) won't show again. */
  const answer = (n: Notice) => {
    setNotices((all) => all.filter((x) => x.course !== n.course));
    void backend?.seen(n.course);
  };

  const finish = (id: string) => {
    generation.current += 1;
    done.current.add(id);
    setCurrent(null);
    setRace(null);
  };

  const value: Races = {
    siblings: backend ? siblings : [],
    signedIn: Boolean(backend && me),
    record: backend ? record : null,
    pick: () => {
      setProblem(null);
      // Without a brother or sister, it can only be a time trial.
      setPicking(siblings.length === 0 ? { step: 'course', opponent: null } : { step: 'who' });
    },
  };

  let overlay: ReactNode = null;
  if (backend && trial) {
    const { view, result } = trial;
    const left = trial.start - now;
    if (left > 0) {
      overlay = (
        <Card label="Time trial countdown">
          <h2 className="font-display text-2xl font-extrabold text-sky-900">⏱️ {view.course_name}</h2>
          <p aria-live="polite" className="text-6xl font-extrabold text-amber-500">
            {Math.ceil(left / 1000)}
          </p>
        </Card>
      );
    } else if (ended !== view.id) {
      overlay = <RaceScreen view={view} start={trial.start} me={me} now={now} onDone={setEnded} />;
    } else {
      overlay = (
        <Card label="Time trial result">
          <h2 className="font-display text-2xl font-extrabold text-sky-900">{trialText(result)}</h2>
          {result.outcome.complete && result.family_best && (
            <p className="font-bold text-slate-700">
              {result.runner.name}: {secs(result.outcome.ticks)}
            </p>
          )}
          <Board places={result.board} />
          {!result.family_best && (
            <p className="my-2 text-slate-700">Teach {result.runner.name} more, then try again!</p>
          )}
          <button
            type="button"
            className={`${BIG} mt-2 bg-slate-200 text-slate-800`}
            onClick={() => {
              setTrial(null);
            }}
          >
            👍 OK
          </button>
        </Card>
      );
    }
  } else if (backend && race) {
    const { view } = race;
    const left = race.start - now;
    const [a, b] = view.racers;
    if (left > 0) {
      const big = left > COUNT_MS ? null : String(Math.ceil(left / 1000));
      overlay = (
        <Card label="Race countdown">
          <h2 className="font-display text-2xl font-extrabold text-sky-900">🏁 {view.course_name}</h2>
          <div className="my-3 flex items-center justify-center gap-4">
            {a && <Face name={a.name} colour={a.colour} big />}
            <span className="text-2xl font-extrabold text-slate-500">vs</span>
            {b && <Face name={b.name} colour={b.colour} big />}
          </div>
          <p aria-live="polite" className="text-6xl font-extrabold text-amber-500">
            {big ?? 'Get ready…'}
          </p>
        </Card>
      );
    } else if (ended !== view.id) {
      overlay = (
        <>
          <RaceScreen view={view} start={race.start} me={me} now={now} onDone={setEnded} />
          {left > -GO_MS && (
            <p
              aria-live="polite"
              className="pointer-events-none fixed inset-x-0 top-1/3 z-50 text-center text-8xl font-extrabold text-amber-400 drop-shadow-lg"
            >
              Go!
            </p>
          )}
        </>
      );
    } else {
      const result = resultText(view);
      overlay = (
        <Card label="Race result">
          <h2 className="font-display text-2xl font-extrabold text-sky-900">{result.title}</h2>
          <ul className="my-3 space-y-1 font-bold text-slate-700">
            {result.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <div className="flex gap-3">
            <button
              type="button"
              className={`${BIG} bg-amber-400 text-amber-950`}
              onClick={() => {
                finish(view.id);
                // Same opponent, same course (#184). If they asked first, this starts it.
                void backend.rematch(view.id).then((r) => {
                  if (r === NO_BRAINLING) setProblem('You need a Brainling to race!');
                  else if (!r) setProblem("Couldn't ask for a rematch. Try again!");
                  else if (r.started) {
                    void backend.race(r.id).then((v) => {
                      if (v) show(v);
                    });
                  } else void refresh();
                });
              }}
            >
              🔁 Rematch
            </button>
            <button
              type="button"
              className={`${BIG} bg-slate-200 text-slate-800`}
              onClick={() => {
                finish(view.id);
              }}
            >
              👍 OK
            </button>
          </div>
        </Card>
      );
    }
  } else if (backend && current?.status === 'waiting' && current.mine) {
    overlay = (
      <Card label="Waiting">
        <Face name={current.opponent} colour={current.opponent_colour} big />
        <h2 className="mt-2 font-display text-2xl font-extrabold text-sky-900">
          Waiting for {current.opponent}…
        </h2>
        <p className="my-2 text-slate-700">🏁 {current.course}</p>
        <button
          type="button"
          className={`${BIG} bg-slate-200 text-slate-800`}
          onClick={() => {
            finish(current.id);
            void backend.decline(current.id);
          }}
        >
          Cancel
        </button>
      </Card>
    );
  } else if (backend && current?.status === 'waiting') {
    overlay = (
      <Card label="Race challenge">
        <Face name={current.challenger} colour={current.challenger_colour} big />
        <h2 className="mt-2 font-display text-2xl font-extrabold text-sky-900">
          {current.challenger} wants to race you on {current.course}!
        </h2>
        {problem && (
          <p role="alert" className="mt-2 font-bold text-red-700">
            {problem}
          </p>
        )}
        <div className="mt-4 flex gap-3">
          <button
            type="button"
            className={`${BIG} bg-amber-400 text-amber-950`}
            onClick={() => {
              void backend.accept(current.id).then((r) => {
                if (r === NO_BRAINLING) setProblem('You need a Brainling to race!');
                else if (r) {
                  setProblem(null);
                  show(r);
                } else setProblem("Couldn't start the race. Try again!");
              });
            }}
          >
            🏁 Race!
          </button>
          <button
            type="button"
            className={`${BIG} bg-slate-200 text-slate-800`}
            onClick={() => {
              finish(current.id);
              void backend.decline(current.id);
            }}
          >
            Not now
          </button>
        </div>
      </Card>
    );
  } else if (backend && picking) {
    const library = courses;
    overlay = (
      <Card label={picking.step === 'who' ? 'Who do you want to race?' : 'Pick a race course'}>
        {picking.step === 'who' ? (
          <>
            <h2 className="mb-3 font-display text-2xl font-extrabold text-sky-900">
              🏁 Who do you want to race?
            </h2>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                className="flex flex-col items-center gap-1 rounded-2xl bg-amber-50 p-3 font-extrabold text-amber-900 shadow active:scale-95"
                onClick={() => {
                  setPicking({ step: 'course', opponent: null });
                }}
              >
                <span
                  aria-hidden
                  className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-amber-300 text-3xl shadow"
                >
                  ⏱️
                </span>
                Time trial
              </button>
              {siblings.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="flex flex-col items-center gap-1 rounded-2xl bg-sky-50 p-3 font-extrabold text-sky-900 shadow active:scale-95"
                  onClick={() => {
                    setPicking({ step: 'course', opponent: s });
                  }}
                >
                  <Face name={s.name} colour={s.colour} big />
                  {s.name}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <h2 className="mb-3 font-display text-2xl font-extrabold text-sky-900">
              {picking.opponent ? `🏁 Race ${picking.opponent.name} on…` : '⏱️ Time trial on…'}
            </h2>
            {library.length === 0 ? (
              <p className="my-3 text-slate-700">No courses yet! Save a course first.</p>
            ) : (
              <div className="flex max-h-[50vh] touch-pan-y flex-col gap-2 overflow-y-auto overscroll-contain">
                {library.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`${BIG} bg-sky-100 text-sky-900`}
                    onClick={() => {
                      const opponent = picking.opponent;
                      setPicking(null);
                      // A course saved a moment ago may still be on its way to the server.
                      const onServer = handle.courseOnServer?.(c.id) ?? Promise.resolve(c.id);
                      if (!opponent) {
                        startTrial(onServer);
                        return;
                      }
                      void onServer
                        .then((course) => (course ? backend.challenge(opponent.id, course) : null))
                        .then((id) => {
                          if (id) void refresh();
                          else setProblem("Couldn't send the challenge. Try again!");
                        });
                    }}
                  >
                    {c.name}
                    {suggestedIqText(c) && <span className="ml-2 text-sky-700">{suggestedIqText(c)}</span>}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <button
          type="button"
          className={`${BIG} mt-3 bg-slate-200 text-slate-800`}
          onClick={() => {
            setPicking(null);
          }}
        >
          Close
        </button>
      </Card>
    );
  } else if (backend && problem) {
    overlay = (
      <Card label="Race problem">
        <p role="alert" className="font-bold text-red-700">
          {problem}
        </p>
        <button
          type="button"
          className={`${BIG} mt-3 bg-slate-200 text-slate-800`}
          onClick={() => {
            setProblem(null);
          }}
        >
          OK
        </button>
      </Card>
    );
  } else if (backend && notices[0]) {
    const n = notices[0];
    overlay = (
      <Card label="Beaten time">
        <Face name={n.by} colour={n.by_colour} big />
        <h2 className="mt-2 font-display text-2xl font-extrabold text-sky-900">
          📣 {n.by}'s {n.brainling} beat your time on {n.course_name}!
        </h2>
        <p className="my-2 text-lg font-bold text-slate-700">⏱️ {secs(n.ticks)}</p>
        <div className="mt-3 flex gap-3">
          <button
            type="button"
            className={`${BIG} bg-amber-400 text-amber-950`}
            onClick={() => {
              answer(n);
              startTrial(Promise.resolve(n.course));
            }}
          >
            ⏱️ Try again
          </button>
          <button
            type="button"
            className={`${BIG} bg-slate-200 text-slate-800`}
            onClick={() => {
              answer(n);
            }}
          >
            Later
          </button>
        </div>
      </Card>
    );
  }

  return (
    <RacesContext.Provider value={value}>
      {children}
      {overlay}
    </RacesContext.Provider>
  );
}

/** A course's family board (#236): each Brainling's best finish, fastest first; the kid's own in
 *  bold. */
function Board({ places }: { places: Place[] }) {
  if (places.length === 0) return null;
  return (
    <ol aria-label="Family best times" className="my-3 space-y-1 text-left">
      {places.map((p, i) => (
        <li
          key={`${p.brainling}-${p.kid}`}
          className={`flex items-center gap-2 rounded-xl px-2 py-1 ${p.mine ? 'bg-amber-100 font-extrabold' : 'font-bold'} text-slate-700`}
        >
          <span className="w-6 text-center">{['🥇', '🥈', '🥉'][i] ?? String(i + 1)}</span>
          <span
            aria-hidden
            className="h-4 w-4 rounded-full"
            style={{ backgroundColor: p.brainling_colour }}
          />
          <span className="flex-1">
            {p.brainling} <span className="font-normal text-slate-500">({p.kid})</span>
          </span>
          <span>{secs(p.ticks)}</span>
        </li>
      ))}
    </ol>
  );
}

/** The kid's race wins (#184): 🏆 N once they've won a race (never a sad 🏆 0). */
export function TrophyBadge() {
  const record = useContext(RacesContext)?.record;
  if (!record?.wins) return null;
  return (
    <span
      role="img"
      aria-label={`${String(record.wins)} race ${record.wins === 1 ? 'win' : 'wins'}`}
      className="absolute -bottom-2 -right-4 whitespace-nowrap rounded-full bg-violet-500 px-1 text-xs font-extrabold text-white shadow ring-2 ring-white"
    >
      🏆{record.wins}
    </span>
  );
}

/** 🏁 Race: for a kid with a brother or sister in the family. */
export function RaceButton() {
  const races = useContext(RacesContext);
  if (!races?.signedIn) return null;
  return (
    <IconButton
      label="Race"
      caption="Race"
      tip="Race a brother or sister, or the clock!"
      align="end"
      onClick={races.pick}
    >
      🏁
    </IconButton>
  );
}
