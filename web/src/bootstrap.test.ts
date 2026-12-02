import { describe, expect, it, vi } from 'vitest';
import { MemoryPlay, makeHandle, testEnv, until } from './test/harness';
import { bootstrap } from './bootstrap';
import { fresh_brain } from './sim/wasm';
import type { Slot } from './storage/brainlingFile';

const slot = (name: string, brain = fresh_brain(5)): Slot => ({
  name,
  color: '#a77bff',
  brain,
  dataset: '',
  createdAt: '',
  teaches: 0,
  stars: 0,
  practiced: 0,
});

const WORLD = JSON.stringify({
  objects: [{ id: 1, kind: 'wall', x: 2.5, z: 2.5 }],
  brainling: { x: 10, z: 10, heading: 0, holding: null, last_action: 'wait' },
  avatar: { x: 3, z: 17, heading: 0 },
  next_id: 2,
});

describe('bootstrap', () => {
  it('starts a new kid with a default Brainling, saved to their account', async () => {
    const h = await makeHandle();
    const s = h.store.getState();
    expect(s.slots[0]?.name).toBe('Blip');
    expect(s.slots.slice(1)).toEqual([null, null]);
    expect(s.mode).toBe('build');
    expect(s.glow).toBe(true);
    expect(h.log.all()[0]).toMatchObject({ type: 'session_start', sessionId: 'session-1', slotId: 0 });
    await h.saved();
    const play = h.env.play;
    expect([...play.brainlings.values()].map((b) => b.name)).toEqual(['Blip']);
    expect(play.settings.activeBrainling).toBe([...play.brainlings.keys()][0]);
    expect(play.current?.layout).toBe(s.layout);
  });

  it("restores the kid's Brainlings, settings and course, falling back on bad data", async () => {
    const play = new MemoryPlay();
    play.brainlings.set('b-a', slot('First'));
    play.brainlings.set('b-b', slot('Saved'));
    play.settings = { muted: true, glow: false, pads: true, activeBrainling: 'b-b' };
    play.current = { name: 'Arena', layout: '{"broken":true}', tryTicks: 300 };
    const h = await makeHandle({ play });
    const s = h.store.getState();
    expect(s.slots.map((x) => x?.name ?? null)).toEqual(['First', 'Saved', null]);
    expect([s.activeSlot, s.muted, s.glow, s.padsOpen, s.tryLimit]).toEqual([1, true, false, true, 300]);
    expect(s.world.objects).toEqual([]);

    const play2 = new MemoryPlay();
    play2.brainlings.set('b-x', slot('Bad', 'not-a-brain'));
    play2.settings.activeBrainling = 'gone';
    play2.current = { name: 'Arena', layout: WORLD, tryTicks: 600 };
    const h2 = await makeHandle({ play: play2 });
    expect(h2.store.getState().world.objects).toHaveLength(1);
    expect(h2.store.getState().slots[0]?.name).toBe('Bad');
    expect(h2.store.getState().activeSlot).toBe(0);
  });

  it("says why when the account can't be loaded", async () => {
    const env = testEnv();
    env.play.failWith = 'offline';
    expect(await bootstrap(env)).toEqual({ ok: false, why: 'offline' });
  });

  it('saves changes as they happen, and stops when disposed', async () => {
    const h = await makeHandle();
    await h.saved();
    const mute = vi.spyOn(h.sfx, 'setMuted');
    const calls = h.env.play.calls.length;
    h.store.setState({ palette: 'wall' });
    await h.saved();
    expect(h.env.play.calls).toHaveLength(calls);
    h.store.setState({ muted: true });
    expect(mute).toHaveBeenCalledWith(true);
    await h.saved();
    expect(h.env.play.settings.muted).toBe(true);
    h.dispose();
    expect(h.env.worker.terminated).toBe(true);
    h.store.setState({ glow: false });
    await until(() => !h.store.getState().tryActive);
    await h.saved();
    expect(h.env.play.settings.glow).toBe(true);
  });
});
