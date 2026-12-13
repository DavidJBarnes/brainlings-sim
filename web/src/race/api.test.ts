import { describe, expect, it, vi } from 'vitest';
import { NO_BRAINLING, RaceApi } from './api';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

export const summary = {
  id: 'r1',
  status: 'waiting',
  mine: false,
  challenger: 'Ava',
  challenger_colour: '#3fa7ff',
  opponent: 'Leo',
  opponent_colour: '#ff4f6d',
  course: 'Ava maze',
  starts_in_ms: null,
};

export const racer = (side: number, name: string, complete: boolean, ticks: number) => ({
  side,
  profile: `p${side}`,
  name,
  colour: side ? '#ff4f6d' : '#3fa7ff',
  brainling: side ? 'Zip' : 'Blip',
  brainling_colour: '#00ff00',
  brain: 'AAAA',
  outcome: { complete, trapped: false, ticks, progress: complete ? 1 : 0 },
});

export const view = {
  id: 'r1',
  status: 'racing',
  seed: 7,
  limit_ticks: 300,
  course: { name: 'Ava maze', try_ticks: 300, world: '{}' },
  course_name: 'Ava maze',
  racers: [racer(0, 'Ava', true, 123), racer(1, 'Leo', false, 300)],
  winner: 0,
  starts_in_ms: 5000,
};

export const trial = {
  course: { name: 'Ava maze', try_ticks: 300, world: '{}' },
  seed: 7,
  limit_ticks: 300,
  runner: { name: 'Zip', colour: '#00ff00', body: 'round', eyes: 'big', hat: 'none' },
  brain: 'AAAA',
  outcome: { complete: true, trapped: false, ticks: 145, progress: 1 },
  family_best: true,
  board: [
    {
      brainling: 'Zip',
      brainling_colour: '#00ff00',
      kid: 'Leo',
      kid_colour: '#ff4f6d',
      ticks: 145,
      mine: true,
    },
    {
      brainling: 'Blip',
      brainling_colour: '#ff00ff',
      kid: 'Ava',
      kid_colour: '#3fa7ff',
      ticks: 161,
      mine: false,
    },
  ],
};

export const notice = {
  id: 'n1',
  course: 'srv-c1',
  course_name: 'Ava maze',
  by: 'Ava',
  by_colour: '#3fa7ff',
  brainling: 'Blip',
  ticks: 124,
};

describe('RaceApi', () => {
  it('talks to the race server', async () => {
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
    const api = new RaceApi(fetcher);
    fetcher.mockResolvedValueOnce(
      json({
        profiles: [
          { id: 'me', name: 'Ava', colour: '#1' },
          { id: 'p2', name: 'Leo', colour: '#2' },
        ],
      }),
    );
    expect(await api.siblings('me')).toEqual([{ id: 'p2', name: 'Leo', colour: '#2' }]);
    fetcher.mockResolvedValueOnce(json({ id: 'r1' }, 201));
    expect(await api.challenge('p2', 'c1')).toBe('r1');
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/races',
      expect.objectContaining({ method: 'POST', body: '{"opponent":"p2","course":"c1"}' }),
    );
    fetcher.mockResolvedValueOnce(json(summary));
    expect(await api.current()).toEqual(summary);
    fetcher.mockResolvedValueOnce(json(null));
    expect(await api.current()).toBeNull();
    fetcher.mockResolvedValueOnce(json(view));
    expect(await api.accept('r1')).toEqual(view);
    fetcher.mockResolvedValueOnce(json(view));
    expect(await api.race('r1')).toEqual(view);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await api.decline('r1')).toBe(true);
    fetcher.mockResolvedValueOnce(json({ id: 'r2', started: false }, 201));
    expect(await api.rematch('r1')).toEqual({ id: 'r2', started: false });
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/races/r1/rematch',
      expect.objectContaining({ method: 'POST' }),
    );
    fetcher.mockResolvedValueOnce(new Response(null, { status: 409 }));
    expect(await api.rematch('r1')).toBe(NO_BRAINLING);
    fetcher.mockResolvedValueOnce(json({ races: 4, wins: 3 }));
    expect(await api.record()).toEqual({ races: 4, wins: 3 });
    // Time trials (#236).
    fetcher.mockResolvedValueOnce(json(trial, 201));
    expect(await api.trial('c1')).toEqual(trial);
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/trials',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ course: 'c1' }) }),
    );
    fetcher.mockResolvedValueOnce(new Response(null, { status: 409 }));
    expect(await api.trial('c1')).toBe(NO_BRAINLING);
    // Beaten times (#243).
    fetcher.mockResolvedValueOnce(json([notice]));
    expect(await api.notices()).toEqual([notice]);
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/trials/notices',
      expect.objectContaining({ method: 'GET' }),
    );
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await api.seen('c1')).toBe(true);
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/trials/notices/seen',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ course: 'c1' }) }),
    );
    fetcher.mockRejectedValueOnce(new Error('offline'));
    expect(await api.seen('c1')).toBe(false);
  });

  it('says when it failed', async () => {
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
    const api = new RaceApi(fetcher);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 409 }));
    expect(await api.accept('r1')).toBe(NO_BRAINLING);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await api.accept('r1')).toBeNull();
    fetcher.mockResolvedValueOnce(new Response('not json'));
    expect(await api.race('r1')).toBeNull();
    fetcher.mockResolvedValueOnce(json({ nope: 1 }));
    expect(await api.current()).toBeUndefined();
    fetcher.mockResolvedValueOnce(new Response('not json'));
    expect(await api.current()).toBeUndefined();
    fetcher.mockRejectedValueOnce(new Error('offline'));
    expect(await api.current()).toBeUndefined();
    fetcher.mockRejectedValueOnce(new Error('offline'));
    expect(await api.decline('r1')).toBe(false);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await api.siblings('me')).toBeNull();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 400 }));
    expect(await api.challenge('p2', 'c1')).toBeNull();
  });
});
