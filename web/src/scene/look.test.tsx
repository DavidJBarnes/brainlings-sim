import ReactThreeTestRenderer from '@react-three/test-renderer';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { BODIES, EYES, HATS, type Look } from '../storage/brainlingFile';
import { Brainling } from './Brainling';
import { BODY_SHAPES, legSpots } from './BrainlingLook';

type Handle = Awaited<ReturnType<typeof makeHandle>>;

function wear(h: Handle, look: Look) {
  const s = h.store.getState().slots[0];
  if (!s) throw new Error('no slot');
  h.store.setState({ slots: [{ ...s, look }, null, null] });
}

describe("A Brainling's look (#206)", () => {
  it('draws every body, eyes and hat', async () => {
    const h = await makeHandle();
    // Every option at least once: 12 looks cycling through bodies, eyes and hats.
    for (let i = 0; i < 12; i++) {
      const look: Look = {
        body: BODIES[i % 3] ?? 'round',
        eyes: EYES[i % 4] ?? 'big',
        hat: HATS[i % 6] ?? 'none',
      };
      wear(h, look);
      const r = await ReactThreeTestRenderer.create(withGame(h, <Brainling />));
      await r.advanceFrames(2, 0.05);
      const named = (name: string) => r.scene.findAll((n) => n.props.name === name).length;
      expect(named(`hat-${look.hat}`)).toBe(look.hat === 'none' ? 0 : 1);
      expect(named('smile')).toBe({ big: 0, sleepy: 0, happy: 2, wink: 1 }[look.eyes]);
      expect(named('lid')).toBe(look.eyes === 'sleepy' ? 2 : 0);
      await r.unmount();
    }
  });

  it('shapes the legs to the body', () => {
    const wide = legSpots(BODY_SHAPES.chunky.body);
    const narrow = legSpots(BODY_SHAPES.tall.body);
    expect(Math.abs(wide[0]?.[0] ?? 0)).toBeGreaterThan(Math.abs(narrow[0]?.[0] ?? 0));
  });

  it('saves a restyle as just the look', async () => {
    const h = await makeHandle();
    await h.saved();
    h.env.play.calls.length = 0;
    wear(h, { body: 'tall', eyes: 'wink', hat: 'crown' });
    await h.saved();
    const change = h.env.play.calls.find(([n]) => n === 'changeBrainling');
    expect(change?.[1]).toEqual({ look: { body: 'tall', eyes: 'wink', hat: 'crown' } });
  });
});
