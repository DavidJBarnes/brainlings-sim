import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, testEnv, withGame } from '../test/harness';
import { UPGRADE_NOTICE } from '../bootstrap';
import { fresh_brain } from '../sim/wasm';
import { Notice } from './Notice';

/** A brain saved by the 16-ray version (119 inputs): header with the old layer sizes. */
const OLD_BRAIN = btoa(
  String.fromCharCode(...new Uint8Array(new Uint32Array([1, 4, 119, 48, 48, 6]).buffer)),
);

describe('eyesight upgrade migration', () => {
  it('gives old Brainlings fresh brains, keeps who they are, and tells the kid once', async () => {
    const env = testEnv();
    const old = {
      color: '#a77bff',
      dataset: 'AQAAAHcAAAAAAAAA',
      createdAt: '2026-01-01T00:00:00Z',
      teaches: 9,
      stars: 5,
    };
    env.play.brainlings.set('b-1', { ...old, name: 'Blip', brain: OLD_BRAIN, practiced: 0 });
    env.play.brainlings.set('b-2', { ...old, name: 'Ok', brain: fresh_brain(1), dataset: '', practiced: 0 });
    const h = await makeHandle({ play: env.play });
    const [blip, ok] = h.store.getState().slots;
    expect(blip).toMatchObject({ name: 'Blip', color: '#a77bff', stars: 5, teaches: 0, dataset: '' });
    expect(blip?.brain).not.toBe(OLD_BRAIN);
    expect(ok?.brain).toBe(fresh_brain(1)); // compatible slots are untouched
    expect(h.store.getState().notice).toBe(UPGRADE_NOTICE);

    render(withGame(h, <Notice />));
    expect(screen.getByRole('dialog', { name: 'News' }).textContent).toContain('sharper senses');
    fireEvent.click(screen.getByRole('button', { name: 'Got it!' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      h.store.setState({ notice: null });
    });
  });

  it('shows no notice when nothing needed upgrading', async () => {
    const h = await makeHandle();
    expect(h.store.getState().notice).toBeNull();
  });
});
