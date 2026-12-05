import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle, testEnv } from './test/harness';
import { Playing } from './Playing';
import { App } from './App';
import { AccountContext } from './account/Gate';
import { SceneCanvas } from './ui/SceneCanvas';

vi.mock('@react-three/fiber', async (orig) => ({
  ...(await orig<typeof import('@react-three/fiber')>()),
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="canvas">{children ? 'scene' : ''}</div>
  ),
}));

describe('App', () => {
  it('renders the overlay UI and wires the keyboard', async () => {
    const h = await makeHandle();
    const { unmount } = render(<App handle={h} hooks={{}} />);
    expect(screen.getByTestId('canvas').textContent).toBe('scene');
    expect(screen.getByRole('navigation', { name: 'Modes' })).toBeTruthy();
    fireEvent.keyDown(window, { code: 'ArrowUp' });
    expect(h.controls.brainlingAction(false)).toBe(0);
    unmount();
    render(<SceneCanvas handle={h} hooks={{}} />);
  });
});

describe('Playing', () => {
  it("loads the kid's things, starts saving, and stops when the kid stops playing", async () => {
    const env = testEnv();
    const onReady = vi.fn();
    const { unmount } = render(<Playing env={env} hooks={{}} onReady={onReady} />);
    expect(screen.getByRole('region', { name: 'Loading' }).textContent).toContain('Fetching your Brainlings');
    await screen.findByRole('navigation', { name: 'Modes' });
    expect(onReady).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(env.play.brainlings.size).toBe(1);
    });
    unmount();
    expect(env.worker.terminated).toBe(true);
  });

  it('offers to try again when the account cannot be reached', async () => {
    const env = testEnv();
    env.play.failWith = 'offline';
    env.play.failures = 1;
    render(<Playing env={env} hooks={{}} />);
    expect((await screen.findByRole('alert')).textContent).toContain("Can't reach your Brainlings");
    fireEvent.click(screen.getByRole('button', { name: '🔄 Try again' }));
    await screen.findByRole('navigation', { name: 'Modes' });
  });

  it('goes back to the gate when signed out, and drops a load that finishes after leaving', async () => {
    const env = testEnv();
    env.play.failWith = 'signed-out';
    render(<Playing env={env} hooks={{}} />);
    await waitFor(() => {
      expect(env.reload).toHaveBeenCalledOnce();
    });
    const late = testEnv();
    const { unmount } = render(<Playing env={late} hooks={{}} />);
    unmount();
    await new Promise((r) => setTimeout(r, 50));
    expect(late.play.calls.map(([n]) => n)).toEqual(['load']);
    const lateFail = testEnv();
    lateFail.play.failWith = 'offline';
    render(<Playing env={lateFail} hooks={{}} />).unmount();
    await new Promise((r) => setTimeout(r, 50));
  });
});

describe('Modes a kid may use', () => {
  it('moves a kid who can only Try out of Build', async () => {
    const h = await makeHandle();
    expect(h.store.getState().mode).toBe('build');
    render(
      <AccountContext.Provider
        value={{
          profile: {
            id: 'p1',
            name: 'Ava',
            colour: '#3fa7ff',
            can_build: false,
            can_teach: false,
            can_stop: false,
            can_camera: false,
            can_sound: false,
          },
          switchPlayer: vi.fn(),
          grownUp: false,
          toGrownUps: vi.fn(),
        }}
      >
        <App handle={h} hooks={{}} />
      </AccountContext.Provider>,
    );
    expect(h.store.getState().mode).toBe('try');
  });
});
