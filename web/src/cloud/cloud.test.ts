import { describe, expect, it, vi } from 'vitest';
import { MemoryPlay, appendLessons, makeHandle, until } from '../test/harness';
import { dataset_append, dataset_len, fresh_brain, loadSim } from '../sim/wasm';
import { createAppStore } from '../state/store';
import { parseWorld } from '../sim/types';
import type { Slot } from '../storage/brainlingFile';
import { MemoryKV } from '../storage/kv';
import { PlayApi } from './backend';
import { lessonsDelta } from './lessons';
import { ARENA_NAME, CloudSaver, MAX_BACKOFF_MS, snapshotOf } from './saver';

const OBS = 299;
const WORLD = JSON.stringify({
  objects: [],
  brainling: { x: 10, z: 10, heading: 0, holding: null, last_action: 'wait' },
  avatar: { x: 3, z: 17, heading: 0 },
  next_id: 1,
});
const lessons = (before: string, n: number, fill = 0.5) =>
  dataset_append(before, new Float32Array(OBS * n).fill(fill), new Uint8Array(n).fill(1), 0);

const slot = (name: string, extra: Partial<Slot> = {}): Slot => ({
  name,
  color: '#3fa7ff',
  brain: 'AAAA',
  dataset: '',
  createdAt: '2026-12-01',
  teaches: 0,
  stars: 0,
  practiced: 0,
  ...extra,
});

describe('lessons delta', () => {
  it('appends only new samples, and replaces when the start changed', async () => {
    await loadSim();
    const one = lessons('', 2);
    const three = lessons(one, 3, 0.25);
    expect(lessonsDelta(one, one)).toEqual({ kind: 'none' });
    expect(lessonsDelta('', one)).toEqual({ kind: 'replace', lessons: one });
    expect(lessonsDelta(one, '')).toEqual({ kind: 'replace', lessons: '' });
    const d = lessonsDelta(one, three);
    if (d.kind !== 'append') throw new Error(d.kind);
    expect(dataset_len(d.lessons)).toBe(3);
    expect(appendLessons(one, d.lessons)).toBe(three);
    expect(lessonsDelta(three, one).kind).toBe('replace'); // shrank (the cap)
    expect(lessonsDelta(lessons('', 2, 0.1), three).kind).toBe('replace'); // different start
  });
});

