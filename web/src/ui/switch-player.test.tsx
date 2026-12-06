import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountContext } from '../account/Gate';
import { makeHandle, withGame } from '../test/harness';
import { TopBar } from './TopBar';

describe('Switch player', () => {
  it('shows who is playing and hands the device over', async () => {
    const h = await makeHandle();
    const switchPlayer = vi.fn();
    render(
      <AccountContext.Provider
        value={{
          profile: {
            id: 'p1',
            name: 'ava',
            colour: '#3fa7ff',
            can_build: true,
            can_teach: true,
            can_stop: false,
            can_camera: false,
            can_sound: false,
            joystick_right: false,
          },
          switchPlayer,
          grownUp: false,
          toGrownUps: vi.fn(),
        }}
      >
        {withGame(h, <TopBar />)}
      </AccountContext.Provider>,
    );
    const button = screen.getByRole('button', { name: 'Switch player (ava)' });
    expect(button.textContent).toContain('A');
    fireEvent.click(button);
    expect(switchPlayer).toHaveBeenCalled();
    // A kid's tablet has no Grown-ups button.
    expect(screen.queryByRole('button', { name: 'Grown-ups' })).toBeNull();
  });

  it("offers Grown-ups in the game on a grown-up's device", async () => {
    const h = await makeHandle();
    const toGrownUps = vi.fn();
    render(
      <AccountContext.Provider
        value={{
          profile: {
            id: 'p1',
            name: 'ava',
            colour: '#3fa7ff',
            can_build: true,
            can_teach: true,
            can_stop: false,
            can_camera: false,
            can_sound: false,
            joystick_right: false,
          },
          switchPlayer: vi.fn(),
          grownUp: true,
          toGrownUps,
        }}
      >
        {withGame(h, <TopBar />)}
      </AccountContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Grown-ups' }));
    expect(toGrownUps).toHaveBeenCalled();
  });

  it('is absent outside an account (e.g. tests of game parts)', async () => {
    const h = await makeHandle();
    render(withGame(h, <TopBar />));
    expect(screen.queryByRole('button', { name: /Switch player/ })).toBeNull();
  });
});
