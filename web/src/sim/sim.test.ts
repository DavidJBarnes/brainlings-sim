import { makeHandle } from '../test/harness';
import { describe, expect, it, vi } from 'vitest';
import { wasmBytes } from '../test/setup';
import { TRAIN_BUDGET_MS, WorkerResponseSchema } from './protocol';
import { createTrainerHandler } from './trainerHandler';
import { TrainerClient, createTrainerWorker, type WorkerLike } from './trainerClient';
import { ARENA, frameFromWorld, parseWorld } from './types';
import { Session, Trainer, dataset_append, fresh_brain, loadSim } from './wasm';

describe('types', () => {
  it('parses world json and builds a still frame', () => {
    const s = new Session(1);
    s.edit_world(JSON.stringify({ op: 'place', kind: 'ball', x: 3, z: 4 }));
    const world = parseWorld(s.world_json());
    expect(world.objects).toHaveLength(1);
    const f = frameFromWorld(world);
    expect(f.balls).toEqual([{ id: 1, x: 3.5, z: 4.5 }]);
    expect(f.rays).toHaveLength(32);
    expect(f.saliency.every((v) => v === 0)).toBe(true);
    expect(ARENA).toBe(20);
    expect(() => parseWorld('{"objects":5}')).toThrow();
  });
});

describe('wasm loader', () => {
  it('reuses the same promise', async () => {
    await expect(loadSim(wasmBytes)).resolves.toBeUndefined();
    expect(loadSim()).toBe(loadSim());
  });
});

describe('trainer handler', () => {
  it('rejects invalid requests', () => {
    const post = vi.fn();
    createTrainerHandler({
      practice: vi.fn(),
      train: vi.fn(),
      now: () => 0,
      post,
    })({ type: 'nope' });
    expect(post).toHaveBeenCalledWith({ type: 'error', id: -1, message: 'invalid request' });
  });

  it('trains and reports timing', () => {
    const post = vi.fn();
    let t = 10;
    const handle = createTrainerHandler({
      practice: vi.fn(),
      train: () => ({ brain: 'b', final_loss: 0.5, epochs: 3, samples: 9 }),
      now: () => (t += 5),
      post,
    });
    handle({ type: 'train', id: 4, brain: 'a', dataset: '', budgetMs: TRAIN_BUDGET_MS });
    expect(post).toHaveBeenCalledWith({
      type: 'trained',
      id: 4,
      brain: 'b',
      finalLoss: 0.5,
      epochs: 3,
      samples: 9,
      ms: 5,
    });
    expect(WorkerResponseSchema.parse(post.mock.calls[0]?.[0])).toBeTruthy();
  });

  it('reports training errors', () => {
    const post = vi.fn();
    createTrainerHandler({
      practice: vi.fn(),
      train: () => {
        throw new Error('boom');
      },
      now: () => 0,
      post,
    })({ type: 'train', id: 2, brain: 'a', dataset: '', budgetMs: 10 });
    expect(post).toHaveBeenCalledWith({ type: 'error', id: 2, message: 'Error: boom' });
  });
});

