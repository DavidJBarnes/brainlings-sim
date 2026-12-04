import { describe, expect, it } from 'vitest';
import { makeHandle } from '../test/harness';

describe('Settings', () => {
  it('remembers the footer state in the account', async () => {
    const h = await makeHandle();
    h.store.setState({ padsOpen: true });
    await h.saved();
    expect(h.env.play.settings.pads).toBe(true);
    const again = await makeHandle({ play: h.env.play });
    expect(again.store.getState().padsOpen).toBe(true);
  });
});
