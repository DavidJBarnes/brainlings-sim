import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeHandle, withGame } from '../test/harness';
import { ControlsFooter } from './ControlsFooter';

describe('ControlsFooter', () => {
  it('is hidden by default and toggles both pads open and closed', async () => {
    const h = await makeHandle();
    render(withGame(h, <ControlsFooter />));
    const toggle = screen.getByRole('button', { name: /Show controls/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Controls' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'brainling forward' })).toBeNull();
    fireEvent.click(toggle);
    expect(h.store.getState().padsOpen).toBe(true);
    expect(screen.getByRole('region', { name: 'Controls' })).toBeTruthy();
    expect(screen.getByText('You · W A D')).toBeTruthy();
    expect(screen.getByText('Blip · ← ↑ → Space')).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'brainling forward' }));
    expect(h.controls.brainlingAction(false)).toBe(0);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'avatar turn left' }));
    expect(h.controls.avatarAction()).toBe(1);
    expect(screen.getByRole('button', { name: 'grab or drop' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Hide controls/ }));
    expect(h.store.getState().padsOpen).toBe(false);
    act(() => {
      h.store.setState({ padsOpen: true, slots: [null, null, null] });
    });
    expect(screen.getByText('Brainling · ← ↑ → Space')).toBeTruthy();
  });

  it('remembers the footer state in the account', async () => {
    const h = await makeHandle();
    h.store.setState({ padsOpen: true });
    await h.saved();
    expect(h.env.play.settings.pads).toBe(true);
    const again = await makeHandle({ play: h.env.play });
    expect(again.store.getState().padsOpen).toBe(true);
  });
});