describe('PlayApi', () => {
  type Reply = { status: number; body?: unknown } | 'network';
  const api = (replies: Record<string, Reply>) => {
    const sent: [string, string, unknown][] = [];
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      sent.push([method, url, init?.body ? JSON.parse(init.body as string) : undefined]);
      const r = replies[`${method} ${url}`] ?? { status: 204 };
      if (r === 'network') return Promise.reject(new Error('down'));
      return Promise.resolve(
        new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status }),
      );
    });
    return { api: new PlayApi(fetcher), sent };
  };
  const brainling = {
    name: 'Blip',
    colour: '#3fa7ff',
    brain: 'B',
    lessons: 'L',
    stars: 1,
    teaches: 2,
    practiced: 0,
  };
  const course = { name: 'Maze', try_ticks: 300, world: '{}' };

  it('loads everything the kid has', async () => {
    const { api: a } = api({
      'GET /api/brainlings': { status: 200, body: [{ id: 'b1' }] },
      'GET /api/brainlings/b1': {
        status: 200,
        body: {
          id: 'b1',
          ...brainling,
          hat: 'crown',
          iq: 42,
          iq_history: [
            { iq: 30 },
            { iq: 40 },
            { iq: 44, levels: [6, 5, 4, 3, 2, 1] },
            { iq: 42, levels: [6, 6, 5, 4, 3, 2] },
          ],
        },
      },
      'GET /api/courses': {
        status: 200,
        body: [{ id: 'c1', by: 'Ava', mine: true, suggested_iq: 47, suggested_plus: false }],
      },
      'GET /api/courses/c1': { status: 200, body: { id: 'c1', ...course } },
      'GET /api/current': {
        status: 200,
        body: {
          settings: { muted: true, glow: false, pads: true, active_brainling: 'b1' },
          course: { id: 'cur', ...course },
        },
      },
    });
    expect(await a.load()).toEqual({
      ok: true,
      value: {
        brainlings: [
          {
            id: 'b1',
            slot: {
              name: 'Blip',
              color: '#3fa7ff',
              brain: 'B',
              dataset: 'L',
              createdAt: '',
              stars: 1,
              teaches: 2,
              practiced: 0,
              iq: 42,
              iqRecent: [40, 44, 42],
              levelsRecent: [[], [6, 5, 4, 3, 2, 1], [6, 6, 5, 4, 3, 2]],
              look: { body: 'round', eyes: 'big', hat: 'crown' },
            },
          },
        ],
        courses: [
          {
            id: 'c1',
            name: 'Maze',
            layout: '{}',
            savedAt: '',
            by: 'Ava',
            mine: true,
            tryTicks: 300,
            suggestedIq: 47,
            suggestedPlus: false,
          },
        ],
        settings: { muted: true, glow: false, pads: true, activeBrainling: 'b1' },
        current: { layout: '{}', tryTicks: 300 },
      },
    });
    const empty = api({
      'GET /api/brainlings': { status: 200, body: [] },
      'GET /api/courses': { status: 200, body: [] },
      'GET /api/current': {
        status: 200,
        body: { settings: { muted: false, glow: true, pads: false, active_brainling: null }, course: null },
      },
    });
    expect(await empty.api.load()).toMatchObject({ ok: true, value: { current: null, brainlings: [] } });
  });

  it('fails a load at whichever step fails', async () => {
    const steps: Record<string, Reply>[] = [
      { 'GET /api/brainlings': { status: 401 } },
      {
        'GET /api/brainlings': { status: 200, body: [{ id: 'b1' }] },
        'GET /api/brainlings/b1': { status: 500 },
      },
      { 'GET /api/brainlings': { status: 200, body: [] }, 'GET /api/courses': 'network' },
      {
        'GET /api/brainlings': { status: 200, body: [] },
        'GET /api/courses': { status: 200, body: [{ id: 'c1', by: 'Ava', mine: true }] },
        'GET /api/courses/c1': { status: 404 },
      },
      {
        'GET /api/brainlings': { status: 200, body: [] },
        'GET /api/courses': { status: 200, body: [] },
        'GET /api/current': { status: 200, body: { nonsense: true } },
      },
    ];
    const whys = [];
    for (const replies of steps) {
      const r = await api(replies).api.load();
      whys.push(r.ok ? 'ok' : r.why);
    }
    expect(whys).toEqual(['signed-out', 'offline', 'offline', 'refused', 'offline']);
  });

  it('sends each change to the right place', async () => {
    const { api: a, sent } = api({
      'POST /api/brainlings': { status: 201, body: { id: 'b9' } },
      'POST /api/courses': { status: 201, body: { id: 'c9' } },
      'PUT /api/courses/c1': { status: 400 },
    });
    expect(await a.createBrainling(slot('Zip', { dataset: 'D' }))).toEqual({ ok: true, value: 'b9' });
    expect(await a.changeBrainling('b9', { name: 'Zap', color: '#000000' })).toEqual({
      ok: true,
      value: null,
    });
    await a.changeBrainling('b9', { stars: 3 });
    await a.writeLessons('b9', 'L', false);
    await a.writeLessons('b9', 'L', true);
    await a.deleteBrainling('b9');
    expect(await a.createCourse({ name: 'M', layout: '{}', tryTicks: 300 })).toEqual({
      ok: true,
      value: 'c9',
    });
    expect(await a.updateCourse('c1', { name: 'M', layout: '{}', tryTicks: 300 })).toEqual({
      ok: false,
      why: 'refused',
    });
    await a.deleteCourse('c1');
    await a.putSettings({ muted: true, glow: true, pads: false, activeBrainling: 'b9' });
    await a.putCurrentCourse({ name: ARENA_NAME, layout: '{}', tryTicks: 600 });
    expect(sent).toEqual([
      [
        'POST',
        '/api/brainlings',
        {
          name: 'Zip',
          colour: '#3fa7ff',
          brain: 'AAAA',
          lessons: 'D',
          stars: 0,
          teaches: 0,
          practiced: 0,
          body: 'round',
          eyes: 'big',
          hat: 'none',
        },
      ],
      ['PATCH', '/api/brainlings/b9', { name: 'Zap', colour: '#000000' }],
      ['PATCH', '/api/brainlings/b9', { stars: 3 }],
      ['POST', '/api/brainlings/b9/lessons', { lessons: 'L' }],
      ['PUT', '/api/brainlings/b9/lessons', { lessons: 'L' }],
      ['DELETE', '/api/brainlings/b9', undefined],
      ['POST', '/api/courses', { name: 'M', try_ticks: 300, world: '{}' }],
      ['PUT', '/api/courses/c1', { name: 'M', try_ticks: 300, world: '{}' }],
      ['DELETE', '/api/courses/c1', undefined],
      ['PUT', '/api/current/settings', { muted: true, glow: true, pads: false, active_brainling: 'b9' }],
      ['PUT', '/api/current/course', { name: 'Arena', try_ticks: 600, world: '{}' }],
    ]);
    const down = api({ 'POST /api/brainlings': 'network', 'POST /api/courses': { status: 413 } }).api;
    expect(await down.createBrainling(slot('Zip'))).toEqual({ ok: false, why: 'offline' });
    expect(await down.createCourse({ name: 'M', layout: '{}', tryTicks: 1 })).toEqual({
      ok: false,
      why: 'refused',
    });
  });
});