describe('practice handling', () => {
  it('practises and reports', () => {
    const post = vi.fn();
    let t = 0;
    createTrainerHandler({
      train: vi.fn(),
      practice: (brain, runs, seed, courseStart) => ({
        brain: `${brain}+${seed}+${courseStart}`,
        runs,
        delivered: 3,
        trapped: 1,
      }),
      now: () => (t += 10),
      post,
    })({ type: 'practice', id: 5, brain: 'b', runs: 8, seed: 2, courseStart: 40 });
    expect(post).toHaveBeenCalledWith({
      type: 'practiced',
      id: 5,
      brain: 'b+2+40',
      runs: 8,
      delivered: 3,
      trapped: 1,
      ms: 10,
    });
  });

  it('passes a course set through to practice', () => {
    const post = vi.fn();
    const practice = vi.fn(() => ({ brain: 'b2', runs: 8, delivered: 1, trapped: 0 }));
    const handle = createTrainerHandler({ train: vi.fn(), practice, now: () => 0, post });
    handle({ type: 'practice', id: 1, brain: 'b', runs: 8, seed: 3, courseStart: 0, courses: ['{}'] });
    expect(practice).toHaveBeenLastCalledWith('b', 8, 3, 0, { courses: ['{}'], dataset: '', shake: 2 });
    handle({
      type: 'practice',
      id: 2,
      brain: 'b',
      runs: 8,
      seed: 3,
      courseStart: 0,
      courses: ['{}'],
      dataset: 'd',
      shake: 1,
    });
    expect(practice).toHaveBeenLastCalledWith('b', 8, 3, 0, { courses: ['{}'], dataset: 'd', shake: 1 });
    handle({ type: 'practice', id: 3, brain: 'b', runs: 8, seed: 3, courseStart: 0, courses: [] });
    expect(post).toHaveBeenLastCalledWith({ type: 'error', id: -1, message: 'invalid request' });
  });

  it('practises on real courses through the harness worker', async () => {
    const h = await makeHandle();
    const course = h.store.getState().layout;
    const client = (h.game as unknown as { d: { trainer: TrainerClient } }).d.trainer;
    const r = await client.practice(h.store.getState().slots[0]?.brain ?? '', 8, 1, 0, {
      courses: [
        course
          .replace(
            '"objects":[]',
            '"objects":[{"id":1,"kind":"ball","x":4.5,"z":4.5},{"id":2,"kind":"home_pad","x":15.5,"z":15.5}]',
          )
          .replace('"next_id":1', '"next_id":3'),
      ],
      dataset: '',
      shake: 2,
    });
    expect(r.runs).toBe(8);
  });

  it('client resolves practice jobs', async () => {
    const w = {
      sent: [] as unknown[],
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage(m: unknown) {
        w.sent.push(m);
      },
    };
    const client = new TrainerClient(w);
    const job = client.practice('brain', 8, 1, 0);
    expect(w.sent).toEqual([{ type: 'practice', brain: 'brain', runs: 8, seed: 1, courseStart: 0, id: 1 }]);
    client.receive({ type: 'practiced', id: 1, brain: 'x', runs: 8, delivered: 2, trapped: 0, ms: 5 });
    await expect(job).resolves.toMatchObject({ delivered: 2 });
  });
});

describe('trainer client', () => {
  const worker = (): WorkerLike & { sent: unknown[] } => {
    const w = {
      sent: [] as unknown[],
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage(m: unknown) {
        w.sent.push(m);
      },
    };
    return w;
  };

  it('resolves and rejects jobs by id and ignores noise', async () => {
    const w = worker();
    const client = new TrainerClient(w);
    const ok = client.train('brain', 'data');
    const bad = client.train('brain', 'data');
    expect(w.sent).toEqual([
      { type: 'train', id: 1, brain: 'brain', dataset: 'data', budgetMs: TRAIN_BUDGET_MS },
      { type: 'train', id: 2, brain: 'brain', dataset: 'data', budgetMs: TRAIN_BUDGET_MS },
    ]);
    w.onmessage?.({ data: { type: 'ready' } } as MessageEvent);
    client.receive({ garbage: true });
    client.receive({ type: 'trained', id: 99, brain: 'x', finalLoss: 0, epochs: 0, samples: 0, ms: 0 });
    client.receive({ type: 'trained', id: 1, brain: 'x', finalLoss: 0.1, epochs: 2, samples: 3, ms: 4 });
    client.receive({ type: 'error', id: 2, message: 'nope' });
    await expect(ok).resolves.toMatchObject({ brain: 'x', epochs: 2 });
    await expect(bad).rejects.toThrow('nope');
  });

  it('creates a module worker', () => {
    const ctor = vi.fn();
    vi.stubGlobal('Worker', ctor);
    createTrainerWorker();
    expect(ctor).toHaveBeenCalledWith(expect.any(URL), { type: 'module' });
    vi.unstubAllGlobals();
  });

  it('really trains through the wasm trainer', () => {
    const tick = new Session(1).step(null, null, 0);
    const width = tick.observation.length; // the sim's observation size
    tick.free();
    const obs = new Float32Array(width * 2).fill(0.5);
    const data = dataset_append('', obs, new Uint8Array([0, 1]), 0);
    const brain = fresh_brain(3);
    const post = vi.fn();
    createTrainerHandler({
      practice: vi.fn(),
      train: (b, d, ms) => {
        const r = new Trainer(1).train(b, d, ms);
        return { brain: r.brain, final_loss: r.final_loss, epochs: r.epochs, samples: r.samples };
      },
      now: () => 0,
      post,
    })({ type: 'train', id: 1, brain, dataset: data, budgetMs: 200 });
    expect(post.mock.calls[0]?.[0]).toMatchObject({ type: 'trained', samples: 2 });
  });
});
