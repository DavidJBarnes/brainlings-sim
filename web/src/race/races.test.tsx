import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileSchema } from '../account/api';
import { AccountContext, type Account } from '../account/Gate';
import { makeHandle, withGame } from '../test/harness';
import { TopBar } from '../ui/TopBar';
import {
  NO_BRAINLING,
  RaceContext,
  type RaceBackend,
  type RaceRecord,
  type RaceSummary,
  type RaceView,
  type Rematch,
  type Notice,
  type Trial,
} from './api';
import { notice, summary, trial, view, racer } from './api.test';
import { GO_MS, POLL_MS, RaceProvider, TRIAL_COUNTDOWN_MS, resultText, trialText } from './Races';
import { END_PAUSE_MS } from './RaceScreen';

const account: Account = {
  // Through the schema, so fields added later get their defaults.
  profile: ProfileSchema.parse({ id: 'me', name: 'Leo', colour: '#ff4f6d' }),
  switchPlayer: vi.fn(),
  grownUp: false,
  toGrownUps: vi.fn(),
};

function fake(over: Partial<RaceBackend> = {}) {
  let now: RaceSummary | null | undefined = null;
  const backend = {
    siblings: vi.fn(() => Promise.resolve([{ id: 'p0', name: 'Ava', colour: '#3fa7ff' }])),
    challenge: vi.fn(() => Promise.resolve('r1' as string | null)),
    current: vi.fn(() => Promise.resolve(now)),
    accept: vi.fn(() => Promise.resolve(view as RaceView | typeof NO_BRAINLING | null)),
    decline: vi.fn(() => Promise.resolve(true)),
    race: vi.fn(() => Promise.resolve(view as RaceView | null)),
    rematch: vi.fn(() =>
      Promise.resolve({ id: 'r9', started: false } as Rematch | typeof NO_BRAINLING | null),
    ),
    record: vi.fn(() => Promise.resolve({ races: 0, wins: 0 } as RaceRecord | null)),
    trial: vi.fn(() => Promise.resolve(trial as Trial | typeof NO_BRAINLING | null)),
    notices: vi.fn(() => Promise.resolve([] as Notice[] | null)),
    seen: vi.fn(() => Promise.resolve(true)),
    ...over,
  };
  return {
    backend,
    set: (s: RaceSummary | null | undefined) => {
      now = s;
    },
  };
}

async function setup(
  backend: RaceBackend | null,
  courses = [{ id: 'c1', name: 'Ava maze', layout: '{}', savedAt: '' }],
) {
  const h = await makeHandle();
  h.store.setState({ courses });
  vi.useFakeTimers();
  const ui = (node: ReactNode) => (
    <RaceContext.Provider value={backend}>
      <AccountContext.Provider value={account}>
        {withGame(h, <RaceProvider>{node}</RaceProvider>)}
      </AccountContext.Provider>
    </RaceContext.Provider>
  );
  render(ui(<TopBar />));
  await flush();
  return h;
}

