import { describe, expect, it, vi } from 'vitest';
import { makeHandle, testEnv, until } from './test/harness';
import { bootstrap } from './bootstrap';
import { fresh_brain } from './sim/wasm';
import type { Slot } from './storage/brainlingFile';

const slot = (name: string, brain = fresh_brain(5)): Slot => ({
  name,
  color: '#a77bff',
  brain,
  dataset: '',
  createdAt: '2026-01-01T00:00:00Z',
  teaches: 0,
  stars: 0,
  practiced: 0,
});

describe('bootstrap', () => {
  it('starts fresh with a default Brainling', async () => {
    const h = await makeHandle();
    const s = h.store.getState();
    expect(s.slots[0]?.name).toBe('Blip');
    expect(s.slots.slice(1)).toEqual([null, null]);
    expect(s.mode).toBe('build');
    expect(s.glow).toBe(true);
    expect(h.log.all()[0]).toMatchObject({ type: 'session_start', sessionId: 'session-1', slotId: 0 });
  });

  it('restores saved slots, settings and world, falling back on bad data', async () => {
    const env = testEnv();
    env.kv.data.set('brainlings-state-v1', {
      slots: [null, slot('Saved'), null],
      activeSlot: 0,
      world: '{"broken":true}',
      settings: { muted: true, glow: false },
    });
    const h = await bootstrap(env);
    expect(h.store.getState().activeSlot).toBe(1);
    expect(h.store.getState().muted).toBe(true);
    expect(h.store.getState().world.objects).toEqual([]);

    const env2 = testEnv();
    const world = JSON.stringify({
      objects: [{ id: 1, kind: 'wall', x: 2.5, z: 2.5 }],
      brainling: { x: 10, z: 10, heading: 0, holding: null, last_action: 'wait' },
      avatar: { x: 3, z: 17, heading: 0 },
      next_id: 2,
    });
    env2.kv.data.set('brainlings-state-v1', {
      slots: [slot('Bad', 'not-a-brain'), null, null],
      activeSlot: 0,
      world,
      settings: { muted: false, glow: true },
    });
    const h2 = await bootstrap(env2);
    expect(h2.store.getState().world.objects).toHaveLength(1);
    expect(h2.store.getState().slots[0]?.name).toBe('Bad');
  });

  it('autosaves relevant changes and reports failures', async () => {
    const h = await makeHandle();
    const mute = vi.spyOn(h.sfx, 'setMuted');
    h.store.setState({ palette: 'wall' });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.env.kv.data.has('brainlings-state-v1')).toBe(false);
    h.store.setState({ muted: true });
    expect(mute).toHaveBeenCalledWith(true);
    await until(() => h.env.kv.data.has('brainlings-state-v1'));
    expect(h.env.kv.data.get('brainlings-state-v1')).toMatchObject({ settings: { muted: true, glow: true } });
    h.env.kv.fail = true;
    h.store.setState({ glow: false });
    await until(() => !h.store.getState().saveOk);
    h.env.kv.fail = false;
    h.store.setState({ saveOk: true });
    h.env.kv.fail = true;
    h.log.log('export', 0);
    await h.log.flush();
    expect(h.store.getState().saveOk).toBe(false);
  });
});
