import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeHandle } from './test/harness';
import { App } from './App';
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