/** Lets pending promises (and React updates) settle. */
async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Races (#168)', () => {
  it('challenges a sibling on a course, waits, and can cancel', async () => {
    const f = fake();
    const h = await setup(f.backend);
    // Who: a sibling or the clock (#236); then the course, each with its suggested IQ (#189).
    h.store.setState({
      courses: [
        { id: 'c1', name: 'Ava maze', layout: '{}', savedAt: '', suggestedIq: 47, suggestedPlus: false },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Race' }));
    fireEvent.click(screen.getByRole('button', { name: 'Time trial' }));
    expect(screen.getByRole('dialog', { name: 'Pick a race course' }).textContent).toContain(
      'Time trial on…',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Race' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ava' }));
    expect(screen.getByRole('dialog', { name: 'Pick a race course' }).textContent).toContain('Race Ava on…');
    f.set({ ...summary, mine: true, opponent: 'Ava' });
    expect(screen.getByRole('button', { name: /^Ava maze/ }).textContent).toBe('Ava maze🧠 47');
    fireEvent.click(screen.getByRole('button', { name: /^Ava maze/ }));
    await flush();
    // The course's id on the server (it was saved to the account first).
    const [opponent, course] = vi.mocked(f.backend.challenge).mock.calls[0] ?? [];
    expect(opponent).toBe('p0');
    expect(course).not.toBe('c1');
    expect(screen.getByRole('dialog', { name: 'Waiting' }).textContent).toContain('Waiting for Ava…');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(f.backend.decline).toHaveBeenCalledWith('r1');
    expect(screen.queryByRole('dialog')).toBeNull();
    // The server still says waiting for a moment: this tablet is done with it.
    await wait(POLL_MS);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('picks who to race when there are several, and says when there are no courses', async () => {
    const f = fake({
      siblings: vi.fn(() =>
        Promise.resolve([
          { id: 'p0', name: 'Ava', colour: '#3fa7ff' },
          { id: 'p2', name: 'Mia', colour: '#00aa00' },
        ]),
      ),
    });
    await setup(f.backend, []);
    fireEvent.click(screen.getByRole('button', { name: 'Race' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mia' }));
    expect(screen.getByText('No courses yet! Save a course first.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("says when a challenge couldn't be sent, and hides Race with no siblings or server", async () => {
    const f = fake({ challenge: vi.fn(() => Promise.resolve(null)) });
    await setup(f.backend);
    fireEvent.click(screen.getByRole('button', { name: 'Race' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ava' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ava maze' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain("Couldn't send the challenge");
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('runs a time trial: counts down, plays it back, then shows the time and the family board (#236)', async () => {
    const f = fake({
      siblings: vi.fn(() => Promise.resolve(null)), // no brother or sister: only the clock
      trial: vi
        .fn<() => Promise<Trial | typeof NO_BRAINLING | null>>()
        .mockResolvedValueOnce(NO_BRAINLING)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...trial, family_best: false, board: [...trial.board].reverse() })
        .mockResolvedValue(trial),
    });
    const h = await setup(f.backend);
    const play = vi.spyOn(h.sfx, 'play');
    const start = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Race' }));
      expect(screen.getByRole('dialog', { name: 'Pick a race course' }).textContent).toContain(
        'Time trial on…',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Ava maze' }));
      await flush();
    };
    await start();
    expect(screen.getByRole('alert').textContent).toBe('You need a Brainling to race!');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await start();
    expect(screen.getByRole('alert').textContent).toContain("Couldn't start the time trial");
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    // Not a new best: the time, the board (the kid's own in bold), and a nudge to teach more.
    await start();
    expect(f.backend.trial).toHaveBeenLastCalledWith(expect.any(String));
    expect(screen.getByRole('dialog', { name: 'Time trial countdown' }).textContent).toContain('3');
    await wait(TRIAL_COUNTDOWN_MS);
    expect(screen.getByRole('region', { name: 'Race' })).toBeTruthy();
    expect(
      screen.getAllByRole('region').filter((r) => r.getAttribute('aria-label')?.endsWith("'s race")),
    ).toHaveLength(1);
    await wait(trial.limit_ticks * 100 + 5000);
    const result = screen.getByRole('dialog', { name: 'Time trial result' });
    expect(result.textContent).toContain('⏱️ Zip: 14.5 s');
    expect(result.textContent).toContain('Teach Zip more, then try again!');
    const board = screen.getByRole('list', { name: 'Family best times' });
    expect([...board.querySelectorAll('li')].map((l) => l.textContent)).toEqual([
      '🥇Blip (Ava)16.1 s',
      '🥈Zip (Leo)14.5 s',
    ]);
    expect(play).not.toHaveBeenCalledWith('goal-complete');
    fireEvent.click(screen.getByRole('button', { name: '👍 OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // A new family best: a cheer.
    await start();
    await wait(TRIAL_COUNTDOWN_MS);
    await wait(trial.limit_ticks * 100 + 5000);
    expect(screen.getByRole('dialog', { name: 'Time trial result' }).textContent).toContain(
      '🏆 New family best!Zip: 14.5 s',
    );
    expect(play).toHaveBeenCalledWith('goal-complete');
    fireEvent.click(screen.getByRole('button', { name: '👍 OK' }));
  });

  it('tells the kid when a sibling beat their time, and Try again runs a time trial there (#243)', async () => {
    const f = fake({
      notices: vi
        .fn<() => Promise<Notice[] | null>>()
        .mockResolvedValueOnce([notice, { ...notice, id: 'n2', course: 'srv-c2', course_name: 'Leo loop' }])
        .mockResolvedValue(null),
    });
    await setup(f.backend);
    const card = screen.getByRole('dialog', { name: 'Beaten time' });
    expect(card.textContent).toContain("📣 Ava's Blip beat your time on Ava maze!");
    expect(card.textContent).toContain('⏱️ 12.4 s');
    // Later: seen, and the next one shows.
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(f.backend.seen).toHaveBeenCalledWith('srv-c1');
    expect(screen.getByRole('dialog', { name: 'Beaten time' }).textContent).toContain('Leo loop');
    // Try again: seen, and a time trial on that course.
    fireEvent.click(screen.getByRole('button', { name: '⏱️ Try again' }));
    await flush();
    expect(f.backend.seen).toHaveBeenLastCalledWith('srv-c2');
    expect(f.backend.trial).toHaveBeenCalledWith('srv-c2');
    expect(screen.getByRole('dialog', { name: 'Time trial countdown' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Beaten time' })).toBeNull();
    await wait(TRIAL_COUNTDOWN_MS);
    await wait(trial.limit_ticks * 100 + 5000);
    fireEvent.click(screen.getByRole('button', { name: '👍 OK' }));
  });

  it("says when a Brainling didn't finish its time trial", () => {
    expect(trialText({ ...trial, outcome: { ...trial.outcome, complete: false } })).toBe(
      "😅 Zip didn't make it this time!",
    );
  });

  it('hides Race without a race server', async () => {
    await setup(null);
    expect(screen.queryByRole('button', { name: 'Race' })).toBeNull();
  });

  it('pops up a challenge; accepting counts down 3, 2, 1, Go! in step with the server, then shows who won', async () => {
    const f = fake({
      accept: vi
        .fn<() => Promise<RaceView | typeof NO_BRAINLING | null>>()
        .mockResolvedValueOnce(NO_BRAINLING)
        .mockResolvedValueOnce(null)
        .mockResolvedValue(view),
    });
    f.set(undefined); // the server can't be reached for a moment
    await setup(f.backend);
    f.set(summary);
    await wait(POLL_MS);
    const pop = screen.getByRole('dialog', { name: 'Race challenge' });
    expect(pop.textContent).toContain('Ava wants to race you on Ava maze!');
    fireEvent.click(screen.getByRole('button', { name: '🏁 Race!' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe('You need a Brainling to race!');
    fireEvent.click(screen.getByRole('button', { name: '🏁 Race!' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain("Couldn't start the race");
    fireEvent.click(screen.getByRole('button', { name: '🏁 Race!' }));
    await flush();
    const shown = () => screen.getByRole('dialog', { name: 'Race countdown' }).textContent;
    expect(shown()).toContain('Get ready…');
    expect(shown()).toContain('Ava maze');
    await wait(2100);
    expect(shown()).toContain('3');
    await wait(1000);
    expect(shown()).toContain('2');
    await wait(1000);
    expect(shown()).toContain('1');
    await wait(1000);
    // Go! over the race (#169), which can't be played back from this fake: straight to the result.
    expect(screen.getByRole('region', { name: 'Race' })).toBeTruthy();
    expect(screen.getByText('Go!')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Race countdown' })).toBeNull();
    // The server says racing now; this tablet already has the race.
    f.set({ ...summary, status: 'racing', starts_in_ms: 0 });
    await wait(GO_MS);
    expect(screen.queryByText('Go!')).toBeNull();
    await wait(END_PAUSE_MS);
    const result = screen.getByRole('dialog', { name: 'Race result' }).textContent;
    expect(result).toContain("🏆 Ava's Blip wins!");
    expect(result).toContain("Ava's Blip: 12.3 s");
    expect(result).toContain("Leo's Zip: didn't make it");
    expect(f.backend.race).not.toHaveBeenCalledWith('nope');
    fireEvent.click(screen.getByRole('button', { name: '👍 OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await wait(POLL_MS);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("the challenger's tablet picks the race up from the server, and Not now declines", async () => {
    const f = fake({
      race: vi
        .fn<() => Promise<RaceView | null>>()
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ ...view, starts_in_ms: 400 }),
    });
    f.set({ ...summary, status: 'racing', mine: true, starts_in_ms: 400 });
    await setup(f.backend);
    expect(screen.queryByRole('dialog', { name: 'Race countdown' })).toBeNull(); // the first fetch failed
    await wait(POLL_MS);
    expect(screen.getByRole('dialog', { name: 'Race countdown' }).textContent).toContain('1');
    await wait(POLL_MS); // later polls keep the same race
    await wait(END_PAUSE_MS);
    expect(vi.mocked(f.backend.race).mock.calls.length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getByRole('button', { name: '👍 OK' }));
    f.set({ ...summary, id: 'r2' });
    await wait(POLL_MS);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(f.backend.decline).toHaveBeenCalledWith('r2');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('words ties and races nobody finished', () => {
    const tie = resultText({
      ...view,
      winner: 2,
      racers: [racer(0, 'Ava', true, 50), racer(1, 'Leo', true, 50)],
    });
    expect(tie.title).toBe("🤝 It's a tie!");
    const none = resultText({
      ...view,
      winner: 2,
      racers: [racer(0, 'Ava', false, 300), { ...racer(1, 'Leo', false, 300), brainling: null }],
    });
    expect(none.title).toBe('🤝 Neither made it this time!');
    expect(none.lines[1]).toBe("Leo's Brainling: didn't make it");
  });

  it("shows the kid's race wins on their icon once they've raced", async () => {
    const f = fake({ record: vi.fn(() => Promise.resolve({ races: 3, wins: 1 })) });
    await setup(f.backend);
    expect(screen.getByRole('img', { name: '1 race win' }).textContent).toBe('🏆1');
  });

  it('shows no trophies before the first win, or when the record is unknown', async () => {
    await setup(fake({ record: vi.fn(() => Promise.resolve({ races: 2, wins: 0 })) }).backend);
    expect(screen.queryByRole('img', { name: /race win/ })).toBeNull();
    cleanup();
    await setup(fake({ record: vi.fn(() => Promise.resolve(null)) }).backend);
    expect(screen.queryByRole('img', { name: /race win/ })).toBeNull();
  });

  it('Rematch asks for the same race again, or starts the one the other kid asked for', async () => {
    const quick = { ...view, starts_in_ms: 0 };
    const f = fake({
      race: vi.fn(() => Promise.resolve(quick as RaceView | null)),
      record: vi.fn(() => Promise.resolve({ races: 2, wins: 2 })),
      rematch: vi
        .fn<() => Promise<Rematch | typeof NO_BRAINLING | null>>()
        .mockResolvedValueOnce({ id: 'r2', started: false })
        .mockResolvedValueOnce(NO_BRAINLING)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'r3', started: true }),
    });
    f.set({ ...summary, status: 'racing', starts_in_ms: 0 });
    await setup(f.backend);
    expect(screen.getByRole('img', { name: '2 race wins' })).toBeTruthy();
    const toResult = async () => {
      await wait(GO_MS + END_PAUSE_MS);
      expect(screen.getByRole('dialog', { name: 'Race result' })).toBeTruthy();
    };
    await toResult();
    // 1: a new challenge: the waiting screen.
    f.set({ ...summary, id: 'r2', mine: true });
    fireEvent.click(screen.getByRole('button', { name: '🔁 Rematch' }));
    await flush();
    expect(f.backend.rematch).toHaveBeenLastCalledWith('r1');
    expect(screen.getByRole('dialog', { name: 'Waiting' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // 2 and 3: no Brainling, or the server can't be reached.
    for (const [id, message] of [
      ['r4', 'You need a Brainling to race!'],
      ['r5', "Couldn't ask for a rematch"],
    ] as const) {
      vi.mocked(f.backend.race).mockResolvedValue({ ...quick, id });
      f.set({ ...summary, id, status: 'racing', starts_in_ms: 0 });
      await wait(POLL_MS);
      await toResult();
      fireEvent.click(screen.getByRole('button', { name: '🔁 Rematch' }));
      await flush();
      expect(screen.getByRole('alert').textContent).toContain(message);
      fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    }
    // 4: the other kid asked first: it starts right away.
    vi.mocked(f.backend.race).mockResolvedValue({ ...quick, id: 'r6' });
    f.set({ ...summary, id: 'r6', status: 'racing', starts_in_ms: 0 });
    await wait(POLL_MS);
    await toResult();
    vi.mocked(f.backend.race).mockResolvedValue({ ...quick, id: 'r3', starts_in_ms: 5000 });
    f.set(null);
    fireEvent.click(screen.getByRole('button', { name: '🔁 Rematch' }));
    await flush();
    expect(f.backend.race).toHaveBeenLastCalledWith('r3');
    expect(screen.getByRole('dialog', { name: 'Race countdown' })).toBeTruthy();
  });

  it("doesn't start a rematch it can't load", async () => {
    const f = fake({
      race: vi
        .fn<() => Promise<RaceView | null>>()
        .mockResolvedValueOnce({ ...view, starts_in_ms: 0 })
        .mockResolvedValue(null),
      rematch: vi.fn(() =>
        Promise.resolve({ id: 'r3', started: true } as Rematch | typeof NO_BRAINLING | null),
      ),
    });
    f.set({ ...summary, status: 'racing', starts_in_ms: 0 });
    await setup(f.backend);
    await wait(GO_MS + END_PAUSE_MS);
    f.set(null);
    fireEvent.click(screen.getByRole('button', { name: '🔁 Rematch' }));
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ignores an answer to a request sent before Rematch (#203)', async () => {
    const quick = { ...view, starts_in_ms: 0 };
    let staleAnswer: ((s: RaceSummary | null) => void) | null = null;
    const f = fake({
      race: vi.fn(() => Promise.resolve(quick as RaceView | null)),
      rematch: vi.fn(() =>
        Promise.resolve({ id: 'r2', started: false } as Rematch | typeof NO_BRAINLING | null),
      ),
    });
    f.set({ ...summary, status: 'racing', starts_in_ms: 0 });
    await setup(f.backend);
    await wait(GO_MS + END_PAUSE_MS);
    expect(screen.getByRole('dialog', { name: 'Race result' })).toBeTruthy();
    // A poll is on its way (it will say: the finished race) when Leo taps Rematch.
    vi.mocked(f.backend.current).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          staleAnswer = resolve;
        }),
    );
    await wait(POLL_MS);
    f.set({ ...summary, id: 'r2', mine: true, opponent: 'Ava' });
    fireEvent.click(screen.getByRole('button', { name: '🔁 Rematch' }));
    await flush();
    expect(screen.getByRole('dialog', { name: 'Waiting' })).toBeTruthy();
    // The old answer arrives late: it changes nothing.
    await act(async () => {
      staleAnswer?.({ ...summary, status: 'racing', starts_in_ms: 0 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('dialog', { name: 'Waiting' })).toBeTruthy();
  });
});