describe('CloudSaver', () => {
  const setup = (
    slots: (Slot | null)[] = [null, null, null],
    ids: (string | null)[] = [null, null, null],
  ) => {
    const store = createAppStore({
      slots,
      activeSlot: 0,
      world: parseWorld(WORLD),
      layout: '{}',
      muted: false,
      glow: true,
      padsOpen: false,
      tryLimit: 600,
    });
    const play = new MemoryPlay();
    const waits: number[] = [];
    const onSignedOut = vi.fn();
    const saver = new CloudSaver(store, play, ids, [], {
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      onSignedOut,
    });
    return { store, play, saver, waits, onSignedOut };
  };

  it('creates, changes, replaces and deletes Brainlings', async () => {
    const { store, play, saver } = setup();
    saver.start(snapshotOf(store.getState()));
    store.setState({ slots: [slot('A'), null, null] });
    await saver.idle();
    const [id] = [...play.brainlings.keys()];
    expect(play.settings.activeBrainling).toBe(id);
    store.setState({ slots: [slot('A', { stars: 2, color: '#000000' }), null, null] });
    store.setState({ slots: [slot('B', { createdAt: 'later' }), null, null] }); // replaced (an import)
    await saver.idle();
    expect([...play.brainlings.values()].map((b) => b.name)).toEqual(['B']);
    store.setState({ slots: [null, null, null] });
    await saver.idle();
    expect(play.brainlings.size).toBe(0);
    expect(play.calls.map(([n]) => n)).toEqual([
      'createBrainling',
      'putSettings',
      'changeBrainling',
      'deleteBrainling',
      'createBrainling',
      'putSettings',
      'deleteBrainling',
    ]);
  });

  it('keeps one queued copy of settings and the arena, sent with the latest values', async () => {
    const { store, play, saver } = setup();
    saver.start(snapshotOf(store.getState()));
    store.setState({ muted: true });
    store.setState({ glow: false });
    store.setState({ layout: '{"a":1}' });
    store.setState({ layout: '{"a":2}', tryLimit: 300 });
    await saver.idle();
    // The first settings save is already on its way; later changes share one queued copy.
    expect(play.calls.map(([n]) => n)).toEqual(['putSettings', 'putSettings', 'putCurrentCourse']);
    expect([play.settings.glow, play.current]).toEqual([
      false,
      { name: ARENA_NAME, layout: '{"a":2}', tryTicks: 300 },
    ]);
  });

  it('saves the course library', async () => {
    const { store, play, saver } = setup();
    saver.start(snapshotOf(store.getState()));
    const maze = { id: 'local-1', name: 'Maze', layout: '{}', savedAt: '' };
    store.setState({ courses: [maze] });
    store.setState({ courses: [{ ...maze, name: 'Big maze' }] });
    store.setState({ courses: [{ ...maze, name: 'Big maze' }] }); // a new array, same course object
    await saver.idle();
    expect([...play.courses.values()].map((c) => c.name)).toEqual(['Big maze']);
    store.setState({ courses: [] });
    await saver.idle();
    expect(play.courses.size).toBe(0);
  });

  it('retries while offline, then says all is well', async () => {
    const { store, play, saver, waits } = setup();
    saver.start(snapshotOf(store.getState()));
    play.failWith = 'offline';
    play.failures = 6;
    store.setState({ muted: true });
    await saver.idle();
    expect(play.settings.muted).toBe(true);
    expect(waits).toEqual([1000, 2000, 4000, 8000, MAX_BACKOFF_MS, MAX_BACKOFF_MS]);
    expect(store.getState().saveTrouble).toBeNull();
  });

  it('shows a lasting problem when a change is refused, and skips what depended on it', async () => {
    const { store, play, saver } = setup([slot('A')], ['b-1']);
    saver.start(snapshotOf(store.getState()));
    play.failWith = 'refused';
    play.failures = 1;
    store.setState({ slots: [slot('A'), slot('New'), null] }); // refused
    await saver.idle();
    store.setState({ slots: [slot('A'), slot('New', { stars: 1, dataset: 'AQ' }), null] });
    const maze = { id: 'm', name: 'M', layout: '{}', savedAt: '' };
    store.setState({ courses: [maze] });
    play.failWith = 'refused';
    play.failures = 1;
    await saver.idle();
    store.setState({ courses: [{ ...maze, name: 'M2' }] });
    store.setState({ courses: [] });
    store.setState({ muted: true });
    await saver.idle();
    expect(play.brainlings.size).toBe(0);
    expect(play.courses.size).toBe(0);
    expect(play.settings.muted).toBe(true);
    expect(store.getState().saveTrouble).toBe('refused');
  });

  it('goes back to the gate when signed out, and stops', async () => {
    const { store, play, saver, onSignedOut } = setup();
    saver.start(snapshotOf(store.getState()));
    play.failWith = 'signed-out';
    store.setState({ muted: true });
    await saver.idle();
    expect(onSignedOut).toHaveBeenCalledOnce();
    store.setState({ glow: false });
    await saver.idle();
    expect(play.calls).toHaveLength(1);
  });

  it('stops retrying once stopped', async () => {
    const { store, play, saver } = setup();
    let release: () => void = () => undefined;
    (saver as unknown as { opts: { wait: () => Promise<void> } }).opts.wait = () =>
      new Promise<void>((r) => {
        release = r;
      });
    saver.start(snapshotOf(store.getState()));
    play.failWith = 'offline';
    store.setState({ muted: true });
    await until(() => play.calls.length === 1);
    saver.stop();
    release();
    await saver.idle();
    expect(play.calls).toHaveLength(1);
  });

  it('erases every Brainling and course it knows', async () => {
    const h = await makeHandle();
    h.game.saveCourse('Maze');
    await h.saved();
    h.env.play.courses.set('elsewhere', { name: 'Other', layout: '{}', tryTicks: 1 });
    await h.reset();
    expect(h.env.play.brainlings.size).toBe(0);
    expect([...h.env.play.courses.keys()]).toEqual(['elsewhere']);
  });
});

describe('MemoryKV', () => {
  it('deletes', async () => {
    const kv = new MemoryKV();
    await kv.set('k', 1);
    await kv.del('k');
    expect(await kv.get('k')).toBeUndefined();
  });
});

describe('fresh brains in slots', () => {
  it('a real brain round-trips through the memory account', async () => {
    await loadSim();
    const play = new MemoryPlay();
    play.brainlings.set('b', slot('Real', { brain: fresh_brain(3) }));
    const h = await makeHandle({ play });
    expect(h.store.getState().slots[0]?.brain).toBe(fresh_brain(3));
  });
});
