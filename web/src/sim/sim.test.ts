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
      train: vi.fn(),
      iq: () => ({ iq: 0, levels: [] }),
      now: () => 0,
      post,
    })({ type: 'nope' });
    expect(post).toHaveBeenCalledWith({ type: 'error', id: -1, message: 'invalid request' });
  });

  it('trains and reports timing', () => {
    const post = vi.fn();
    let t = 10;
    const handle = createTrainerHandler({
      train: () => ({ brain: 'b', final_loss: 0.5, epochs: 3, samples: 9 }),
      iq: () => ({ iq: 0, levels: [] }),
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
      train: () => {
        throw new Error('boom');
      },
      iq: () => ({ iq: 0, levels: [] }),
      now: () => 0,
      post,
    })({ type: 'train', id: 2, brain: 'a', dataset: '', budgetMs: 10 });
    expect(post).toHaveBeenCalledWith({ type: 'error', id: 2, message: 'Error: boom' });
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
      terminate: () => undefined,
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
      train: (b, d, ms) => {
        const r = new Trainer(1).train(b, d, ms);
        return { brain: r.brain, final_loss: r.final_loss, epochs: r.epochs, samples: r.samples };
      },
      iq: () => ({ iq: 0, levels: [] }),
      now: () => 0,
      post,
    })({ type: 'train', id: 1, brain, dataset: data, budgetMs: 200 });
    expect(post.mock.calls[0]?.[0]).toMatchObject({ type: 'trained', samples: 2 });
  });
});
